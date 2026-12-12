package server

import (
	"strings"
	"testing"
)

func TestRoomManagementRequiresSignedPermissionAndKeepsIdentity(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user-1", "session-1")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	ciphertext := twoUserCiphertext(t, "Original", user)
	create := map[string]interface{}{"roomNameHash": strings.Repeat("a", 64), "roomNameCiphertext": ciphertext, "roomDirectoryUpdatedAt": int64(1), "nameLength": 8}
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, create))
	roomID := cs.roomNameHashes[strings.Repeat("a", 64)]
	if roomID == "" {
		t.Fatal("room not created")
	}
	renamed := twoUserCiphertext(t, "Renamed", user)
	payload := map[string]interface{}{"roomId": roomID, "roomNameCiphertext": renamed,
		"roomNameHash": strings.Repeat("b", 64), "expectedUpdatedAt": int64(1), "directoryUpdatedAt": int64(2), "nameLength": 7}
	socket.invokeEvent(t, EventClientRoomRename, payload)
	if cs.roomNameCiphertexts[roomID] != ciphertext {
		t.Fatal("unsigned rename changed room")
	}
	tampered := twoUserSigned(t, user, EventClientRoomRename, payload)
	tampered["roomNameHash"] = strings.Repeat("c", 64)
	socket.invokeEvent(t, EventClientRoomRename, tampered)
	if cs.roomNameCiphertexts[roomID] != ciphertext {
		t.Fatal("tampered rename changed room")
	}
	socket.invokeEvent(t, EventClientRoomRename, twoUserSigned(t, user, EventClientRoomRename, payload))
	if cs.roomNameCiphertexts[roomID] != renamed || cs.roomNameHashes[strings.Repeat("b", 64)] != roomID {
		t.Fatal("rename did not preserve room identity")
	}
	update, emitted := socket.lastEmitFor(EventServerRoomUpdated)
	if !emitted || len(update.args) != 1 {
		t.Fatal("room update was not emitted")
	}
	wire, ok := update.args[0].(map[string]interface{})
	if !ok || wire["serverAuth"] == nil {
		t.Fatal("room update was not signed")
	}
	org, err := cs.store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	remove := map[string]interface{}{"roomId": roomID, "revision": org.Revision}
	socket.invokeEvent(t, EventClientRoomDelete, remove)
	if _, ok := cs.roomsByID[roomID]; !ok {
		t.Fatal("unsigned deletion removed room")
	}
	socket.invokeEvent(t, EventClientRoomDelete, twoUserSigned(t, user, EventClientRoomDelete, remove))
	if _, ok := cs.roomsByID[roomID]; ok {
		t.Fatal("deleted room still exists in memory")
	}
	if !canManageRooms(user.userID) || canManageRooms("") || canManageRooms(SystemUserID) {
		t.Fatal("incorrect default room management permissions")
	}
}
