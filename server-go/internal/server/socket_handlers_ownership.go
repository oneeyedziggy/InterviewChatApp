package server

import (
	"errors"

	wsrt "chat-server-go/websocket"
)

func (cs *ChatServer) handleOwnershipMutation(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace, scope, action string) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		emitActionResult(socket, "ownership", false, "invalid_request", "Invalid ownership payload")
		return
	}
	required := []string{"targetUserId"}
	if action == "relinquish" {
		required = nil
	}
	if scope == "room" {
		required = []string{"roomId"}
		if action != "relinquish" {
			required = append(required, "targetUserId")
		}
	}
	eventName := EventClientServerOwnerAdd
	switch {
	case scope == "server" && action == "add":
		eventName = EventClientServerOwnerAdd
	case scope == "server" && action == "transfer":
		eventName = EventClientServerOwnerTransfer
	case scope == "server" && action == "relinquish":
		eventName = EventClientServerOwnerRelinquish
	case scope == "room" && action == "add":
		eventName = EventClientRoomOwnerAdd
	case scope == "room" && action == "transfer":
		eventName = EventClientRoomOwnerTransfer
	case scope == "room" && action == "relinquish":
		eventName = EventClientRoomOwnerRelinquish
	}
	auth, verified := cs.verifySignedMutation(socket, payload, eventName, required)
	if !verified {
		return
	}
	store, ok := cs.store.(*SQLiteStore)
	if !ok {
		emitActionResult(socket, "ownership", false, "persistence_failed", "Ownership store unavailable")
		return
	}
	targetID := parseStringField(payload, "targetUserId")
	var event OwnershipEvent
	var err error
	if scope == "server" {
		switch action {
		case "add":
			event, err = store.AddServerOwner(cs.serverID, auth.UserID, targetID)
		case "transfer":
			event, err = store.TransferServerOwner(cs.serverID, auth.UserID, targetID)
		case "relinquish":
			event, err = store.RelinquishServerOwner(cs.serverID, auth.UserID)
		}
	} else {
		roomID := parseStringField(payload, "roomId")
		if roomID == "" || cs.roomsByID[roomID] == "" {
			emitActionResult(socket, "ownership", false, "invalid_request", "Unknown room identity")
			return
		}
		switch action {
		case "add":
			event, err = store.AddRoomOwner(cs.serverID, roomID, auth.UserID, targetID)
		case "transfer":
			event, err = store.TransferRoomOwner(cs.serverID, roomID, auth.UserID, targetID)
		case "relinquish":
			event, err = store.RelinquishRoomOwner(cs.serverID, roomID, auth.UserID)
		}
	}
	if err != nil {
		code := "persistence_failed"
		message := "Unable to persist ownership change"
		switch {
		case errors.Is(err, ErrOwnerless):
			code, message = "ownerless_state", "The last owner cannot relinquish"
		case errors.Is(err, ErrInvalidOwner):
			code, message = "invalid_owner", "Only a current owner can change ownership"
		case errors.Is(err, ErrInvalidTransfer):
			code, message = "invalid_transfer", "Invalid ownership target"
		}
		emitActionResult(socket, "ownership", false, code, message)
		return
	}
	if scope == "room" && (action == "add" || action == "transfer") && targetID != "" {
		roomID := parseStringField(payload, "roomId")
		cs.mu.Lock()
		if cs.roomMembers[roomID] == nil {
			cs.roomMembers[roomID] = make(map[string]bool)
		}
		cs.roomMembers[roomID][targetID] = true
		cs.mu.Unlock()
	}
	response := map[string]interface{}{"ownershipEvent": event}
	cs.emitNamespaceSigned(defaultNsp, EventServerOwnershipUpdated, response)
	cs.emitSocketSigned(socket, EventServerOwnershipUpdated, response)
	emitActionResult(socket, "ownership", true, "ok", "Ownership updated")
}
