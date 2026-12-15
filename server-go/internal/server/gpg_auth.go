package server

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

// generateInviteCode returns a random, URL-safe, single-use invite token.
// Only its hash is ever persisted (see hashInviteCode), never the plaintext.
func generateInviteCode() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func hashInviteCode(code string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(code)))
	return hex.EncodeToString(sum[:])
}

// handleCreateInvite lets any authenticated existing member mint a
// time-limited, single-use invite code for this server.
func (cs *ChatServer) handleCreateInvite(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(CreateInviteResponse{Error: "Method not allowed"})
		return
	}

	var req CreateInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		json.NewEncoder(w).Encode(CreateInviteResponse{Error: "Invalid request format"})
		return
	}

	if req.SessionID == "" || !cs.isSessionAuthorizedForUser(req.SessionID, req.UserID) {
		log.Printf("[handleCreateInvite] ✗ Invalid session for user: %s", req.UserID)
		json.NewEncoder(w).Encode(CreateInviteResponse{Error: "Invalid session"})
		return
	}

	code, err := generateInviteCode()
	if err != nil {
		log.Printf("[handleCreateInvite] ✗ Failed to generate invite code: %v", err)
		json.NewEncoder(w).Encode(CreateInviteResponse{Error: "Failed to generate invite"})
		return
	}

	now := time.Now().Unix()
	expiresAt := time.Now().Add(InviteTTL).Unix()
	inviteID, err := cs.store.CreateInvite(hashInviteCode(code), req.UserID, now, expiresAt)
	if err != nil {
		log.Printf("[handleCreateInvite] ✗ Failed to persist invite: %v", err)
		json.NewEncoder(w).Encode(CreateInviteResponse{Error: "Failed to create invite"})
		return
	}

	log.Printf("[handleCreateInvite] ✓ Invite created by user: %s", req.UserID)
	json.NewEncoder(w).Encode(CreateInviteResponse{InviteID: inviteID, Code: code, ExpiresAt: expiresAt})
}

func (cs *ChatServer) handleListInvites(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	invites, err := cs.store.ListInvites()
	if err != nil {
		http.Error(w, "failed to list invites", http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(invites)
}

func (cs *ChatServer) handleRevokeInvite(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var request ManageInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.UserID == "" || request.SessionID == "" || request.InviteID == "" {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid request"})
		return
	}
	if !cs.isSessionAuthorizedForUser(request.SessionID, request.UserID) {
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid session"})
		return
	}
	if err := cs.store.RevokeInvite(request.InviteID); err != nil {
		http.Error(w, "failed to revoke invite", http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

// handleGetServerPublicKey returns the server's public key
func (cs *ChatServer) handleGetServerPublicKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(map[string]string{"error": "Method not allowed"})
		return
	}

	response := map[string]string{
		"publicKey": cs.serverPublicKey,
	}

	json.NewEncoder(w).Encode(response)
}

func (cs *ChatServer) handleServerStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	hasUsers, err := cs.store.HasAnyUsers()
	if err != nil {
		http.Error(w, "failed to inspect server", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"requiresInvite": hasUsers, "alias": cs.alias, "serverId": cs.serverID, "usernameNamespace": cs.usernameNamespace, "usernamePolicyVersion": 1, "mlsEnabled": cs.mls != nil})
}

// handleAuth is a single auth endpoint used on page load to validate an
// existing session or return the server public key so the client can start
// a login flow. Request body may include { sessionId: string }.
func (cs *ChatServer) handleAuth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(map[string]string{"error": "Method not allowed"})
		return
	}

	var req struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		// Bad request; still provide server public key so client can proceed to login
		json.NewEncoder(w).Encode(map[string]any{"valid": false, "serverPublicKey": cs.serverPublicKey})
		return
	}

	if req.SessionID == "" {
		json.NewEncoder(w).Encode(map[string]any{"valid": false, "serverPublicKey": cs.serverPublicKey})
		return
	}

	// Revalidating also slides the idle window forward, so an active client
	// never needs a separate keep-alive request.
	storedUserID, expiresAt, exists := cs.lookupAuthSession(req.SessionID, true)
	if !exists || storedUserID == "" {
		json.NewEncoder(w).Encode(map[string]any{"valid": false, "serverPublicKey": cs.serverPublicKey})
		return
	}

	json.NewEncoder(w).Encode(map[string]any{
		"valid":              true,
		"userId":             storedUserID,
		"expiresAt":          expiresAt.UTC().UnixMilli(),
		"idleTimeoutSeconds": int64(SessionTTL / time.Second),
	})
}

