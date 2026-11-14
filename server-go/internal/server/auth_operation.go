package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	jose "github.com/go-jose/go-jose/v4"
)

const authMaxOperationAttempts = 5

var errAuthOutcomeUnknown = errors.New("operation outcome is uncertain; check server state before retrying")
var errAuthOperationConflict = errors.New("operation identifier reused with different content")

const authOperationSchema = `CREATE TABLE IF NOT EXISTS auth_operations (
	scope TEXT NOT NULL,
	operation_id TEXT NOT NULL,
	digest TEXT NOT NULL,
	attempts INTEGER NOT NULL,
	status TEXT NOT NULL,
	result BLOB,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY(scope, operation_id)
);`

type authStoredEvent struct {
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

type authOperationResult struct {
	Success   bool              `json:"success"`
	Retryable bool              `json:"retryable"`
	Code      string            `json:"code,omitempty"`
	Message   string            `json:"message,omitempty"`
	Status    int               `json:"status,omitempty"`
	Body      []byte            `json:"body,omitempty"`
	Events    []authStoredEvent `json:"events,omitempty"`
}

func (a *authStore) encryptOperationResult(tx *sql.Tx, result authOperationResult) ([]byte, error) {
	keyID, key, err := a.activeKey(tx)
	if err != nil {
		return nil, err
	}
	encrypter, err := jose.NewEncrypter(jose.A256GCM, jose.Recipient{Algorithm: jose.DIRECT, Key: key, KeyID: keyID}, (&jose.EncrypterOptions{}).WithType("auth-operation+jwe"))
	if err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		return nil, err
	}
	encrypted, err := encrypter.Encrypt(encoded)
	if err != nil {
		return nil, err
	}
	compact, err := encrypted.CompactSerialize()
	return []byte(compact), err
}

func (a *authStore) decryptOperationResult(tx *sql.Tx, encoded []byte) (authOperationResult, error) {
	var result authOperationResult
	encrypted, err := jose.ParseEncrypted(string(encoded), []jose.KeyAlgorithm{jose.DIRECT}, []jose.ContentEncryption{jose.A256GCM})
	if err != nil || encrypted.Header.ExtraHeaders[jose.HeaderType] != "auth-operation+jwe" {
		return result, errAuthOutcomeUnknown
	}
	var key []byte
	if err := tx.QueryRow(`SELECT key_bytes FROM auth_keys WHERE key_id = ?`, encrypted.Header.KeyID).Scan(&key); err != nil {
		return result, err
	}
	plaintext, err := encrypted.Decrypt(key)
	if err != nil {
		return result, err
	}
	err = json.Unmarshal(plaintext, &result)
	return result, err
}

func authOperationDigest(request signedAuthRequest) (string, error) {
	var payload map[string]interface{}
	if err := json.Unmarshal([]byte(request.Payload), &payload); err != nil || payload == nil {
		return "", errInvalidAuth
	}
	delete(payload, "sessionId")
	encoded, err := json.Marshal([]interface{}{request.Purpose, payload})
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return hex.EncodeToString(digest[:]), nil
}

func (a *authStore) beginOperation(request signedAuthRequest) (*authOperationResult, error) {
	digest, err := authOperationDigest(request)
	if err != nil {
		return nil, err
	}
	scope := authScope(request.Tenant, request.UserID, "operations")
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`INSERT INTO auth_operations(scope, operation_id, digest, attempts, status, expires_at)
		VALUES (?, ?, ?, 1, 'pending', ?) ON CONFLICT(scope, operation_id) DO NOTHING`, scope, request.OperationID, digest, time.Now().Add(SessionMaxLifetime).UnixMilli())
	if err != nil {
		return nil, err
	}
	inserted, err := result.RowsAffected()
	if err != nil {
		return nil, err
	}
	if inserted == 1 {
		return nil, tx.Commit()
	}
	var storedDigest, status string
	var attempts int
	var encoded []byte
	if err := tx.QueryRow(`SELECT digest, attempts, status, result FROM auth_operations WHERE scope = ? AND operation_id = ?`, scope, request.OperationID).Scan(&storedDigest, &attempts, &status, &encoded); err != nil {
		return nil, err
	}
	if digest != storedDigest {
		return nil, errAuthOperationConflict
	}
	if status == "pending" {
		return nil, errAuthOutcomeUnknown
	}
	prior, err := a.decryptOperationResult(tx, encoded)
	if err != nil {
		return nil, errAuthOutcomeUnknown
	}
	if status == "completed" || !prior.Retryable || attempts >= authMaxOperationAttempts {
		prior.Retryable = false
		return &prior, nil
	}
	if _, err := tx.Exec(`UPDATE auth_operations SET attempts = attempts + 1, status = 'pending' WHERE scope = ? AND operation_id = ?`, scope, request.OperationID); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func (a *authStore) finishOperation(request signedAuthRequest, result authOperationResult) error {
	status := "failed"
	if result.Success {
		status = "completed"
	}
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	encoded, err := a.encryptOperationResult(tx, result)
	if err != nil {
		return err
	}
	updated, err := tx.Exec(`UPDATE auth_operations SET status = ?, result = ?
		WHERE scope = ? AND operation_id = ? AND status = 'pending'`, status, encoded, authScope(request.Tenant, request.UserID, "operations"), request.OperationID)
	if err != nil {
		return err
	}
	count, err := updated.RowsAffected()
	if err != nil {
		return err
	}
	if count != 1 {
		return errAuthOutcomeUnknown
	}
	return tx.Commit()
}
