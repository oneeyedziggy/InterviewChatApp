package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"sort"
	"strings"
	"time"

	wsrt "chat-server-go/websocket"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

const signedRequestMaxSkew = 5 * time.Minute

type socketMutationAuth struct {
	Version   string            `json:"version"`
	Event     string            `json:"event"`
	UserID    string            `json:"userId"`
	SessionID string            `json:"sessionId"`
	Timestamp int64             `json:"timestamp"`
	Nonce     string            `json:"nonce"`
	Claims    map[string]string `json:"claims"`
	Signature string            `json:"signature"`
}

func normalizeClaimValue(value interface{}) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case float64:
		if typed == float64(int64(typed)) {
			return fmt.Sprintf("%d", int64(typed))
		}
		return fmt.Sprintf("%v", typed)
	case int:
		return fmt.Sprintf("%d", typed)
	case int64:
		return fmt.Sprintf("%d", typed)
	case bool:
		if typed {
			return "true"
		}
		return "false"
	default:
		bytes, _ := json.Marshal(typed)
		return string(bytes)
	}
}

func getNestedPayloadValue(raw map[string]interface{}, path string) interface{} {
	if path == "" {
		return nil
	}
	parts := strings.Split(path, ".")
	var current interface{} = raw
	for _, part := range parts {
		asMap, ok := current.(map[string]interface{})
		if !ok {
			return nil
		}
		next, exists := asMap[part]
		if !exists {
			return nil
		}
		current = next
	}
	return current
}

func canonicalClaimsString(claims map[string]string) string {
	if len(claims) == 0 {
		return ""
	}
	keys := make([]string, 0, len(claims))
	for key := range claims {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		encoded := base64.RawURLEncoding.EncodeToString([]byte(claims[key]))
		parts = append(parts, key+"="+encoded)
	}
	return strings.Join(parts, "&")
}

func buildSignedRequestInput(auth socketMutationAuth) string {
	version := strings.TrimSpace(auth.Version)
	if version == "" {
		version = "v1"
	}
	return fmt.Sprintf(
		"%s|%s|%s|%s|%d|%s|%s",
		version,
		auth.Event,
		auth.UserID,
		auth.SessionID,
		auth.Timestamp,
		auth.Nonce,
		canonicalClaimsString(auth.Claims),
	)
}

func claimDigest(claims map[string]string) string {
	canonical := canonicalClaimsString(claims)
	digest := sha256.Sum256([]byte(canonical))
	return hex.EncodeToString(digest[:])
}

func (cs *ChatServer) markReplayLocked(replayKey string, now time.Time) bool {
	if replayKey == "" {
		return false
	}
	if _, exists := cs.authReplay[replayKey]; exists {
		return false
	}
	cs.authReplay[replayKey] = now
	cs.authReplayOrder = append(cs.authReplayOrder, replayKey)

	// Trim expired and enforce hard cap to avoid unbounded growth.
	cutoff := now.Add(-signedRequestMaxSkew)
	for len(cs.authReplayOrder) > 0 {
		oldest := cs.authReplayOrder[0]
		ts, exists := cs.authReplay[oldest]
		if exists && ts.After(cutoff) && len(cs.authReplayOrder) <= cs.authReplayLimit {
			break
		}
		delete(cs.authReplay, oldest)
		cs.authReplayOrder = cs.authReplayOrder[1:]
	}

	for len(cs.authReplayOrder) > cs.authReplayLimit {
		oldest := cs.authReplayOrder[0]
		delete(cs.authReplay, oldest)
		cs.authReplayOrder = cs.authReplayOrder[1:]
	}

	return true
}

