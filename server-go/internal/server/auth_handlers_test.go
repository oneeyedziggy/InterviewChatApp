package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	wsrt "chat-server-go/websocket"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

func TestUserJoinOrderExcludesUnknownAndFormerMembers(t *testing.T) {
	server := &ChatServer{
		userJoinedAt: map[string]int64{"later": 30, "first": 10, "tied": 30, "unknown": 0, "left": 1},
		userPubKeys:  map[string]string{"first": "key", "later": "key", "tied": "key", "unknown": "key"},
	}
	got := server.userJoinOrderLocked()
	want := []string{"first", "later", "tied"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("join order = %v, want %v", got, want)
	}
}

func TestRegularMessageBroadcastRequiresAuthenticatedSocket(t *testing.T) {
	server := newIntegrationTestServer(t)
	defer server.sessionCache.Close()
	defer server.userCache.Close()
	var err error
	server.auth, err = newAuthStore(server.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	server.serverID = "tenant"
	server.userJoinedAt = make(map[string]int64)
	server.messages["shared"] = []Message{}
	server.rooms = append(server.rooms, "shared")
	server.roomIDs["shared"] = "shared-id"
	server.roomsByID["shared-id"] = "shared"

	sio := wsrt.NewServer(nil)
	server.SetupSocketHandlers(sio)
	httpServer := httptest.NewServer(sio)
	t.Cleanup(func() {
		_ = sio.Close()
		httpServer.Close()
	})
	connect := func() *websocket.Conn {
		t.Helper()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(httpServer.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		return conn
	}
	readEvent := func(conn *websocket.Conn, event string) map[string]interface{} {
		t.Helper()
		if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
			t.Fatal(err)
		}
		for {
			var message struct {
				Event   string          `json:"event"`
				Payload json.RawMessage `json:"payload"`
			}
			if err := conn.ReadJSON(&message); err != nil {
				t.Fatalf("waiting for %s: %v", event, err)
			}
			if message.Event == event {
				var payload map[string]interface{}
				if err := json.Unmarshal(message.Payload, &payload); err != nil {
					t.Fatal(err)
				}
				return payload
			}
		}
	}
	sendSigned := func(conn *websocket.Conn, user *testUserSigner, event string, sequence uint64, payload string) {
		t.Helper()
		now := time.Now()
		request := signedAuthRequest{
			Version: "auth-request:v2", Tenant: server.serverID, UserID: user.userID,
			Session: user.sessionID, Purpose: "ws:" + event, CreatedAt: now.UnixMilli(),
			ExpiresAt: now.Add(time.Minute).UnixMilli(), Sequence: sequence,
			OperationID: uuid.NewString(), Payload: payload,
		}
		signature, err := user.privateRing.SignDetached(crypto.NewPlainMessageFromString(request.signingInput()))
		if err != nil {
			t.Fatal(err)
		}
		request.Signature, err = signature.GetArmored()
		if err != nil {
			t.Fatal(err)
		}
		if err := conn.WriteJSON(map[string]interface{}{"event": event, "payload": map[string]interface{}{"auth": request}}); err != nil {
			t.Fatal(err)
		}
	}
	authenticated := func(userID string) (*websocket.Conn, *testUserSigner) {
		t.Helper()
		user := newTestUserSigner(t, userID, "")
		user.sessionID, err = server.issueAuthSession(userID)
		if err != nil {
			t.Fatal(err)
		}
		server.mu.Lock()
		server.userPubKeys[userID] = user.publicKey
		server.hasSentJoinMsg[userID] = true
		server.userJoinedAt[userID] = 10
		server.mu.Unlock()
		conn := connect()
		sendSigned(conn, user, EventClientRequestInitialData, 1, `{}`)
		initial := readEvent(conn, EventInitialData)
		if _, ok := initial["userJoinOrder"].([]interface{}); !ok {
			t.Fatalf("initial data missing join order: %+v", initial)
		}
		return conn, user
	}

	sender, alice := authenticated("alice")
	receiver, _ := authenticated("bob")
	receiverSecond, _ := authenticated("bob")
	revoked, _ := authenticated("revoked")
	unauthenticated := connect()
	readEvent(unauthenticated, "connect")
	if err := unauthenticated.WriteJSON(map[string]interface{}{
		"event": EventClientRequestInitialData, "payload": map[string]interface{}{},
	}); err != nil {
		t.Fatal(err)
	}
	if result := readEvent(unauthenticated, EventServerActionResult); result["success"] != false {
		t.Fatalf("unauthenticated request did not receive an error: %+v", result)
	}
	server.broadcastUserListUpdate()
	for {
		payload := readEvent(sender, EventServerUserListUpdate)
		order, ok := payload["userJoinOrder"].([]interface{})
		if ok && len(order) == 3 {
			break
		}
	}
	server.emitNamespaceSigned(sio.Of("/"), EventServerNewRoom, map[string]interface{}{"marker": "before-revocation"})
	for _, conn := range []*websocket.Conn{sender, receiver, receiverSecond, revoked} {
		if payload := readEvent(conn, EventServerNewRoom); payload["marker"] != "before-revocation" {
			t.Fatalf("unexpected namespace event: %+v", payload)
		}
	}
	if err := server.auth.revokeUser(server.serverID, "revoked"); err != nil {
		t.Fatal(err)
	}
	server.emitNamespaceSigned(sio.Of("/"), EventServerNewRoom, map[string]interface{}{"marker": "after-revocation"})
	for _, conn := range []*websocket.Conn{sender, receiver, receiverSecond} {
		if payload := readEvent(conn, EventServerNewRoom); payload["marker"] != "after-revocation" {
			t.Fatalf("unexpected namespace event: %+v", payload)
		}
	}

	sendSigned(sender, alice, EventClientMessage, 2, `{"roomId":"shared-id","encryptedMessage":"ciphertext"}`)
	for _, conn := range []*websocket.Conn{sender, receiver, receiverSecond} {
		payload := readEvent(conn, EventServerMessage)
		messages := payload["messages"].(map[string]interface{})["shared-id"].([]interface{})
		if messages[0].(map[string]interface{})["encryptedMessage"] != "ciphertext" {
			t.Fatalf("unexpected message: %+v", payload)
		}
	}
	if err := server.auth.revokeUser(server.serverID, "bob"); err != nil {
		t.Fatal(err)
	}
	sendSigned(sender, alice, EventClientMessage, 3, `{"roomId":"shared-id","encryptedMessage":"second ciphertext"}`)
	readEvent(sender, EventServerMessage)
	for _, test := range []struct {
		conn            *websocket.Conn
		unauthenticated bool
	}{{unauthenticated, true}, {revoked, false}, {receiver, false}, {receiverSecond, false}, {sender, false}} {
		conn := test.conn
		if err := conn.SetReadDeadline(time.Now().Add(300 * time.Millisecond)); err != nil {
			t.Fatal(err)
		}
		for {
			var message struct {
				Event string `json:"event"`
			}
			err := conn.ReadJSON(&message)
			if err != nil {
				if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
					t.Fatalf("reading unauthorized socket: %v", err)
				}
				break
			}
			if message.Event == EventServerMessage || message.Event == EventServerNewRoom ||
				(test.unauthenticated && message.Event == EventServerUserListUpdate) {
				t.Fatalf("unexpected protected event %s on socket", message.Event)
			}
		}
	}
}

