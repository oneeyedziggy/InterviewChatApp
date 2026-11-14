package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
	jose "github.com/go-jose/go-jose/v4"
)

const authChallengeLifetime = 2 * time.Minute
const authMaxChallengeAttempts = 5

var errInvalidAuth = errors.New("invalid or expired authentication")

const authSchema = authReplaySchema + authOperationSchema + `
CREATE TABLE IF NOT EXISTS auth_keys (
	key_id TEXT PRIMARY KEY NOT NULL,
	key_bytes BLOB NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
	session_id TEXT PRIMARY KEY NOT NULL,
	tenant_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	absolute_expiry INTEGER NOT NULL,
	revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS auth_challenge_counters (
	scope TEXT PRIMARY KEY NOT NULL,
	sequence INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_challenges (
	challenge TEXT PRIMARY KEY NOT NULL,
	scope TEXT NOT NULL,
	sequence INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	attempts INTEGER NOT NULL DEFAULT 0,
	session_token TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_auth_challenges_scope ON auth_challenges(scope, expires_at);
`

type authStore struct {
	store *SQLiteStore
}

type authSessionClaims struct {
	Version int    `json:"version"`
	ID      string `json:"jti"`
	Tenant  string `json:"aud"`
	UserID  string `json:"sub"`
	Issued  int64  `json:"iat"`
	Expires int64  `json:"exp"`
}

func newAuthStore(store *SQLiteStore) (*authStore, error) {
	if store.filepath != ":memory:" {
		if err := os.Chmod(store.filepath, 0o600); err != nil {
			return nil, err
		}
	}
	if _, err := store.db.Exec(authSchema); err != nil {
		return nil, err
	}
	return &authStore{store: store}, nil
}

func pruneAuthState(tx *sql.Tx, now int64) error {
	for _, statement := range []string{
		`DELETE FROM auth_sessions WHERE expires_at <= ?`,
		`DELETE FROM auth_challenges WHERE expires_at <= ?`,
		`DELETE FROM auth_replay_windows WHERE expires_at <= ?`,
		`DELETE FROM auth_operations WHERE expires_at <= ?`,
	} {
		if _, err := tx.Exec(statement, now); err != nil {
			return err
		}
	}
	return nil
}

func authRandomID() (string, error) {
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(random[:]), nil
}

func authScope(tenant, userID, sessionID string) string {
	encoded, _ := json.Marshal([]string{tenant, userID, sessionID})
	return string(encoded)
}

func (a *authStore) activeKey(tx *sql.Tx) (string, []byte, error) {
	var keyID string
	var key []byte
	err := tx.QueryRow(`SELECT key_id, key_bytes FROM auth_keys ORDER BY created_at DESC, key_id DESC LIMIT 1`).Scan(&keyID, &key)
	if err != sql.ErrNoRows {
		return keyID, key, err
	}
	return a.rotateKeyTx(tx)
}

func (a *authStore) rotateKeyTx(tx *sql.Tx) (string, []byte, error) {
	var key []byte
	keyID, err := authRandomID()
	if err != nil {
		return "", nil, err
	}
	key = make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return "", nil, err
	}
	_, err = tx.Exec(`INSERT INTO auth_keys(key_id, key_bytes, created_at)
		VALUES (?, ?, MAX(?, COALESCE((SELECT MAX(created_at) + 1 FROM auth_keys), 0)))`, keyID, key, time.Now().UnixMilli())
	return keyID, key, err
}