func (cs *ChatServer) handleLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == http.MethodOptions {
		return
	}
	if r.Method != http.MethodPost {
		writeUsernameError(w, 405, "invalid_request", "Method not allowed")
		return
	}
	var req LoginRequest
	r.Body = http.MaxBytesReader(w, r.Body, 512*1024)
	if json.NewDecoder(r.Body).Decode(&req) != nil || strings.TrimSpace(req.UserID) == "" {
		writeUsernameError(w, 400, "invalid_request", "Invalid login request")
		return
	}
	if req.EncryptedUUID != "" {
		writeUsernameError(w, 401, "reauthentication_required", "Legacy authentication is no longer supported")
		return
	}
	if !cs.allowUsernameRequest(r) {
		writeUsernameError(w, 429, "rate_limited", "Too many login requests")
		return
	}
	cs.registrationMu.Lock()
	defer cs.registrationMu.Unlock()
	cs.mu.RLock()
	userPubKey, userExists := cs.userPubKeys[req.UserID]
	cs.mu.RUnlock()
	if !userExists {
		if req.PublicKey != "" && req.Challenge == "" {
			cs.registerUsernameLogin(w, r, req)
			return
		}
		writeUsernameError(w, 401, "unauthorized", "Account not found")
		return
	}
	if strings.TrimSpace(userPubKey) == "" || (req.PublicKey != "" && req.PublicKey != userPubKey) {
		usernameError(w, ErrIdentityConflict)
		return
	}
	if _, err := crypto.NewKeyFromArmored(userPubKey); err != nil {
		usernameError(w, ErrIdentityConflict)
		return
	}
	if cs.auth == nil {
		writeUsernameError(w, 503, "session_unavailable", "Authentication storage is unavailable")
		return
	}
	if req.Challenge == "" {
		challenge, err := cs.auth.challenge(cs.serverID, req.UserID)
		if err != nil {
			writeUsernameError(w, 429, "challenge_unavailable", "Unable to issue login challenge. Please retry shortly.")
			return
		}
		_ = json.NewEncoder(w).Encode(LoginResponse{Challenge: challenge, UserID: req.UserID, ServerPublicKey: cs.serverPublicKey})
		return
	}
	token, err := cs.auth.answerChallenge(cs.serverID, req.UserID, userPubKey, req.Challenge, req.Signature)
	if err != nil {
		writeUsernameError(w, 401, "challenge_failed", "Login proof expired or was rejected. Please try signing in again.")
		return
	}
	cs.setUser(req.UserID, token)
	_ = json.NewEncoder(w).Encode(LoginResponse{SessionID: token, UserID: req.UserID, ServerPublicKey: cs.serverPublicKey})
}

