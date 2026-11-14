package server

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestUsernameRegistrationRollback(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "claims.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.UsernameNamespace(""); err != nil {
		t.Fatal(err)
	}
	first := Registration{UsernameClaim: UsernameClaim{UserID: "first", UsernameHash: "hash", UsernameCiphertext: "cipher", UsernamePolicyVersion: 1}, PublicKey: "key"}
	if _, _, err := store.RegisterUsername(first); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateInvite(hashInviteCode("invite"), "first", time.Now().Unix(), time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	second := first
	second.UserID = "second"
	second.InviteCode = "invite"
	if _, _, err := store.RegisterUsername(second); !errors.Is(err, ErrUsernameTaken) {
		t.Fatalf("collision = %v", err)
	}
	valid, err := store.ValidUsernameInvite("invite")
	if err != nil || !valid {
		t.Fatalf("invite consumed: %v %v", valid, err)
	}
	second.UsernameHash = "other"
	if _, _, err := store.RegisterUsername(second); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReplaceUsername(UsernameClaim{UserID: "second", UsernameHash: "hash", UsernameCiphertext: "new", UsernamePolicyVersion: 1}); !errors.Is(err, ErrUsernameTaken) {
		t.Fatalf("rename = %v", err)
	}
	claims, err := store.UsernameClaims()
	if err != nil || claims["second"].UsernameHash != "other" {
		t.Fatalf("rollback failed: %v %v", claims, err)
	}
}

func TestUsernameClaimPersistsAcrossStoreRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "claims.sqlite3")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.UsernameNamespace(""); err != nil {
		t.Fatal(err)
	}
	registration := Registration{
		UsernameClaim: UsernameClaim{
			UserID:                "first",
			UsernameHash:          "opaque-hash",
			UsernameCiphertext:    "client-ciphertext",
			UsernamePolicyVersion: 1,
		},
		PublicKey: "public-key",
	}
	if _, _, err := store.RegisterUsername(registration); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	claims, err := reopened.UsernameClaims()
	if err != nil {
		t.Fatal(err)
	}
	if got := claims["first"].UsernameHash; got != "opaque-hash" {
		t.Fatalf("persisted username hash = %q, want opaque-hash", got)
	}
	registration.UserID = "second"
	if _, _, err := reopened.RegisterUsername(registration); !errors.Is(err, ErrUsernameTaken) {
		t.Fatalf("duplicate after restart = %v, want ErrUsernameTaken", err)
	}
}

func TestUsernameRegistrationDoesNotReplaceUUIDWithMissingKey(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "claims.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.db.Exec(`INSERT INTO users(user_id, public_key, updated_at) VALUES('same-id', NULL, 1)`); err != nil {
		t.Fatal(err)
	}
	_, _, err = store.RegisterUsername(Registration{
		UsernameClaim: UsernameClaim{
			UserID:                "same-id",
			UsernameHash:          "new-hash",
			UsernameCiphertext:    "client-ciphertext",
			UsernamePolicyVersion: 1,
		},
		PublicKey: "new-public-key",
	})
	if !errors.Is(err, ErrIdentityConflict) {
		t.Fatalf("registration with occupied UUID = %v, want ErrIdentityConflict", err)
	}
	var publicKey sql.NullString
	if err := store.db.QueryRow(`SELECT public_key FROM users WHERE user_id='same-id'`).Scan(&publicKey); err != nil {
		t.Fatal(err)
	}
	if publicKey.Valid && publicKey.String != "" {
		t.Fatalf("existing UUID row was overwritten with %q", publicKey.String)
	}
}
