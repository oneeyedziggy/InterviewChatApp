package server

import (
	"fmt"
	"sort"

	wsrt "chat-server-go/websocket"
)

const categoryActivityPageSize = 25

func activityCandidates(messages []Message, userID, roomID string, joinedAt, beforeTimestamp int64, beforeID string) ([]Message, bool) {
	visible := filterMessagesForJoinTime(messages, userID, joinedAt)
	candidates := make([]Message, 0, len(visible))
	for _, message := range visible {
		if message.Deleted || message.Content == "Message deleted" {
			continue
		}
		if message.ID == "" {
			message.ID = fmt.Sprintf("legacy:%s:%d:%s", roomID, message.Timestamp, message.UserID)
		}
		if beforeID != "@start" && (message.Timestamp > beforeTimestamp ||
			(message.Timestamp == beforeTimestamp && message.ID >= beforeID)) {
			continue
		}
		candidate := Message{
			ID: message.ID, Timestamp: message.Timestamp, UserID: message.UserID,
			RoomID: roomID, EncryptedMessage: message.EncryptedMessage,
			EncryptedFor: message.EncryptedFor, Versions: message.Versions,
			CurrentVersion: message.CurrentVersion,
		}
		if message.UserID == SystemUserID {
			candidate.Content = message.Content
		}
		candidates = append(candidates, candidate)
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].Timestamp != candidates[j].Timestamp {
			return candidates[i].Timestamp > candidates[j].Timestamp
		}
		return candidates[i].ID > candidates[j].ID
	})
	hasMore := len(candidates) > categoryActivityPageSize
	if hasMore {
		candidates = candidates[:categoryActivityPageSize]
	}
	return candidates, hasMore
}

func (cs *ChatServer) handleCategoryActivity(socket wsrt.ServerSocket, data interface{}) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryActivity, false, "invalid_request", "Invalid activity request", "")
		return
	}

	auth, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryActivity, []string{"roomId", "beforeId", "beforeTimestamp"})
	if !ok {
		return
	}
	roomID := parseStringField(payload, "roomId")
	beforeID := parseStringField(payload, "beforeId")
	beforeTimestamp, valid := categoryInteger(payload["beforeTimestamp"])
	if roomID == "" || beforeID == "" || !valid {
		categoryActionResult(socket, EventClientCategoryActivity, false, "invalid_request", "Invalid activity cursor", "")
		return
	}
	cs.mu.RLock()
	room, exists := cs.roomsByID[roomID]
	if !exists || !isRoomVisibleToUser(cs.messages, room, auth.UserID) {
		cs.mu.RUnlock()
		categoryActionResult(socket, EventClientCategoryActivity, false, "invalid_request", "Room unavailable", "")
		return
	}
	candidates, hasMore := activityCandidates(cs.messages[room], auth.UserID, roomID, cs.userJoinedAt[auth.UserID], beforeTimestamp, beforeID)
	cs.mu.RUnlock()
	socket.Emit(EventServerActionResult, map[string]interface{}{
		"action": EventClientCategoryActivity, "success": true, "code": "ok",
		"roomId": roomID, "candidates": candidates, "hasMore": hasMore,
	})
}

func (cs *ChatServer) messageRecipients(room string, message Message, actorID string) []string {
	cs.mu.RLock()
	defer cs.mu.RUnlock()
	users := make(map[string]bool, len(cs.userPubKeys)+1)
	for userID := range cs.userSocketsByID {
		users[userID] = true
	}
	for userID := range cs.userPubKeys {
		users[userID] = true
	}
	for userID := range cs.userJoinedAt {
		users[userID] = true
	}
	if actorID != "" {
		users[actorID] = true
	}
	recipients := make([]string, 0, len(users))
	for userID := range users {
		if !isRoomVisibleToUser(cs.messages, room, userID) ||
			(len(message.VisibleTo) > 0 && !contains(message.VisibleTo, userID)) {
			continue
		}
		for _, visible := range filterMessagesForJoinTime(cs.messages[room], userID, cs.userJoinedAt[userID]) {
			if (message.ID != "" && visible.ID == message.ID) ||
				(message.ID == "" && visible.Timestamp == message.Timestamp && visible.UserID == message.UserID) {
				recipients = append(recipients, userID)
				break
			}
		}
	}
	return recipients
}

func (cs *ChatServer) visibleDeliveryRooms(recipients []string) []wsrt.Room {
	rooms := make([]wsrt.Room, 0, len(recipients))
	sessions := make(map[string]socketDeliveryIdentity)
	recipientSet := make(map[string]struct{}, len(recipients))
	for _, userID := range recipients {
		recipientSet[userID] = struct{}{}
	}
	cs.mu.RLock()
	if cs.auth == nil {
		for _, userID := range recipients {
			if socketID := cs.userSocketsByID[userID]; socketID != "" {
				rooms = append(rooms, wsrt.Room(socketID))
			}
		}
	} else {
		for socketID, identity := range cs.deliverySockets {
			if _, ok := recipientSet[identity.userID]; ok {
				sessions[socketID] = identity
			}
		}
	}
	cs.mu.RUnlock()
	for socketID, identity := range sessions {
		userID, _, valid := cs.lookupAuthSession(identity.session, false)
		if valid && userID == identity.userID {
			rooms = append(rooms, wsrt.Room(socketID))
		}
	}
	return rooms
}

func (cs *ChatServer) emitVisibleMessage(socket wsrt.ServerSocket, nsp *wsrt.Namespace, event, room, actorID string, message Message, payload map[string]interface{}) {
	recipients := cs.messageRecipients(room, message, actorID)
	if nsp != nil && len(recipients) > 0 {
		rooms := cs.visibleDeliveryRooms(recipients)
		if len(rooms) > 0 {
			cs.emitBroadcastSigned(nsp.To(rooms...), event, payload)
		}
	}
	if socket != nil && contains(recipients, actorID) {
		cs.emitSocketSigned(socket, event, payload)
	}
}
