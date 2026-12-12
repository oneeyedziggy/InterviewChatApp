package server

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

func TestRegularRoomManagementIsAtomicAndDurable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rooms.sqlite3")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	user := newTestUserSigner(t, "user", "session")
	ciphertext := twoUserCiphertext(t, "Renamed room", user)
	ids := map[string]string{"alpha": "room-a", "beta": "room-b"}
	if err := store.SaveWithIdentity(nil, []string{"alpha", "beta"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveMessage(Message{ID: "message", RoomID: "room-a", UserID: "user", Content: "history"},
		MessagePersistenceMetadata{RoomKey: "alpha"}); err != nil {
		t.Fatal(err)
	}
	if err := store.RenameRegularRoom("room-a", ciphertext, strings.Repeat("a", 64), 0, 1); err != nil {
		t.Fatal(err)
	}
	if err := store.RenameRegularRoom("room-a", ciphertext, strings.Repeat("b", 64), 0, 2); !errors.Is(err, errStaleOrganization) {
		t.Fatalf("stale rename accepted: %v", err)
	}
	if err := store.RenameRegularRoom("room-b", ciphertext, strings.Repeat("a", 64), 0, 2); !errors.Is(err, errRoomNameTaken) {
		t.Fatalf("duplicate rename accepted: %v", err)
	}
	if err := store.RenameRegularRoom("@dmid:a|b", ciphertext, strings.Repeat("b", 64), 0, 2); !errors.Is(err, errInvalidRoom) {
		t.Fatalf("DM rename accepted: %v", err)
	}
	// A captured message save must not roll back newer room metadata.
	if err := store.SaveMessage(Message{ID: "other", RoomID: "room-a", UserID: "user", Content: "other"},
		MessagePersistenceMetadata{RoomKey: "alpha", RoomNameCiphertext: "stale"}); err != nil {
		t.Fatal(err)
	}
	var stored string
	if err := store.db.QueryRow(`SELECT room_name_ciphertext FROM rooms WHERE room_id = 'room-a'`).Scan(&stored); err != nil || stored != ciphertext {
		t.Fatalf("rename was reverted: %q, %v", stored, err)
	}
	org, err := store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(mlsSchema + `
		INSERT INTO mls_groups(group_id, server_room_id, current_epoch, created_by, created_at)
			VALUES ('group-a', 'room-a', 0, 'user', 1);
		INSERT INTO mls_log(group_id, server_seq, epoch, kind, sender_user_id, sender_device_id, payload, received_at)
			VALUES ('group-a', 1, 0, 'app', 'user', 'device', X'01', 1);`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`CREATE TRIGGER reject_room_delete BEFORE DELETE ON rooms BEGIN SELECT RAISE(ABORT, 'test'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DeleteRegularRoom("room-a", org.Revision); err == nil {
		t.Fatal("failed deletion reported success")
	}
	var deleted int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM deleted_rooms`).Scan(&deleted); err != nil || deleted != 0 {
		t.Fatalf("failed deletion left a tombstone: %d, %v", deleted, err)
	}
	if _, err := store.db.Exec(`DROP TRIGGER reject_room_delete`); err != nil {
		t.Fatal(err)
	}
	next, err := store.DeleteRegularRoom("room-a", org.Revision)
	if err != nil || next.Revision != org.Revision+1 {
		t.Fatalf("delete failed: %+v, %v", next, err)
	}
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE room_id = 'room-a'`).Scan(&deleted); err != nil || deleted != 0 {
		t.Fatalf("room history survived: %d, %v", deleted, err)
	}
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM mls_log WHERE group_id = 'group-a'`).Scan(&deleted); err != nil || deleted != 0 {
		t.Fatalf("MLS history survived: %d, %v", deleted, err)
	}
	if err := store.SaveWithIdentity(nil, []string{"alpha", "beta"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil); err == nil {
		t.Fatal("stale snapshot resurrected deleted room")
	}
	if err := store.Save(nil, []string{"alpha", "beta"}, nil, nil); err == nil {
		t.Fatal("stale snapshot with no IDs resurrected deleted room")
	}
	if err := store.SaveMessage(Message{ID: "late", RoomID: "room-a", UserID: "user"},
		MessagePersistenceMetadata{RoomKey: "alpha"}); err == nil {
		t.Fatal("late message resurrected deleted room")
	}
	reopened, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.db.Close()
	org, err = reopened.LoadRoomOrganization()
	if err != nil || len(org.Categories[0].RoomIDs) != 1 || org.Categories[0].RoomIDs[0] != "room-b" {
		t.Fatalf("deletion was not durable: %+v, %v", org, err)
	}
}