func (a *authStore) rotateKey() error {
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, _, err := a.rotateKeyTx(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (a *authStore) issueSessionTx(tx *sql.Tx, tenant, userID string, now time.Time) (string, error) {
	if tenant == "" || userID == "" {
		return "", errInvalidAuth
	}
	sessionID, err := authRandomID()
	if err != nil {
		return "", err
	}
	claims := authSessionClaims{Version: 2, ID: sessionID, Tenant: tenant, UserID: userID, Issued: now.UnixMilli(), Expires: now.Add(SessionMaxLifetime).UnixMilli()}
	if _, err := tx.Exec(`INSERT INTO auth_sessions(session_id, tenant_id, user_id, created_at, expires_at, absolute_expiry)
		VALUES (?, ?, ?, ?, ?, ?)`, sessionID, tenant, userID, claims.Issued, now.Add(SessionTTL).UnixMilli(), claims.Expires); err != nil {
		return "", err
	}
	keyID, key, err := a.activeKey(tx)
	if err != nil {
		return "", err
	}
	encrypter, err := jose.NewEncrypter(jose.A256GCM, jose.Recipient{Algorithm: jose.DIRECT, Key: key, KeyID: keyID}, (&jose.EncrypterOptions{}).WithType("auth-session+jwe"))
	if err != nil {
		return "", err
	}
	encoded, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encrypted, err := encrypter.Encrypt(encoded)
	if err != nil {
		return "", err
	}
	return encrypted.CompactSerialize()
}

func (a *authStore) issueSession(tenant, userID string) (string, error) {
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if err := pruneAuthState(tx, time.Now().UnixMilli()); err != nil {
		return "", err
	}
	token, err := a.issueSessionTx(tx, tenant, userID, time.Now())
	if err != nil {
		return "", err
	}
	return token, tx.Commit()
}

func (a *authStore) sessionClaims(token, tenant string, now time.Time) (authSessionClaims, error) {
	var claims authSessionClaims
	if len(token) > 4096 {
		return claims, errInvalidAuth
	}
	encrypted, err := jose.ParseEncrypted(token, []jose.KeyAlgorithm{jose.DIRECT}, []jose.ContentEncryption{jose.A256GCM})
	if err != nil || encrypted.Header.ExtraHeaders[jose.HeaderType] != "auth-session+jwe" {
		return claims, errInvalidAuth
	}
	var key []byte
	if err := a.store.db.QueryRow(`SELECT key_bytes FROM auth_keys WHERE key_id = ?`, encrypted.Header.KeyID).Scan(&key); err != nil {
		return claims, errInvalidAuth
	}
	plaintext, err := encrypted.Decrypt(key)
	if err != nil || json.Unmarshal(plaintext, &claims) != nil {
		return claims, errInvalidAuth
	}
	if claims.Version != 2 || claims.ID == "" || claims.UserID == "" || claims.Tenant != tenant || claims.Issued > now.UnixMilli() || claims.Expires <= now.UnixMilli() || claims.Expires <= claims.Issued {
		return claims, errInvalidAuth
	}
	return claims, nil
}

func (a *authStore) validateSession(token, tenant string, touch bool) (authSessionClaims, int64, error) {
	now := time.Now()
	claims, err := a.sessionClaims(token, tenant, now)
	if err != nil {
		return claims, 0, err
	}
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	var expiresAt int64
	err = a.store.db.QueryRow(`SELECT expires_at FROM auth_sessions WHERE session_id = ? AND tenant_id = ? AND user_id = ?
		AND created_at = ? AND absolute_expiry = ? AND revoked = 0 AND expires_at > ?`, claims.ID, tenant, claims.UserID, claims.Issued, claims.Expires, now.UnixMilli()).Scan(&expiresAt)
	if err != nil {
		return claims, 0, errInvalidAuth
	}
	if touch {
		expiresAt = min(now.Add(SessionTTL).UnixMilli(), claims.Expires)
		_, err = a.store.db.Exec(`UPDATE auth_sessions SET expires_at = MAX(expires_at, ?) WHERE session_id = ?`, expiresAt, claims.ID)
	}
	return claims, expiresAt, err
}

func (a *authStore) revokeUser(tenant, userID string) error {
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	_, err := a.store.db.Exec(`UPDATE auth_sessions SET revoked = 1 WHERE tenant_id = ? AND user_id = ?`, tenant, userID)
	return err
}

func (a *authStore) challenge(tenant, userID string) (string, error) {
	if tenant == "" || userID == "" {
		return "", errInvalidAuth
	}
	nonce, err := authRandomID()
	if err != nil {
		return "", err
	}
	now := time.Now()
	scope := authScope(tenant, userID, "login")
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if err := pruneAuthState(tx, now.UnixMilli()); err != nil {
		return "", err
	}
	var outstanding int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM auth_challenges WHERE scope = ?`, scope).Scan(&outstanding); err != nil {
		return "", err
	}
	if outstanding >= 16 {
		return "", errors.New("too many pending login challenges")
	}
	var sequence uint64
	if err := tx.QueryRow(`INSERT INTO auth_challenge_counters(scope, sequence) VALUES (?, 1)
		ON CONFLICT(scope) DO UPDATE SET sequence = sequence + 1 RETURNING sequence`, scope).Scan(&sequence); err != nil {
		return "", err
	}
	if sequence > maxAuthSequence {
		return "", errInvalidAuth
	}
	expiresAt := now.Add(authChallengeLifetime).UnixMilli()
	challenge := strings.Join([]string{"auth-login:v2", base64.RawURLEncoding.EncodeToString([]byte(tenant)), base64.RawURLEncoding.EncodeToString([]byte(userID)), strconv.FormatUint(sequence, 10), strconv.FormatInt(now.UnixMilli(), 10), strconv.FormatInt(expiresAt, 10), nonce}, "|")
	if _, err := tx.Exec(`INSERT INTO auth_challenges(challenge, scope, sequence, expires_at) VALUES (?, ?, ?, ?)`, challenge, scope, sequence, expiresAt); err != nil {
		return "", err
	}
	return challenge, tx.Commit()
}

func verifyAuthSignature(publicKey, input, signature string, now time.Time) error {
	key, err := crypto.NewKeyFromArmored(publicKey)
	if err != nil {
		return errInvalidAuth
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		return errInvalidAuth
	}
	detached, err := crypto.NewPGPSignatureFromArmored(signature)
	if err != nil || keyRing.VerifyDetached(crypto.NewPlainMessageFromString(input), detached, now.Unix()) != nil {
		return errInvalidAuth
	}
	return nil
}

func (a *authStore) answerChallenge(tenant, userID, publicKey, challenge, signature string) (string, error) {
	now := time.Now()
	if len(challenge) > 4096 || len(signature) > 16384 || verifyAuthSignature(publicKey, challenge, signature, now) != nil {
		return "", errInvalidAuth
	}
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var sequence uint64
	var expiresAt int64
	var attempts int
	var priorToken string
	scope := authScope(tenant, userID, "login")
	if err := tx.QueryRow(`SELECT sequence, expires_at, attempts, session_token FROM auth_challenges WHERE challenge = ? AND scope = ?`, challenge, scope).Scan(&sequence, &expiresAt, &attempts, &priorToken); err != nil || expiresAt <= now.UnixMilli() || attempts >= authMaxChallengeAttempts {
		return "", errInvalidAuth
	}
	if _, err := tx.Exec(`UPDATE auth_challenges SET attempts = attempts + 1 WHERE challenge = ?`, challenge); err != nil {
		return "", err
	}
	if priorToken != "" {
		return priorToken, tx.Commit()
	}
	if err := acceptAuthSequence(tx, scope, sequence, expiresAt); err != nil {
		return "", err
	}
	token, err := a.issueSessionTx(tx, tenant, userID, now)
	if err != nil {
		return "", fmt.Errorf("issue challenge session: %w", err)
	}
	if _, err := tx.Exec(`UPDATE auth_challenges SET session_token = ? WHERE challenge = ?`, token, challenge); err != nil {
		return "", err
	}
	return token, tx.Commit()
}