func TestAuthLoginPublicChallengeWithoutServerPrivateKey(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	key, err := crypto.GenerateKey("account", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	server := &ChatServer{auth: auth, serverID: "tenant", users: map[string]string{}, userPubKeys: map[string]string{"user": publicKey}}
	login := func(request LoginRequest) (LoginResponse, int) {
		t.Helper()
		body, err := json.Marshal(request)
		if err != nil {
			t.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		server.handleLogin(recorder, httptest.NewRequest(http.MethodPost, "/api/login", bytes.NewReader(body)))
		var response LoginResponse
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response, recorder.Code
	}
	challenge, status := login(LoginRequest{UserID: "user", PublicKey: publicKey})
	if status != 200 || !strings.HasPrefix(challenge.Challenge, "auth-login:v2|") {
		t.Fatalf("challenge: %+v (%d)", challenge, status)
	}
	detached, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(challenge.Challenge))
	if err != nil {
		t.Fatal(err)
	}
	signature, err := detached.GetArmored()
	if err != nil {
		t.Fatal(err)
	}
	request := LoginRequest{UserID: "user", Challenge: challenge.Challenge, Signature: signature}
	response, status := login(request)
	if status != 200 || response.SessionID == "" {
		t.Fatalf("login: %+v (%d)", response, status)
	}
	retry, status := login(request)
	if status != 200 || retry.SessionID != response.SessionID {
		t.Fatal("login retry did not return original session")
	}
	if _, _, err := auth.validateSession(response.SessionID, "tenant", false); err != nil {
		t.Fatal(err)
	}
	legacy, status := login(LoginRequest{UserID: "user", EncryptedUUID: "legacy-proof"})
	if status != http.StatusUnauthorized || legacy.Code != "reauthentication_required" {
		t.Fatalf("legacy proof accepted: %+v", legacy)
	}

	now := time.Now()
	signed := signedAuthRequest{Version: "auth-request:v2", Tenant: "tenant", UserID: "user", Session: response.SessionID, CreatedAt: now.UnixMilli(), ExpiresAt: now.Add(time.Minute).UnixMilli(), Sequence: 1, OperationID: "operation-123456", Purpose: "http:POST:/api/auth?server=tenant", Payload: `{"sessionId":"untrusted-outer-session"}`}
	sign := func(request signedAuthRequest) signedAuthRequest {
		t.Helper()
		detached, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(request.signingInput()))
		if err != nil {
			t.Fatal(err)
		}
		request.Signature, err = detached.GetArmored()
		if err != nil {
			t.Fatal(err)
		}
		return request
	}
	signed = sign(signed)
	encoded, err := json.Marshal(map[string]interface{}{"auth": signed, "sessionId": "outer-tampering"})
	if err != nil {
		t.Fatal(err)
	}
	httpRequest := httptest.NewRequest(http.MethodPost, "/api/auth?server=tenant", bytes.NewReader(encoded))
	if !server.authenticateHTTP(httptest.NewRecorder(), httpRequest) {
		t.Fatal("valid HTTP signature rejected")
	}
	var payload map[string]interface{}
	if err := json.NewDecoder(httpRequest.Body).Decode(&payload); err != nil {
		t.Fatal(err)
	}
	if payload["sessionId"] != response.SessionID || payload["userId"] != "user" {
		t.Fatal("HTTP used untrusted identity")
	}
	if server.authenticateHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/auth?server=tenant", bytes.NewReader(encoded))) {
		t.Fatal("HTTP replay accepted")
	}
	if server.authenticateHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/invites", nil)) {
		t.Fatal("unauthenticated invite listing accepted")
	}

	wire := newFakeServerSocket("socket")
	server.serverKeyRing = keyRing
	server.serverPublicKey = publicKey
	socket := &authenticatedSocket{ServerSocket: wire, server: server}
	called := 0
	socket.OnEvent(EventClientRequestInitialData, func(data interface{}) {
		called++
		payload := data.(map[string]interface{})
		if payload["userId"] != "user" || payload["sessionId"] != response.SessionID {
			t.Fatal("socket used untrusted identity")
		}
		if _, ok := payload["auth"].(verifiedSocketAuth); !ok {
			t.Fatal("socket did not pass verified auth")
		}
		socket.Emit(EventServerActionResult, map[string]interface{}{"action": EventClientRequestInitialData, "success": true})
	})
	signed.Sequence = 2
	signed.Purpose = "ws:" + EventClientRequestInitialData
	signed = sign(signed)
	encoded, err = json.Marshal(map[string]interface{}{"auth": signed, "userId": "attacker"})
	if err != nil {
		t.Fatal(err)
	}
	var wirePayload map[string]interface{}
	if err := json.Unmarshal(encoded, &wirePayload); err != nil {
		t.Fatal(err)
	}
	wire.invokeEvent(t, EventClientRequestInitialData, wirePayload)
	wire.invokeEvent(t, EventClientRequestInitialData, wirePayload)
	if called != 1 {
		t.Fatalf("socket handler called %d times", called)
	}
	if identity := server.deliverySockets[string(wire.ID())]; identity.userID != "user" || identity.session != response.SessionID {
		t.Fatal("verified socket did not register its authenticated delivery identity")
	}
	server.deliverySockets["second"] = socketDeliveryIdentity{userID: "user", session: response.SessionID}
	server.deliverySockets["expired"] = socketDeliveryIdentity{userID: "user", session: "invalid"}
	rooms := server.visibleDeliveryRooms([]string{"user"})
	if len(rooms) != 2 || !contains([]string{string(rooms[0]), string(rooms[1])}, "socket") ||
		!contains([]string{string(rooms[0]), string(rooms[1])}, "second") {
		t.Fatalf("delivery did not isolate invalid sessions or include both live sockets: %v", rooms)
	}
	if actionResult, ok := wire.lastEmitFor(EventServerActionResult); !ok || actionResult.args[0].(map[string]interface{})["operationId"] != signed.OperationID {
		t.Fatal("action result was not tagged with its operation")
	}
	signed.Sequence = 3
	signed = sign(signed)
	encoded, err = json.Marshal(map[string]interface{}{"auth": signed})
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(encoded, &wirePayload); err != nil {
		t.Fatal(err)
	}
	server.auth, err = newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	wire.invokeEvent(t, EventClientRequestInitialData, wirePayload)
	if called != 1 {
		t.Fatal("fresh-sequence retry repeated completed operation")
	}
	if replayed, ok := wire.lastEmitFor(EventServerActionResult); !ok || replayed.args[0].(map[string]interface{})["operationId"] != signed.OperationID {
		t.Fatal("replayed action result lost its operation")
	}
	resultEvent, ok := wire.lastEmitFor(authOperationResultEvent)
	if !ok || resultEvent.args[0].(map[string]interface{})["success"] != true {
		t.Fatal("retry did not return completed operation outcome")
	}
	serverProof, ok := resultEvent.args[0].(map[string]interface{})["serverAuth"].(serverOutboundAuth)
	if !ok || serverProof.Event != authOperationResultEvent {
		t.Fatal("operation acknowledgement was not signed")
	}
	if err := verifyAuthSignature(publicKey, buildServerSigningInput(serverProof), serverProof.Signature, time.Now()); err != nil {
		t.Fatal("invalid operation acknowledgement signature")
	}
	if err := server.auth.revokeUser(server.serverID, "user"); err != nil {
		t.Fatal(err)
	}
	if rooms := server.visibleDeliveryRooms([]string{"user"}); len(rooms) != 0 {
		t.Fatalf("revoked sessions still receive private updates: %v", rooms)
	}
}

