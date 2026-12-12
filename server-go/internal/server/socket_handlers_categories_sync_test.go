package server

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	wsrt "chat-server-go/websocket"
	"github.com/gorilla/websocket"
)

func TestCategoryOrganizationBroadcastAndReconnect(t *testing.T) {
	cs := newIntegrationTestServer(t)
	alice := newTestUserSigner(t, "alice", "alice-session")
	bob := newTestUserSigner(t, "bob", "bob-session")
	for _, user := range []*testUserSigner{alice, bob} {
		cs.userPubKeys[user.userID] = user.publicKey
		cs.sessionCache.Set(user.sessionID, user.userID)
	}
	sio := wsrt.NewServer(nil)
	cs.SetupSocketHandlers(sio)
	httpServer := httptest.NewServer(sio)
	t.Cleanup(func() {
		_ = sio.Close()
		httpServer.Close()
	})
	connect := func(user *testUserSigner) *websocket.Conn {
		t.Helper()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(httpServer.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		if err := conn.WriteJSON(map[string]interface{}{
			"event":   EventClientRequestInitialData,
			"payload": map[string]interface{}{"userId": user.userID, "sessionId": user.sessionID},
		}); err != nil {
			t.Fatal(err)
		}
		return conn
	}
	readEvent := func(conn *websocket.Conn, event string) map[string]interface{} {
		t.Helper()
		if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
			t.Fatal(err)
		}
		for {
			var message struct {
				Event   string                 `json:"event"`
				Payload map[string]interface{} `json:"payload"`
			}
			if err := conn.ReadJSON(&message); err != nil {
				t.Fatalf("waiting for %s: %v", event, err)
			}
			if message.Event == event {
				return message.Payload
			}
		}
	}
	aliceConn, bobConn := connect(alice), connect(bob)
	initial := readEvent(aliceConn, EventInitialData)
	_ = readEvent(bobConn, EventInitialData)
	initialOrganization := initial["organization"].(map[string]interface{})
	revision := int64(initialOrganization["revision"].(float64))
	request := twoUserSigned(t, alice, EventClientCategoryCreate, map[string]interface{}{
		"labelCiphertext":    twoUserCiphertext(t, "Private label", alice, bob), "nameLength": 13,
		"directoryUpdatedAt": time.Now().UnixMilli(), "revision": revision,
	})
	if err := aliceConn.WriteJSON(map[string]interface{}{"event": EventClientCategoryCreate, "payload": request}); err != nil {
		t.Fatal(err)
	}
	updated := readEvent(bobConn, EventServerRoomOrganization)
	if updated["serverAuth"] == nil {
		t.Fatal("broadcast organization was not signed")
	}
	organization := updated["organization"].(map[string]interface{})
	if int64(organization["revision"].(float64)) != revision+1 || len(organization["categories"].([]interface{})) != 2 {
		t.Fatalf("peer received unexpected organization: %+v", organization)
	}
	if err := bobConn.Close(); err != nil {
		t.Fatal(err)
	}
	reconnected := connect(bob)
	reconnectData := readEvent(reconnected, EventInitialData)
	reconnectOrganization := reconnectData["organization"].(map[string]interface{})
	if int64(reconnectOrganization["revision"].(float64)) != revision+1 || len(reconnectOrganization["categories"].([]interface{})) != 2 {
		t.Fatalf("reconnect lost organization: %+v", reconnectOrganization)
	}
}
