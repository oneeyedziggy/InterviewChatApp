package server

import (
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func TestAuthReplayWindow(t *testing.T) {
	var window authReplayWindow
	for _, sequence := range []uint64{1, 4, 2, 3, 64, 65} {
		var err error
		window, err = window.accept(sequence)
		if err != nil {
			t.Fatalf("accept %d: %v", sequence, err)
		}
	}
	for _, sequence := range []uint64{0, 1, 2, 4, 64, 65, maxAuthSequence + 1} {
		if _, err := window.accept(sequence); err == nil {
			t.Fatalf("accepted invalid or repeated sequence %d", sequence)
		}
	}
	window, _ = window.accept(maxAuthSequence)
	if _, err := window.accept(maxAuthSequence - 63); err != nil {
		t.Fatal(err)
	}
	if _, err := window.accept(maxAuthSequence - 64); err == nil {
		t.Fatal("accepted sequence outside window")
	}
}

func TestAuthReplayPersistenceAndConcurrency(t *testing.T) {
	path := filepath.Join(t.TempDir(), "auth.db")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.db.SetMaxOpenConns(1)
	if _, err := store.db.Exec(authReplaySchema); err != nil {
		t.Fatal(err)
	}
	accept := func(scope string, sequence uint64) error {
		tx, err := store.db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if err := acceptAuthSequence(tx, scope, sequence, 1000); err != nil {
			return err
		}
		return tx.Commit()
	}
	var accepted atomic.Int32
	var workers sync.WaitGroup
	for range 12 {
		workers.Go(func() {
			if accept("user:session", 5) == nil {
				accepted.Add(1)
			}
		})
	}
	workers.Wait()
	if accepted.Load() != 1 {
		t.Fatalf("accepted %d concurrent duplicates", accepted.Load())
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if err := accept("user:session", 5); err != errAuthReplay {
		t.Fatalf("replay after restart: %v", err)
	}
	if err := accept("user:session", 4); err != nil {
		t.Fatalf("out of order after restart: %v", err)
	}
	if err := accept("user:other-session", 5); err != nil {
		t.Fatalf("separate session: %v", err)
	}
}
