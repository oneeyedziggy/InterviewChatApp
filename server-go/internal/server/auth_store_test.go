package server

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func TestAuthSessionsPersistAndFailClosed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "auth.db")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	token, err := auth.issueSession("tenant", "user")
	if err != nil {
		t.Fatal(err)
	}
	if len(strings.Split(token, ".")) != 5 {
		t.Fatal("expected compact encrypted JWE")
	}
	if _, _, err := auth.validateSession(token, "other-tenant", false); err == nil {
		t.Fatal("cross-tenant session accepted")
	}
	for _, invalid := range []string{"legacy-session-id", token[:len(token)/2], "X" + token[1:]} {
		if _, _, err := auth.validateSession(invalid, "tenant", true); err == nil {
			t.Fatal("invalid token accepted")
		}
	}
	if err := auth.rotateKey(); err != nil {
		t.Fatal(err)
	}
	rotated, err := auth.issueSession("tenant", "user")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Split(rotated, ".")[0] == strings.Split(token, ".")[0] {
		t.Fatal("rotated session did not use a new key ID")
	}
	store.Close()
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err = newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	claims, expiry, err := auth.validateSession(token, "tenant", true)
	if err != nil || claims.UserID != "user" || expiry <= time.Now().UnixMilli() {
		t.Fatalf("session after restart: %v", err)
	}
	if _, _, err := auth.validateSession(rotated, "tenant", true); err != nil {
		t.Fatalf("rotated key after restart: %v", err)
	}
	if err := auth.revokeUser("tenant", "user"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := auth.validateSession(token, "tenant", true); err == nil {
		t.Fatal("revoked session accepted")
	}
	second, err := auth.issueSession("tenant", "user")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`UPDATE auth_sessions SET expires_at = 0`); err != nil {
		t.Fatal(err)
	}
	if _, _, err := auth.validateSession(second, "tenant", true); err == nil {
		t.Fatal("expired idle session accepted")
	}
}

func TestAuthPublicChallengeRetryAndReplay(t *testing.T) {
	path := filepath.Join(t.TempDir(), "auth.db")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	key, err := crypto.GenerateKey("account", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	challenge, err := auth.challenge("tenant", "user")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(challenge, "auth-login:v2|") {
		t.Fatal("expected public scoped challenge")
	}
	detached, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(challenge))
	if err != nil {
		t.Fatal(err)
	}
	signature, err := detached.GetArmored()
	if err != nil {
		t.Fatal(err)
	}
	for _, attempt := range []struct{ tenant, user, challenge, signature string }{
		{"other", "user", challenge, signature},
		{"tenant", "other", challenge, signature},
		{"tenant", "user", challenge + "x", signature},
		{"tenant", "user", challenge, "invalid"},
	} {
		if _, err := auth.answerChallenge(attempt.tenant, attempt.user, publicKey, attempt.challenge, attempt.signature); err == nil {
			t.Fatal("invalid challenge proof accepted")
		}
	}
	firstToken := ""
	for attempt := range authMaxChallengeAttempts {
		if attempt == 1 {
			if err := store.Close(); err != nil {
				t.Fatal(err)
			}
			store, err = NewSQLiteStore(path)
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()
			auth, err = newAuthStore(store)
			if err != nil {
				t.Fatal(err)
			}
		}
		token, err := auth.answerChallenge("tenant", "user", publicKey, challenge, signature)
		if err != nil {
			t.Fatal(err)
		}
		if firstToken == "" {
			firstToken = token
		}
		if token != firstToken {
			t.Fatal("retry minted another session")
		}
	}
	if _, err := auth.answerChallenge("tenant", "user", publicKey, challenge, signature); err == nil {
		t.Fatal("accepted challenge after retry limit")
	}
	var sessions int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM auth_sessions`).Scan(&sessions); err != nil || sessions != 1 {
		t.Fatalf("session count = %d, error = %v", sessions, err)
	}
	newChallenge, err := auth.challenge("tenant", "user")
	if err != nil || newChallenge == challenge {
		t.Fatalf("fresh login challenge: %v", err)
	}
	if _, err := auth.answerChallenge("tenant", "user", publicKey, newChallenge, signature); err == nil {
		t.Fatal("old signature accepted for new challenge")
	}
	if _, err := store.db.Exec(`UPDATE auth_challenges SET expires_at = 0 WHERE challenge = ?`, challenge); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.answerChallenge("tenant", "user", publicKey, challenge, signature); err == nil {
		t.Fatal("expired challenge accepted")
	}
}