func (cs *ChatServer) verifySignedMutation(
	socket wsrt.ServerSocket,
	raw map[string]interface{},
	expectedEvent string,
	requiredClaims []string,
) (socketMutationAuth, bool) {
	socketIDStr := string(socket.ID())
	if cs.auth != nil {
		if verified, ok := raw["auth"].(verifiedSocketAuth); ok && verified.auth.Event == expectedEvent {
			return verified.auth, true
		}
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Signed v2 request required")
		return socketMutationAuth{}, false
	}
	authRaw, ok := raw["auth"].(map[string]interface{})
	if !ok {
		log.Printf("[%s] ✗ Missing signed auth envelope for %s", socketIDStr, expectedEvent)
		emitActionResult(socket, expectedEvent, false, "invalid_request", "Missing signed auth envelope")
		return socketMutationAuth{}, false
	}

	auth := socketMutationAuth{
		Version:   parseStringField(authRaw, "version"),
		Event:     parseStringField(authRaw, "event"),
		UserID:    parseStringField(authRaw, "userId"),
		SessionID: parseStringField(authRaw, "sessionId"),
		Nonce:     parseStringField(authRaw, "nonce"),
		Signature: parseStringField(authRaw, "signature"),
		Claims:    make(map[string]string),
	}

	if rawTS, exists := authRaw["timestamp"]; exists {
		switch typed := rawTS.(type) {
		case float64:
			auth.Timestamp = int64(typed)
		case int64:
			auth.Timestamp = typed
		case int:
			auth.Timestamp = int64(typed)
		}
	}

	if claimsRaw, ok := authRaw["claims"].(map[string]interface{}); ok {
		for key, value := range claimsRaw {
			auth.Claims[key] = normalizeClaimValue(value)
		}
	}

	if auth.Version == "" {
		auth.Version = "v1"
	}

	if auth.Event != expectedEvent || auth.UserID == "" || auth.SessionID == "" || auth.Timestamp == 0 || auth.Nonce == "" || auth.Signature == "" {
		log.Printf("[%s] ✗ Invalid signed auth fields for %s", socketIDStr, expectedEvent)
		emitActionResult(socket, expectedEvent, false, "invalid_request", "Invalid signed auth fields")
		return socketMutationAuth{}, false
	}

	now := time.Now()
	if time.UnixMilli(auth.Timestamp).Before(now.Add(-signedRequestMaxSkew)) || time.UnixMilli(auth.Timestamp).After(now.Add(signedRequestMaxSkew)) {
		log.Printf("[%s] ✗ Signed request timestamp skew exceeded for %s", socketIDStr, expectedEvent)
		emitActionResult(socket, expectedEvent, false, "invalid_request", "Signed request expired")
		return socketMutationAuth{}, false
	}

	if !cs.isSessionAuthorizedForUser(auth.SessionID, auth.UserID) {
		code, message := cs.getSessionAuthFailure(auth.SessionID, auth.UserID)
		log.Printf("[%s] ✗ Signed request session mismatch for %s (userId=%s, sessionId=%s): %s", socketIDStr, expectedEvent, auth.UserID, sessionIDPreview(auth.SessionID), code)
		emitActionResult(socket, expectedEvent, false, code, message)
		return socketMutationAuth{}, false
	}

	for _, key := range requiredClaims {
		expected := normalizeClaimValue(getNestedPayloadValue(raw, key))
		actual := auth.Claims[key]
		if strings.TrimSpace(actual) == "" {
			log.Printf("[%s] ✗ Signed claim missing for %s key=%s", socketIDStr, expectedEvent, key)
			emitActionResult(socket, expectedEvent, false, "unauthorized", "Signed claim mismatch")
			return socketMutationAuth{}, false
		}
		if expected != actual && strings.TrimSpace(expected) != strings.TrimSpace(actual) {
			log.Printf("[%s] ✗ Signed claim mismatch for %s key=%s", socketIDStr, expectedEvent, key)
			emitActionResult(socket, expectedEvent, false, "unauthorized", "Signed claim mismatch")
			return socketMutationAuth{}, false
		}
	}

	cs.mu.RLock()
	userPubKey := cs.userPubKeys[auth.UserID]
	cs.mu.RUnlock()
	if strings.TrimSpace(userPubKey) == "" {
		log.Printf("[%s] ✗ Missing signer identity for %s", socketIDStr, expectedEvent)
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Signer identity unavailable")
		return socketMutationAuth{}, false
	}

	signingInput := buildSignedRequestInput(auth)
	message := crypto.NewPlainMessageFromString(signingInput)
	publicKey, err := crypto.NewKeyFromArmored(userPubKey)
	if err != nil {
		log.Printf("[%s] ✗ Invalid signer public key for %s: %v", socketIDStr, expectedEvent, err)
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Invalid signer key")
		return socketMutationAuth{}, false
	}
	verifyKeyRing, err := crypto.NewKeyRing(publicKey)
	if err != nil {
		log.Printf("[%s] ✗ Failed to build verify key ring for %s: %v", socketIDStr, expectedEvent, err)
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Invalid signer key")
		return socketMutationAuth{}, false
	}
	signature, err := crypto.NewPGPSignatureFromArmored(auth.Signature)
	if err != nil {
		log.Printf("[%s] ✗ Invalid detached signature encoding for %s: %v", socketIDStr, expectedEvent, err)
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Invalid request signature")
		return socketMutationAuth{}, false
	}
	if err := verifyKeyRing.VerifyDetached(message, signature, now.Unix()); err != nil {
		log.Printf("[%s] ✗ Invalid request signature for %s: %v (claimsDigest=%s)", socketIDStr, expectedEvent, err, claimDigest(auth.Claims))
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Invalid request signature")
		return socketMutationAuth{}, false
	}

	replayKey := fmt.Sprintf("%s:%s:%s", auth.UserID, auth.Event, auth.Nonce)
	cs.mu.Lock()
	allowed := cs.markReplayLocked(replayKey, now)
	cs.mu.Unlock()
	if !allowed {
		log.Printf("[%s] ✗ Replay detected for %s", socketIDStr, expectedEvent)
		emitActionResult(socket, expectedEvent, false, "unauthorized", "Replay detected")
		return socketMutationAuth{}, false
	}

	return auth, true
}