// handleDeleteUser handles user account deletion
func (cs *ChatServer) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	// Handle OPTIONS preflight
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(DeleteUserResponse{
			Error: "Method not allowed",
		})
		return
	}

	var req DeleteUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		log.Printf("[handleDeleteUser] ✗ Failed to decode request: %v", err)
		json.NewEncoder(w).Encode(DeleteUserResponse{
			Error: "Invalid request format",
		})
		return
	}

	// Validate session
	if req.SessionID == "" {
		log.Printf("[handleDeleteUser] ✗ Missing session ID")
		json.NewEncoder(w).Encode(DeleteUserResponse{
			Error: "Session ID required",
		})
		return
	}

	// Verify session
	storedUserID, _, exists := cs.lookupAuthSession(req.SessionID, false)
	if !exists || storedUserID == "" || storedUserID != req.UserID {
		log.Printf("[handleDeleteUser] ✗ Invalid session for user: %s", req.UserID)
		json.NewEncoder(w).Encode(DeleteUserResponse{
			Error: "Invalid session",
		})
		return
	}

	if sqliteStore, ok := cs.store.(*SQLiteStore); ok {
		if err := sqliteStore.PrepareAccountDeletion(cs.serverID, req.UserID); err != nil {
			if errors.Is(err, ErrOwnerless) {
				w.WriteHeader(http.StatusConflict)
				json.NewEncoder(w).Encode(DeleteUserResponse{
					Error: "Owner cannot leave server",
				})
				return
			}
			writeUsernameError(w, 503, "outcome_unknown", "Unable to confirm ownership continuity")
			return
		}
	}

	log.Printf("[handleDeleteUser] Deleting user: %s", req.UserID)
	if cs.auth != nil {
		if err := cs.auth.revokeUser(cs.serverID, req.UserID); err != nil {
			writeUsernameError(w, 500, "session_unavailable", "Unable to revoke account sessions")
			return
		}
	}

	// Delete user from server state
	cs.mu.Lock()

	// Remove from users map
	delete(cs.users, req.UserID)
	delete(cs.userSocketsByID, req.UserID)

	// Remove from userPubKeys
	delete(cs.userPubKeys, req.UserID)
	delete(cs.userPubKeysUpdatedAt, req.UserID)
	delete(cs.usernameCiphertexts, req.UserID)
	delete(cs.userDirectoryUpdatedAt, req.UserID)
	delete(cs.usernameClaims, req.UserID)
	for hash, userID := range cs.usernameHashes {
		if userID == req.UserID {
			delete(cs.usernameHashes, hash)
		}
	}

	// Remove from roomMembers
	for roomID := range cs.roomMembers {
		if cs.roomMembers[roomID] != nil {
			delete(cs.roomMembers[roomID], req.UserID)
		}
	}

	// Remove from userLastSeen
	delete(cs.userLastSeen, req.UserID)

	// Remove session from cache
	cs.sessionCache.Delete(req.SessionID)

	cs.mu.Unlock()

	// Save state to disk
	persistErr := func() error {
		cs.mu.RLock()
		messagesCopy := make(Messages)
		for k, v := range cs.messages {
			messagesCopy[k] = make([]Message, len(v))
			copy(messagesCopy[k], v)
		}
		roomsCopy := make([]string, len(cs.rooms))
		copy(roomsCopy, cs.rooms)
		usersCopy := make(map[string]string)
		for k, v := range cs.users {
			usersCopy[k] = v
		}
		userPubKeysCopy := make(map[string]string)
		for k, v := range cs.userPubKeys {
			userPubKeysCopy[k] = v
		}
		userPubKeysUpdatedAtCopy := make(map[string]int64)
		for k, v := range cs.userPubKeysUpdatedAt {
			userPubKeysUpdatedAtCopy[k] = v
		}
		userDirectoryUpdatedAtCopy := make(map[string]int64)
		for k, v := range cs.userDirectoryUpdatedAt {
			userDirectoryUpdatedAtCopy[k] = v
		}
		roomDirectoryUpdatedAtCopy := make(map[string]int64)
		for k, v := range cs.roomDirectoryUpdatedAt {
			roomDirectoryUpdatedAtCopy[k] = v
		}
		roomNameCiphertextsCopy := make(map[string]string)
		for k, v := range cs.roomNameCiphertexts {
			roomNameCiphertextsCopy[k] = v
		}
		roomNameHashesCopy := make(map[string]string)
		for k, v := range cs.roomNameHashes {
			roomNameHashesCopy[k] = v
		}
		usernameCiphertextsCopy := make(map[string]string)
		for k, v := range cs.usernameCiphertexts {
			usernameCiphertextsCopy[k] = v
		}
		cs.mu.RUnlock()
		roomIDsCopy := cs.getIdentityMapsForSave()

		if err := cs.store.SaveWithIdentity(messagesCopy, roomsCopy, usersCopy, userPubKeysCopy, userPubKeysUpdatedAtCopy, nil, roomIDsCopy, roomNameHashesCopy, roomNameCiphertextsCopy, usernameCiphertextsCopy, userDirectoryUpdatedAtCopy, roomDirectoryUpdatedAtCopy); err != nil {
			log.Printf("[handleDeleteUser] ✗ Failed to save state: %v", err)
			return err
		}
		return nil
	}()
	if persistErr != nil {
		writeUsernameError(w, 503, "outcome_unknown", "Unable to confirm account deletion. Check server state before retrying.")
		return
	}

	// Note: User list update will be broadcast by the socket handler
	// We don't have direct access to defaultNsp here, but the deletion
	// will be reflected in the next user list update

	log.Printf("[handleDeleteUser] ✓ User deleted: %s", req.UserID)
	json.NewEncoder(w).Encode(DeleteUserResponse{
		Success: true,
	})
}
