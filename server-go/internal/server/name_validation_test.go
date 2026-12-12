package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNameMutationEndpointsRequireSignedBoundedLengths(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user", "session")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	for _, action := range []string{EventClientNewRoom, EventClientRoomRename, EventClientCategoryCreate, EventClientCategoryRename} {
		t.Run(action, func(t *testing.T) {
			payload := map[string]interface{}{
				"roomId": "room", "categoryId": "category", "revision": 0, "categoryRevision": 0,
				"roomNameHash": strings.Repeat("a", 64), "roomNameCiphertext": "ciphertext",
				"labelCiphertext": "ciphertext", "directoryUpdatedAt": 1,
				"roomDirectoryUpdatedAt": 1, "expectedUpdatedAt": 0,
			}
			for _, length := range []interface{}{-1, 0, 101, 100.5, "invalid"} {
				payload["nameLength"] = length
				socket.invokeEvent(t, action, twoUserSigned(t, user, action, payload))
				result, ok := socket.lastEmitFor(EventServerActionResult)
				if !ok || result.args[0].(map[string]interface{})["code"] != "invalid_name_length" {
					t.Fatalf("length %v was not rejected: %+v", length, result)
				}
			}
			delete(payload, "nameLength")
			socket.invokeEvent(t, action, twoUserSigned(t, user, action, payload))
			result, _ := socket.lastEmitFor(EventServerActionResult)
			if result.args[0].(map[string]interface{})["success"] != false {
				t.Fatal("missing length accepted")
			}
			payload["nameLength"] = 100
			signed := twoUserSigned(t, user, action, payload)
			signed["nameLength"] = 1
			socket.invokeEvent(t, action, signed)
			result, _ = socket.lastEmitFor(EventServerActionResult)
			if result.args[0].(map[string]interface{})["success"] != false {
				t.Fatal("unsigned length change accepted")
			}
		})
	}
	payload := map[string]interface{}{
		"roomNameHash": strings.Repeat("b", 64), "roomNameCiphertext": "ciphertext",
		"roomDirectoryUpdatedAt": 1, "nameLength": 100,
	}
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, payload))
	if cs.roomNameHashes[strings.Repeat("b", 64)] == "" {
		t.Fatal("100-character boundary rejected")
	}
}

func TestUsernameAndServerEndpointsRejectOverlongDeclarations(t *testing.T) {
	cs := newIntegrationTestServer(t)
	for _, path := range []string{"/api/login", "/api/username-claim", "/api/username-availability", "/api/servers"} {
		t.Run(path, func(t *testing.T) {
			payload := map[string]interface{}{
				"userId": "new-user", "publicKey": "public-key", "signature": "signature",
				"usernameHash": strings.Repeat("a", 64), "usernameCiphertext": "ciphertext",
				"usernamePolicyVersion": 1, "usernameLength": 101, "capability": "capability",
			}
			body, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
			recorder := httptest.NewRecorder()
			switch path {
			case "/api/login":
				cs.handleLogin(recorder, request)
			case "/api/username-claim":
				cs.handleUsernameClaim(recorder, request)
			case "/api/username-availability":
				cs.handleUsernameAvailability(recorder, request)
			case "/api/servers":
				NewHTTPHandler(&ServerManager{}).ServeHTTP(recorder, request)
			}
			if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "100 characters") {
				t.Fatalf("overlong username accepted: %d %s", recorder.Code, recorder.Body.String())
			}
		})
	}
	request := httptest.NewRequest(http.MethodPost, "/api/servers", strings.NewReader(
		`{"userId":"user","publicKey":"key","signature":"sig","capability":"cap","usernameHash":"hash","usernameCiphertext":"cipher","usernamePolicyVersion":1,"usernameLength":8,"serverNameLength":101}`))
	recorder := httptest.NewRecorder()
	NewHTTPHandler(&ServerManager{}).ServeHTTP(recorder, request)
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "Server name must be at most 100") {
		t.Fatalf("overlong server name accepted: %d %s", recorder.Code, recorder.Body.String())
	}
}
