package server

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestConcurrentCategoryMovesRejectStaleRevision(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "state.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	signer := newTestUserSigner(t, "user", "session")
	ciphertext := twoUserCiphertext(t, "Label", signer)
	organization, err := store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	organization, firstID, err := store.CreateRoomCategory(ciphertext, time.Now().UnixMilli(), organization.Revision)
	if err != nil {
		t.Fatal(err)
	}
	organization, secondID, err := store.CreateRoomCategory(ciphertext, time.Now().UnixMilli(), organization.Revision)
	if err != nil {
		t.Fatal(err)
	}
	organization, err = store.CreateRegularRoom(RegularRoomCreation{
		RoomID: "room", NameHash: "hash", NameCiphertext: "ciphertext",
		DirectoryUpdatedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for _, categoryID := range []string{firstID, secondID} {
		go func(id string) {
			_, err := store.MoveRoomCategory("room", id, organization.Revision)
			results <- err
		}(categoryID)
	}
	first, second := <-results, <-results
	if !((first == nil && errors.Is(second, errStaleOrganization)) ||
		(second == nil && errors.Is(first, errStaleOrganization))) {
		t.Fatalf("expected one successful move and one stale request, got %v and %v", first, second)
	}
}
