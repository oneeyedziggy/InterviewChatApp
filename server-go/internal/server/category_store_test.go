package server

import (
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestRoomOrganizationMigratesAndReopens(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.sqlite3")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(sqliteSchema); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		INSERT INTO rooms(room_id, room_key, room_order, updated_at) VALUES
		('room-b', 'beta', 2, 1),
		('@dmid:a|b', '@dmid:a|b', 1, 1),
		('room-a', 'alpha', 0, 1);
		INSERT INTO users(user_id, username, updated_at) VALUES ('user-1', 'user-1', 1);
		INSERT INTO messages(message_id, room_id, user_id, created_at, content, updated_at)
		VALUES ('message-1', 'room-a', 'user-1', 1, 'existing message', 1);
	`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	t.Run("advanced changes are atomic and durable", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "organization.sqlite3")
		store, err := NewSQLiteStore(path)
		if err != nil {
			t.Fatal(err)
		}
		user := newTestUserSigner(t, "user", "session")
		label := twoUserCiphertext(t, "Private category", user)
		ids := map[string]string{"alpha": "room-a", "beta": "room-b", "gamma": "room-c"}
		if err := store.SaveWithIdentity(nil, []string{"alpha", "beta", "gamma"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil); err != nil {
			t.Fatal(err)
		}
		if err := store.SaveMessage(Message{ID: "existing", RoomID: "room-a", UserID: "user", Content: "keep"}, MessagePersistenceMetadata{RoomKey: "alpha"}); err != nil {
			t.Fatal(err)
		}
		org, err := store.LoadRoomOrganization()
		if err != nil {
			t.Fatal(err)
		}
		defaultID := org.DefaultCategoryID
		org, categoryID, err := store.CreateRoomCategory(label, 1, org.Revision)
		if err != nil {
			t.Fatal(err)
		}
		org, err = store.MoveRoomCategory("room-c", categoryID, org.Revision)
		if err != nil {
			t.Fatal(err)
		}
		org, err = store.ReorderCategoryRoom(defaultID, "room-b", "room-a", org.Revision)
		if err != nil || !reflect.DeepEqual(org.Categories[0].RoomIDs, []string{"room-b", "room-a"}) {
			t.Fatalf("reorder rooms: %+v, %v", org, err)
		}
		org, err = store.ReorderRoomCategory(categoryID, defaultID, org.Revision)
		if err != nil || org.Categories[0].ID != categoryID {
			t.Fatalf("reorder categories: %+v, %v", org, err)
		}
		renamed := twoUserCiphertext(t, "Renamed category", user)
		org, err = store.RenameRoomCategory(categoryID, renamed, 2, org.Revision)
		if err != nil || org.Categories[0].LabelCiphertext != renamed {
			t.Fatalf("rename: %+v, %v", org, err)
		}
		if _, err := store.DeleteRoomCategory(defaultID, categoryID, org.Revision-1); !errors.Is(err, errStaleOrganization) {
			t.Fatalf("stale delete: %v", err)
		}
		if _, err := store.DeleteRoomCategory(defaultID, defaultID, org.Revision); !errors.Is(err, errInvalidCategory) {
			t.Fatalf("same destination: %v", err)
		}
		if _, err := store.ReorderCategoryRoom(categoryID, "room-a", "missing", org.Revision); !errors.Is(err, errInvalidRoom) {
			t.Fatalf("invalid cross-category destination: %v", err)
		}
		if _, err := store.ReorderCategoryRoom(categoryID, "room-a", "room-a", org.Revision); !errors.Is(err, errInvalidRoom) {
			t.Fatalf("cross-category insertion before itself: %v", err)
		}
		afterInvalid, err := store.LoadRoomOrganization()
		if err != nil || !reflect.DeepEqual(org, afterInvalid) {
			t.Fatalf("invalid move changed organization: %+v, %v", afterInvalid, err)
		}
		oldRevision := org.Revision
		org, err = store.ReorderCategoryRoom(categoryID, "room-b", "room-c", org.Revision)
		if err != nil || org.Revision != oldRevision+1 ||
			!reflect.DeepEqual(org.Categories[0].RoomIDs, []string{"room-b", "room-c"}) ||
			!reflect.DeepEqual(org.Categories[1].RoomIDs, []string{"room-a"}) {
			t.Fatalf("cross-category insertion: %+v, %v", org, err)
		}
		if _, err := store.ReorderCategoryRoom(defaultID, "room-b", "room-a", oldRevision); !errors.Is(err, errStaleOrganization) {
			t.Fatalf("stale cross-category move: %v", err)
		}
		org, err = store.ReorderCategoryRoom(defaultID, "room-b", "room-a", org.Revision)
		if err != nil || !reflect.DeepEqual(org.Categories[1].RoomIDs, []string{"room-b", "room-a"}) {
			t.Fatalf("move room back: %+v, %v", org, err)
		}
		if _, err := store.db.Exec(`CREATE TRIGGER reject_test_category_delete BEFORE DELETE ON room_categories BEGIN SELECT RAISE(ABORT, 'delete failed'); END`); err != nil {
			t.Fatal(err)
		}
		if _, err := store.DeleteRoomCategory(defaultID, categoryID, org.Revision); err == nil {
			t.Fatal("expected category deletion failure")
		}
		afterFailure, err := store.LoadRoomOrganization()
		if err != nil || !reflect.DeepEqual(org, afterFailure) {
			t.Fatalf("failed deletion changed organization: %+v, %v", afterFailure, err)
		}
		if _, err := store.db.Exec(`DROP TRIGGER reject_test_category_delete`); err != nil {
			t.Fatal(err)
		}
		org, err = store.DeleteRoomCategory(defaultID, categoryID, org.Revision)
		if err != nil || org.DefaultCategoryID != categoryID || len(org.Categories) != 1 ||
			!reflect.DeepEqual(org.Categories[0].RoomIDs, []string{"room-c", "room-b", "room-a"}) {
			t.Fatalf("delete and reassign: %+v, %v", org, err)
		}
		if err := store.Close(); err != nil {
			t.Fatal(err)
		}
		store, err = NewSQLiteStore(path)
		if err != nil {
			t.Fatal(err)
		}
		defer store.Close()
		reopened, err := store.LoadRoomOrganization()
		if err != nil || !reflect.DeepEqual(org, reopened) {
			t.Fatalf("reopen: %+v, %v", reopened, err)
		}
		messages, _, _, _, _, _, _, _, _, _, _, _, err := store.Load()
		if err != nil || len(messages["alpha"]) != 1 || messages["alpha"][0].Content != "keep" {
			t.Fatalf("deletion changed messages: %+v, %v", messages, err)
		}
	})

	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	organization, err := store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	if len(organization.Categories) != 1 || organization.DefaultCategoryID == "" || organization.Categories[0].ID != organization.DefaultCategoryID {
		t.Fatalf("unexpected default organization: %+v", organization)
	}
	if got, want := organization.Categories[0].RoomIDs, []string{"room-a", "room-b"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("room order = %v, want %v", got, want)
	}
	messages, _, _, _, _, _, _, _, _, _, _, _, err := store.Load()
	if err != nil || len(messages["alpha"]) != 1 || messages["alpha"][0].Content != "existing message" {
		t.Fatalf("existing messages changed: %v, %v", messages, err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	reopened, err := store.LoadRoomOrganization()
	if err != nil || !reflect.DeepEqual(organization, reopened) {
		t.Fatalf("organization changed after restart: %+v, %v", reopened, err)
	}
	for _, roomID := range []string{"@dmid:a|b", "missing"} {
		if _, err := store.MoveRoomCategory(roomID, organization.DefaultCategoryID, organization.Revision); !errors.Is(err, errInvalidRoom) {
			t.Fatalf("move of %q: got %v, want invalid room", roomID, err)
		}
	}
	created, err := store.CreateRegularRoom(RegularRoomCreation{
		RoomID: "room-c", NameHash: "new-room-hash", NameCiphertext: "encrypted-room",
		DirectoryUpdatedAt: 1, CategoryID: organization.DefaultCategoryID, ExpectedRevision: &organization.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := created.Categories[0].RoomIDs, []string{"room-a", "room-b", "room-c"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("rooms after migration and creation = %v, want %v", got, want)
	}
	if _, err := store.CreateRegularRoom(RegularRoomCreation{
		RoomID: "duplicate", NameHash: "new-room-hash", NameCiphertext: "other-ciphertext",
		DirectoryUpdatedAt: 2, CategoryID: created.DefaultCategoryID, ExpectedRevision: &created.Revision,
	}); !errors.Is(err, errRoomNameTaken) {
		t.Fatalf("duplicate hash accepted by store: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	reopened, err = store.LoadRoomOrganization()
	if err != nil || !reflect.DeepEqual(created, reopened) {
		t.Fatalf("repeated migration changed created organization: %+v, %v", reopened, err)
	}
	messages, _, _, _, _, _, _, _, _, _, _, _, err = store.Load()
	if err != nil || len(messages["alpha"]) != 1 || messages["alpha"][0].Content != "existing message" {
		t.Fatalf("repeated migration changed existing messages: %v, %v", messages, err)
	}
}

func TestRoomOrganizationPreservesAssignmentsDuringSaves(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.sqlite3")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ids := map[string]string{"alpha": "room-a", "beta": "room-b", "@dmid:a|b": "@dmid:a|b"}
	save := func(rooms []string) {
		t.Helper()
		if err := store.SaveWithIdentity(nil, rooms, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	save([]string{"alpha", "beta", "@dmid:a|b"})
	if _, err := store.db.Exec(`
		INSERT INTO room_categories(category_id, label_ciphertext, directory_updated_at, category_order)
		VALUES ('custom-category', 'encrypted-label', 123, 1);
		UPDATE room_category_assignments SET category_id = 'custom-category', room_order = 4 WHERE room_id = 'room-b';
		UPDATE room_organization SET revision = 2 WHERE id = 1;
	`); err != nil {
		t.Fatal(err)
	}
	save([]string{"beta", "@dmid:a|b", "alpha"})
	if err := store.SaveMessage(Message{ID: "message-1", RoomID: "room-b", UserID: "user-1", Username: "user-1"}, MessagePersistenceMetadata{RoomKey: "beta"}); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveMessage(Message{ID: "message-2", RoomID: "room-c", UserID: "user-1", Username: "user-1"}, MessagePersistenceMetadata{RoomKey: "gamma"}); err != nil {
		t.Fatal(err)
	}
	organization, err := store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	if organization.Revision != 3 || len(organization.Categories) != 2 {
		t.Fatalf("unexpected organization: %+v", organization)
	}
	if got, want := organization.Categories[0].RoomIDs, []string{"room-a", "room-c"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("default rooms = %v, want %v", got, want)
	}
	if got := organization.Categories[1]; got.ID != "custom-category" || got.LabelCiphertext != "encrypted-label" || got.DirectoryUpdatedAt != 123 || !reflect.DeepEqual(got.RoomIDs, []string{"room-b"}) {
		t.Fatalf("custom category changed: %+v", got)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	loaded, err := reopened.LoadRoomOrganization()
	if err != nil || !reflect.DeepEqual(organization, loaded) {
		t.Fatalf("saved organization changed after restart: %+v, %v", loaded, err)
	}
}

func TestRoomOrganizationFailedAssignmentRollsBackRoom(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "state.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.db.Exec(`
		CREATE TRIGGER reject_test_category BEFORE INSERT ON room_category_assignments
		WHEN NEW.room_id = 'blocked-room'
		BEGIN SELECT RAISE(ABORT, 'assignment failed'); END;
	`); err != nil {
		t.Fatal(err)
	}
	err = store.SaveMessage(Message{ID: "message", RoomID: "blocked-room", UserID: "user"}, MessagePersistenceMetadata{RoomKey: "blocked"})
	if err == nil || !strings.Contains(err.Error(), "assignment failed") {
		t.Fatalf("expected assignment error, got %v", err)
	}
	var count int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM rooms WHERE room_id = 'blocked-room'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed transaction left room behind: %d, %v", count, err)
	}
	if _, err := store.LoadRoomOrganization(); err != nil {
		t.Fatal(err)
	}
}

func TestRoomOrganizationRejectsStaleSnapshotButAllowsExplicitRemoval(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "state.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ids := map[string]string{"alpha": "room-a", "beta": "room-b"}
	if err := store.SaveWithIdentity(nil, []string{"alpha"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveMessage(Message{ID: "message-b", RoomID: "room-b", UserID: "user", Content: "preserve"}, MessagePersistenceMetadata{RoomKey: "beta"}); err != nil {
		t.Fatal(err)
	}
	err = store.SaveWithIdentity(nil, []string{"alpha"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil)
	if err == nil || !strings.Contains(err.Error(), "stale room snapshot") {
		t.Fatalf("expected stale snapshot error, got %v", err)
	}
	organization, err := store.LoadRoomOrganization()
	if err != nil || organization.Revision != 2 || !reflect.DeepEqual(organization.Categories[0].RoomIDs, []string{"room-a", "room-b"}) {
		t.Fatalf("stale snapshot changed organization: %+v, %v", organization, err)
	}
	messages, _, _, _, _, _, _, _, _, _, _, _, err := store.Load()
	if err != nil || len(messages["beta"]) != 1 || messages["beta"][0].Content != "preserve" {
		t.Fatalf("stale snapshot changed messages: %+v, %v", messages, err)
	}
	if err := store.SaveWithIdentityAfterRoomRemoval(nil, []string{"alpha"}, nil, nil, nil, nil, ids, nil, nil, nil, nil, nil, "room-b"); err != nil {
		t.Fatal(err)
	}
	organization, err = store.LoadRoomOrganization()
	if err != nil || organization.Revision != 3 || !reflect.DeepEqual(organization.Categories[0].RoomIDs, []string{"room-a"}) {
		t.Fatalf("explicit removal did not prune assignment: %+v, %v", organization, err)
	}
}

func TestRoomOrganizationRejectsMissingAssignment(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.sqlite3")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveMessage(Message{ID: "message", RoomID: "room", UserID: "user"}, MessagePersistenceMetadata{RoomKey: "regular"}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`DELETE FROM room_category_assignments WHERE room_id = 'room'`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.LoadRoomOrganization(); err == nil {
		t.Fatal("missing category assignment was accepted")
	}
	if err := store.SaveMessage(Message{ID: "message-2", RoomID: "room", UserID: "user"}, MessagePersistenceMetadata{RoomKey: "regular"}); err == nil {
		t.Fatal("save silently repaired a missing category assignment")
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	if reopened, err := NewSQLiteStore(path); err == nil {
		reopened.Close()
		t.Fatal("restart silently repaired a missing category assignment")
	}
}
