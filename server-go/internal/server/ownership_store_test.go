package server

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestOwnershipBootstrapAndRoomTransfer(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "ownership.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	_, existing, err := store.RegisterUsername(Registration{
		UsernameClaim: UsernameClaim{UserID: "alice", UsernameHash: "alice-hash", UsernameCiphertext: "alice-cipher", UsernamePolicyVersion: 1},
		PublicKey:     "alice-key", ServerID: "server-a",
	})
	if err != nil || existing {
		t.Fatalf("register first owner: existing=%v err=%v", existing, err)
	}
	owners, err := store.ServerOwners("server-a")
	if err != nil || len(owners) != 1 || owners[0] != "alice" {
		t.Fatalf("first server owner: owners=%v err=%v", owners, err)
	}

	organization, err := store.CreateRegularRoom(RegularRoomCreation{
		RoomID: "room-a", NameHash: "room-hash", NameCiphertext: "room-cipher",
		DirectoryUpdatedAt: time.Now().UnixMilli(), CreatorUserID: "alice", ServerID: "server-a",
	})
	if err != nil {
		t.Fatal(err)
	}
	if organization.DefaultCategoryID == "" {
		t.Fatal("room creation did not preserve organization")
	}
	roomOwners, explicit, err := store.ExplicitRoomOwners("room-a")
	if err != nil || !explicit || len(roomOwners) != 1 || roomOwners[0] != "alice" {
		t.Fatalf("room owner: owners=%v explicit=%v err=%v", roomOwners, explicit, err)
	}

	if _, err := store.db.Exec(`INSERT INTO users(user_id,public_key,public_key_updated_at,updated_at) VALUES(?,?,?,?)`,
		"bob", "bob-key", time.Now().UnixMilli(), time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	event, err := store.TransferRoomOwner("server-a", "room-a", "alice", "bob")
	if err != nil {
		t.Fatal(err)
	}
	if event.Action != "transfer" || len(event.PreviousOwners) != 1 || len(event.NewOwners) != 1 ||
		event.PreviousOwners[0] != "alice" || event.NewOwners[0] != "bob" {
		t.Fatalf("unexpected room transfer event: %+v", event)
	}
	roomOwners, explicit, err = store.ExplicitRoomOwners("room-a")
	if err != nil || !explicit || len(roomOwners) != 1 || roomOwners[0] != "bob" {
		t.Fatalf("transferred room owner: owners=%v explicit=%v err=%v", roomOwners, explicit, err)
	}
}

func TestOwnershipRejectsLastServerRelinquish(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "ownership.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, _, err := store.RegisterUsername(Registration{
		UsernameClaim: UsernameClaim{UserID: "alice", UsernameHash: "alice-hash", UsernameCiphertext: "alice-cipher", UsernamePolicyVersion: 1},
		PublicKey:     "alice-key", ServerID: "server-a",
	}); err != nil {
		t.Fatal(err)
	}
	_, err = store.RelinquishServerOwner("server-a", "alice")
	if !errors.Is(err, ErrOwnerless) {
		t.Fatalf("last server owner relinquish: %v", err)
	}
	owners, err := store.ServerOwners("server-a")
	if err != nil || len(owners) != 1 || owners[0] != "alice" {
		t.Fatalf("owner changed after rejection: owners=%v err=%v", owners, err)
	}
}
