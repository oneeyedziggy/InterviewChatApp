package server

import (
	"errors"
	"log"
	"strings"

	wsrt "chat-server-go/websocket"
)

// All authenticated members have this permission until server roles are introduced.
func canManageRooms(userID string) bool {
	return userID != "" && userID != SystemUserID
}

func (cs *ChatServer) handleRoomManagement(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace, deleting bool) {
	action := EventClientRoomRename
	claims := []string{"roomId", "roomNameCiphertext", "roomNameHash", "expectedUpdatedAt", "directoryUpdatedAt", "nameLength"}
	if deleting {
		action = EventClientRoomDelete
		claims = []string{"roomId", "revision"}
	}
	payload, ok := data.(map[string]interface{})
	if !ok {
		emitActionResult(socket, action, false, "invalid_request", "Invalid room request")
		return
	}
	auth, verified := cs.verifySignedMutation(socket, payload, action, claims)
	if !verified {
		return
	}
	if !deleting && !validPayloadNameLength(payload) {
		emitActionResult(socket, action, false, "invalid_name_length", "Room name must be between 1 and 100 characters")
		return
	}
	if !canManageRooms(auth.UserID) {
		emitActionResult(socket, action, false, "forbidden", "Room management permission is required")
		return
	}
	cs.roomCreationMu.Lock()
	defer cs.roomCreationMu.Unlock()
	roomID := parseStringField(payload, "roomId")
	cs.mu.RLock()
	room, exists := cs.roomsByID[roomID]
	cs.mu.RUnlock()
	if !exists || strings.HasPrefix(room, "@dmid:") || strings.HasPrefix(roomID, "@dmid:") {
		emitActionResult(socket, action, false, "invalid_room", "Unknown regular room")
		return
	}
	var organization RoomOrganization
	var err error
	ciphertext, nameHash := parseStringField(payload, "roomNameCiphertext"), parseStringField(payload, "roomNameHash")
	updatedAt, timeOK := categoryInteger(payload["directoryUpdatedAt"])
	if deleting {
		revision, valid := categoryInteger(payload["revision"])
		if !valid {
			emitActionResult(socket, action, false, "invalid_request", "Invalid room organization revision")
			return
		}
		organization, err = cs.store.DeleteRegularRoom(roomID, revision)
	} else {
		expected, valid := categoryInteger(payload["expectedUpdatedAt"])
		if !valid || !timeOK {
			emitActionResult(socket, action, false, "invalid_request", "Invalid room metadata timestamp")
			return
		}
		err = cs.store.RenameRegularRoom(roomID, ciphertext, nameHash, expected, updatedAt)
	}
	if err != nil {
		switch {
		case errors.Is(err, errRoomNameTaken):
			emitActionResult(socket, action, false, "room_exists", "A room with that name already exists")
		case errors.Is(err, errStaleOrganization):
			emitActionResult(socket, action, false, "stale_revision", "Room changed; refresh and retry")
		case errors.Is(err, errInvalidRoom):
			emitActionResult(socket, action, false, "invalid_room", "Invalid regular room metadata")
		default:
			log.Printf("[room] %s failed: %v", action, err)
			emitActionResult(socket, action, false, "persistence_failed", "Unable to save room changes")
		}
		return
	}
	cs.mu.Lock()
	for hash, id := range cs.roomNameHashes {
		if id == roomID {
			delete(cs.roomNameHashes, hash)
		}
	}
	if deleting {
		rooms := make([]string, 0, len(cs.rooms))
		for _, value := range cs.rooms {
			if value != room {
				rooms = append(rooms, value)
			}
		}
		cs.rooms = rooms
		delete(cs.messages, room)
		delete(cs.roomIDs, room)
		delete(cs.roomsByID, roomID)
		delete(cs.roomNameCiphertexts, roomID)
		delete(cs.roomDirectoryUpdatedAt, roomID)
		delete(cs.roomMembers, roomID)
	} else {
		cs.roomNameHashes[nameHash] = roomID
		cs.roomNameCiphertexts[roomID] = ciphertext
		cs.roomDirectoryUpdatedAt[roomID] = updatedAt
	}
	cs.mu.Unlock()
	response := map[string]interface{}{"roomId": roomID, "deleted": deleting}
	if deleting {
		cs.emitRoomOrganization(socket, nsp, organization)
	} else {
		response["roomNameCiphertexts"] = map[string]string{roomID: ciphertext}
		response["roomDirectoryUpdatedAt"] = map[string]int64{roomID: updatedAt}
	}
	cs.emitNamespaceSigned(nsp, EventServerRoomUpdated, response)
	cs.emitSocketSigned(socket, EventServerRoomUpdated, response)
	emitActionResult(socket, action, true, "ok", "Room updated")
}
