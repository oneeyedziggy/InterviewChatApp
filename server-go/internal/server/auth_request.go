package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strconv"
	"strings"
	"time"
)

const authRequestLifetime = 2 * time.Minute
const authRequestClockSkew = 30 * time.Second

type signedAuthRequest struct {
	Version     string `json:"version"`
	Purpose     string `json:"purpose"`
	Tenant      string `json:"tenant"`
	UserID      string `json:"userId"`
	Session     string `json:"session"`
	CreatedAt   int64  `json:"createdAt"`
	ExpiresAt   int64  `json:"expiresAt"`
	Sequence    uint64 `json:"sequence"`
	OperationID string `json:"operationId"`
	Payload     string `json:"payload"`
	Signature   string `json:"signature"`
}

func (request signedAuthRequest) signingInput() string {
	encode := func(value string) string { return base64.RawURLEncoding.EncodeToString([]byte(value)) }
	digest := sha256.Sum256([]byte(request.Payload))
	return strings.Join([]string{
		request.Version,
		encode(request.Purpose),
		encode(request.Tenant),
		encode(request.UserID),
		encode(request.Session),
		strconv.FormatInt(request.CreatedAt, 10),
		strconv.FormatInt(request.ExpiresAt, 10),
		strconv.FormatUint(request.Sequence, 10),
		encode(request.OperationID),
		hex.EncodeToString(digest[:]),
	}, "|")
}

func (a *authStore) verifyRequest(request signedAuthRequest, tenant, purpose, publicKey string) (authSessionClaims, error) {
	var claims authSessionClaims
	now := time.Now()
	if request.Version != "auth-request:v2" || tenant == "" || purpose == "" || request.Tenant != tenant || request.Purpose != purpose ||
		request.UserID == "" || len(request.UserID) > 256 || len(request.Purpose) > 512 || len(tenant) > 256 ||
		len(request.OperationID) < 16 || len(request.OperationID) > 128 || len(request.Signature) > 16384 ||
		len(request.Payload) > 512*1024 || !json.Valid([]byte(request.Payload)) ||
		request.Sequence == 0 || request.Sequence > maxAuthSequence ||
		request.CreatedAt <= 0 || request.CreatedAt > now.Add(authRequestClockSkew).UnixMilli() ||
		request.ExpiresAt <= now.UnixMilli() || request.ExpiresAt <= request.CreatedAt ||
		request.ExpiresAt-request.CreatedAt > authRequestLifetime.Milliseconds() {
		return claims, errInvalidAuth
	}
	if err := verifyAuthSignature(publicKey, request.signingInput(), request.Signature, now); err != nil {
		return claims, err
	}
	claims, err := a.sessionClaims(request.Session, tenant, now)
	if err != nil || claims.UserID != request.UserID {
		return claims, errInvalidAuth
	}
	a.store.mu.Lock()
	defer a.store.mu.Unlock()
	tx, err := a.store.db.Begin()
	if err != nil {
		return claims, err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE auth_sessions SET expires_at = MAX(expires_at, ?)
		WHERE session_id = ? AND tenant_id = ? AND user_id = ? AND created_at = ? AND absolute_expiry = ?
		AND revoked = 0 AND expires_at > ? AND absolute_expiry > ?`,
		min(now.Add(SessionTTL).UnixMilli(), claims.Expires), claims.ID, tenant, claims.UserID, claims.Issued, claims.Expires, now.UnixMilli(), now.UnixMilli())
	if err != nil {
		return claims, err
	}
	updated, err := result.RowsAffected()
	if err != nil || updated != 1 {
		return claims, errInvalidAuth
	}
	if err := acceptAuthSequence(tx, authScope(tenant, claims.UserID, claims.ID), request.Sequence, claims.Expires); err != nil {
		return claims, err
	}
	return claims, tx.Commit()
}
