package server

import (
	"fmt"
	"testing"
)

func TestActivityCandidatesVisibilityDeletionAndPagination(t *testing.T) {
	messages := []Message{
		{ID: "older", UserID: "author", Timestamp: 5, EncryptedMessage: "old"},
		{ID: "hidden", UserID: "author", Timestamp: 30, VisibleTo: []string{"someone-else"}},
		{ID: "deleted", UserID: "author", Timestamp: 40, Deleted: true},
	}
	for i := 0; i < 30; i++ {
		messages = append(messages, Message{ID: fmt.Sprintf("%02d", i), UserID: "author", Timestamp: int64(10 + i), EncryptedMessage: "cipher", Content: "must-not-leak"})
	}
	page, more := activityCandidates(messages, "user", "room-id", 10, 0, "@start")
	if !more || len(page) != categoryActivityPageSize || page[0].ID != "29" {
		t.Fatalf("unexpected first page: %+v, more=%v", page, more)
	}
	for _, message := range page {
		if message.Content != "" || message.ID == "hidden" || message.ID == "deleted" || message.ID == "older" {
			t.Fatalf("private, deleted, pre-join or plaintext message included: %+v", message)
		}
	}
	last := page[len(page)-1]
	page, more = activityCandidates(messages, "user", "room-id", 10, last.Timestamp, last.ID)
	if more || len(page) != 5 || page[len(page)-1].ID != "00" {
		t.Fatalf("unexpected second page: %+v, more=%v", page, more)
	}
}

func TestCategoryActivityRejectsOtherUsersDM(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user-1", "session-1")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	cs.roomsByID["dm-id"] = "@dmid:user-2|user-3"
	cs.messages["@dmid:user-2|user-3"] = []Message{{ID: "secret", UserID: "user-2", Timestamp: 30}}
	request := map[string]interface{}{"roomId": "dm-id", "beforeId": "@start", "beforeTimestamp": 0}
	socket.invokeEvent(t, EventClientCategoryActivity, twoUserSigned(t, user, EventClientCategoryActivity, request))
	result, _ := socket.lastEmitFor(EventServerActionResult)
	payload := result.args[0].(map[string]interface{})
	if payload["success"] != false || payload["candidates"] != nil {
		t.Fatalf("other user's DM activity was exposed: %+v", payload)
	}
}

func TestMessageRecipientsRespectDMVisibilityAndJoinTime(t *testing.T) {
	cs := newIntegrationTestServer(t)
	room := "@dmid:alice|bob"
	message := Message{ID: "one", RoomID: room, UserID: "alice", Timestamp: 20, VisibleTo: []string{"alice", "bob"}}
	cs.messages[room] = []Message{message}
	cs.userSocketsByID = map[string]string{"alice": "a", "bob": "b", "eve": "e"}
	cs.userJoinedAt = map[string]int64{"alice": 10, "bob": 21, "eve": 10}
	recipients := cs.messageRecipients(room, message, "alice")
	if len(recipients) != 1 || recipients[0] != "alice" {
		t.Fatalf("activity-sensitive update sent to unauthorized recipient: %v", recipients)
	}
	cs.userJoinedAt["bob"] = 10
	recipients = cs.messageRecipients(room, message, "alice")
	if len(recipients) != 2 || !contains(recipients, "alice") || !contains(recipients, "bob") {
		t.Fatalf("authorized DM participants did not receive update: %v", recipients)
	}
	message.VisibleTo = []string{"alice"}
	cs.messages[room] = []Message{message}
	recipients = cs.messageRecipients(room, message, "alice")
	if len(recipients) != 1 || recipients[0] != "alice" {
		t.Fatalf("restricted message update disclosed to another participant: %v", recipients)
	}
}