func TestAuthRoomCreationPersistsBeforeAcknowledgement(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rooms.db")
	key, err := crypto.GenerateKey("account", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	server := newChatServer(path, keyRing, publicKey)
	defer server.sessionCache.Close()
	defer server.userCache.Close()
	server.userPubKeys["user"] = publicKey
	token, err := server.issueAuthSession("user")
	if err != nil {
		t.Fatal(err)
	}
	request := signedAuthRequest{Version: "auth-request:v2", Tenant: server.serverID, UserID: "user", Session: token, Purpose: "ws:" + EventClientNewRoom, CreatedAt: time.Now().UnixMilli(), ExpiresAt: time.Now().Add(time.Minute).UnixMilli(), Sequence: 1, OperationID: "room-operation-123", Payload: `{"roomNameHash":"hash","roomNameCiphertext":"ciphertext","roomDirectoryUpdatedAt":1,"nameLength":4}`}
	detached, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(request.signingInput()))
	if err != nil {
		t.Fatal(err)
	}
	request.Signature, err = detached.GetArmored()
	if err != nil {
		t.Fatal(err)
	}
	wire := newFakeServerSocket("room-socket")
	socket := &authenticatedSocket{ServerSocket: wire, server: server}
	socket.OnEvent(EventClientNewRoom, func(data interface{}) { server.handleNewRoom(socket, data, nil) })
	encoded, err := json.Marshal(map[string]interface{}{"auth": request})
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(encoded, &payload); err != nil {
		t.Fatal(err)
	}
	wire.invokeEvent(t, EventClientNewRoom, payload)
	roomID := server.roomNameHashes["hash"]
	if roomID == "" {
		t.Fatal("room creation failed")
	}
	if err := server.store.(*SQLiteStore).Close(); err != nil {
		t.Fatal(err)
	}
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	_, rooms, _, _, _, _, roomIDs, _, _, _, _, _, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !contains(rooms, roomID) || roomIDs[roomID] != roomID {
		t.Fatal("acknowledged room was not persisted")
	}
}

