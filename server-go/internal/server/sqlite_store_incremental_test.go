package server

import (
	"path/filepath"
	"testing"
)

func TestSQLiteStoreSaveMessagePersistsCompleteEncryptedMessage(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "chat-state.sqlite3"))
	if err != nil {
		t.Fatalf("NewSQLiteStore failed: %v", err)
	}

	t.Cleanup(func() { _ = store.Close() })

	currentVersion := 2
	replyTo := int64(41)
	voteTotal := 3
	message := Message{
		ID:                          "message-1",
		Timestamp:                   42,
		Username:                    "user-1",
		UserID:                      "user-1",
		RoomID:                      "room-1",
		EncryptedMessage:            "ciphertext",
		EncryptedFor:                map[string]string{"user-1": "wrapped-key"},
		Versions:                    []MessageVersion{{EncryptedMessage: "previous-ciphertext", Version: 1, Timestamp: 40}},
		CurrentVersion:              &currentVersion,
		VisibleTo:                   []string{"user-1"},
		ReplyTo:                     &replyTo,
		VoteTotal:                   &voteTotal,
		UserVotes:                   map[string]string{"user-1": "up"},
		Edited:                      true,
		KeyTransferEncryptedPackage: "transfer-package",
		KeyTransferFromUserID:       "user-1",
	}
	metadata := MessagePersistenceMetadata{
		RoomKey:                "general",
		RoomNameHash:           "room-hash",
		RoomNameCiphertext:     "room-ciphertext",
		RoomDirectoryUpdatedAt: 100,
		UserPublicKey:          "public-key",
		UserPublicKeyUpdatedAt: 101,
		UsernameCiphertext:     "username-ciphertext",
		UserDirectoryUpdatedAt: 102,
	}
	if err := store.SaveMessage(message, metadata); err != nil {
		t.Fatalf("SaveMessage failed: %v", err)
	}

	loadedMessages, loadedRooms, _, loadedKeys, _, _, loadedRoomIDs, _, loadedRoomCiphertexts, loadedUsernameCiphertexts, _, _, err := store.Load()
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	if len(loadedRooms) != 1 || loadedRooms[0] != "general" || loadedRoomIDs["general"] != "room-1" {
		t.Fatalf("unexpected loaded room state: %+v %+v", loadedRooms, loadedRoomIDs)
	}
	loaded := loadedMessages["general"]
	if len(loaded) != 1 {
		t.Fatalf("expected one loaded message, got %+v", loaded)
	}
	if loaded[0].ID != message.ID || loaded[0].EncryptedMessage != message.EncryptedMessage || loaded[0].CurrentVersion == nil || *loaded[0].CurrentVersion != currentVersion || loaded[0].ReplyTo == nil || *loaded[0].ReplyTo != replyTo || loaded[0].VoteTotal == nil || *loaded[0].VoteTotal != voteTotal || !loaded[0].Edited {
		t.Fatalf("incremental message did not round-trip: %+v", loaded[0])
	}
	if loadedKeys["user-1"] != "public-key" || loadedRoomCiphertexts["room-1"] != "room-ciphertext" || loadedUsernameCiphertexts["user-1"] != "username-ciphertext" {
		t.Fatalf("incremental identity metadata did not round-trip")
	}
	stats := store.PersistenceStats()
	if stats.SaveCalls != 1 || stats.MessagesExamined != 1 || stats.SaveFailures != 0 {
		t.Fatalf("unexpected incremental metrics: %+v", stats)
	}
}

func TestSQLiteStoreIncrementalFailureRollsBackAndReopens(t *testing.T) {
	path := filepath.Join(t.TempDir(), "chat-state.sqlite3")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })

	original := Message{
		ID: "same-id", Timestamp: 1, UserID: "user-1", RoomID: "room-1",
		EncryptedMessage: "ciphertext",
	}
	if err := store.SaveMessage(original, MessagePersistenceMetadata{}); err != nil {
		t.Fatal(err)
	}
	conflict := Message{
		ID: "same-id", Timestamp: 2, UserID: "user-2", RoomID: "room-2",
		EncryptedMessage: "other-ciphertext",
	}
	if err := store.SaveMessage(conflict, MessagePersistenceMetadata{}); err == nil {
		t.Fatal("expected duplicate message to fail")
	}
	for _, query := range []string{
		`SELECT COUNT(*) FROM users WHERE user_id = 'user-2'`,
		`SELECT COUNT(*) FROM rooms WHERE room_id = 'room-2'`,
	} {
		var count int
		if err := store.db.QueryRow(query).Scan(&count); err != nil || count != 0 {
			t.Fatalf("failed transaction left data: count=%d err=%v", count, err)
		}
	}
	if stats := store.PersistenceStats(); stats.SaveCalls != 2 || stats.SaveFailures != 1 {
		t.Fatalf("unexpected persistence metrics: %+v", stats)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store = reopened
	messages, rooms, _, _, _, _, _, _, _, _, _, _, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(rooms) != 1 || rooms[0] != "room-1" || len(messages["room-1"]) != 1 ||
		messages["room-1"][0].EncryptedMessage != "ciphertext" {
		t.Fatalf("unexpected reopened state: rooms=%v messages=%+v", rooms, messages)
	}
}