type authFailingSaveStore struct{ StateStore }

func (store authFailingSaveStore) SaveWithIdentity(Messages, []string, map[string]string, map[string]string, map[string]int64, map[string]string, map[string]string, map[string]string, map[string]string, map[string]string, map[string]int64, map[string]int64) error {
	return errors.New("persistence unavailable")
}

func TestAuthDeletionDoesNotAcknowledgeFailedPersistence(t *testing.T) {
	key, err := crypto.GenerateKey("account", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	server := newChatServer(filepath.Join(t.TempDir(), "delete.db"), keyRing, publicKey)
	defer server.auth.store.Close()
	defer server.sessionCache.Close()
	defer server.userCache.Close()
	token, err := server.issueAuthSession("user")
	if err != nil {
		t.Fatal(err)
	}
	server.store = authFailingSaveStore{StateStore: server.store}
	body, err := json.Marshal(DeleteUserRequest{UserID: "user", SessionID: token})
	if err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	server.handleDeleteUser(recorder, httptest.NewRequest(http.MethodPost, "/api/delete-user", bytes.NewReader(body)))
	if recorder.Code != 503 || !strings.Contains(recorder.Body.String(), "outcome_unknown") {
		t.Fatalf("incorrect persistence acknowledgement: %d %s", recorder.Code, recorder.Body.String())
	}
}
