package server

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

type pluginArtifactStore interface {
	SavePlugin(PluginPublication) error
	ListPlugins(string, bool) ([]PluginPublication, error)
	PluginArtifact(string) ([]byte, error)
	SetPluginStatus(string, string) error
	RoomDisplay(string) (*RoomDisplay, error)
}

func pluginUserListed(variable, userID string) bool {
	for _, value := range strings.Split(os.Getenv(variable), ",") {
		if strings.TrimSpace(value) == userID && userID != "" {
			return true
		}
	}
	return false
}

func pluginPublishAllowed(userID string) bool {
	switch os.Getenv("MODULE_UPLOADS") {
	case "open":
		return true
	case "trusted":
		return pluginUserListed("MODULE_TRUSTED_PUBLISHERS", userID) || pluginUserListed("MODULE_ADMIN_USER_IDS", userID)
	case "owner-only":
		return pluginUserListed("MODULE_ADMIN_USER_IDS", userID)
	default:
		return false
	}
}

func (cs *ChatServer) handleModules(w http.ResponseWriter, r *http.Request) {
	request, verified := r.Context().Value(authHTTPRequestKey{}).(signedAuthRequest)
	if !verified || request.UserID == "" {
		writeUsernameError(w, 401, "reauthentication_required", "Signed plugin request required")
		return
	}
	store, ok := cs.store.(pluginArtifactStore)
	if !ok {
		writeUsernameError(w, 503, "store_unavailable", "Plugin storage unavailable")
		return
	}
	path := r.URL.Path
	if index := strings.Index(path, "/api/modules"); index >= 0 {
		path = path[index+len("/api/modules"):]
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	admin := pluginUserListed("MODULE_ADMIN_USER_IDS", request.UserID)
	if path == "/events" { cs.handleModuleEvents(w,r,request); return }
	if path == "/room" && r.Method == http.MethodGet {
		roomID := r.URL.Query().Get("roomId")
		cs.mu.RLock()
		room, exists := cs.roomsByID[roomID]
		visible := exists && isRoomVisibleToUser(cs.messages, room, request.UserID)
		participants := []string{}
		if visible { for userID := range cs.userPubKeys { if isRoomVisibleToUser(cs.messages,room,userID) { participants=append(participants,userID) } } }
		cs.mu.RUnlock()
		if !visible {
			http.NotFound(w, r)
			return
		}
		display, err := store.RoomDisplay(roomID)
		if err != nil {
			writeUsernameError(w, 503, "store_unavailable", "Room display unavailable")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"display": display, "tenantId": cs.serverID, "participantIds":participants})
		return
	}
	if path == "" && r.Method == http.MethodGet {
		plugins, err := store.ListPlugins(request.UserID, admin)
		if err != nil {
			writeUsernameError(w, 503, "store_unavailable", "Plugin catalog unavailable")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"plugins": plugins, "tenantId": cs.serverID, "canPublish": pluginPublishAllowed(request.UserID), "canModerate": admin,
			"builtinIds": []string{"text@1", "chat-game@1"},
		})
		return
	}
	if path == "" && r.Method == http.MethodPost {
		if !pluginPublishAllowed(request.UserID) {
			writeUsernameError(w, 403, "uploads_disabled", "Plugin uploads are disabled for this account")
			return
		}
		var body struct {
			Manifest  string `json:"manifest"`
			Artifact  string `json:"artifact"`
			Signature string `json:"signature"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			writeUsernameError(w, 400, "invalid_request", "Invalid plugin publication")
			return
		}
		manifest, err := validatePluginManifest(body.Manifest)
		if err != nil {
			writeUsernameError(w, 400, "invalid_manifest", "Invalid plugin manifest")
			return
		}
		artifact, err := base64.StdEncoding.Strict().DecodeString(body.Artifact)
		if err != nil || len(artifact) > maxPluginBytes || len(body.Signature) > 16*1024 {
			writeUsernameError(w, 400, "invalid_artifact", "Invalid plugin artifact")
			return
		}
		cs.mu.RLock()
		publicKey := cs.userPubKeys[request.UserID]
		cs.mu.RUnlock()
		key, err := crypto.NewKeyFromArmored(publicKey)
		if err != nil {
			writeUsernameError(w, 401, "invalid_publisher", "Publisher key unavailable")
			return
		}
		ring, err := crypto.NewKeyRing(key)
		if err != nil {
			writeUsernameError(w, 401, "invalid_publisher", "Invalid publisher key")
			return
		}
		signature, err := crypto.NewPGPSignatureFromArmored(body.Signature)
		if err != nil || ring.VerifyDetached(crypto.NewPlainMessageFromString(pluginPublicationInput(cs.serverID, request.UserID, body.Manifest, manifest.ArtifactDigest)), signature, time.Now().Unix()) != nil {
			writeUsernameError(w, 401, "invalid_signature", "Invalid publisher artifact signature")
			return
		}
		publication := PluginPublication{Manifest: body.Manifest, Digest: manifest.ArtifactDigest, PublisherUserID: request.UserID, PublisherPublicKey: publicKey, Signature: body.Signature, Artifact: artifact}
		if err := store.SavePlugin(publication); err != nil {
			writeUsernameError(w, 409, "publication_rejected", "Plugin identity, artifact integrity or quota check failed")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{"digest": manifest.ArtifactDigest, "status": "pending"})
		return
	}
	if path == "/status" && r.Method == http.MethodPost {
		if !admin {
			writeUsernameError(w, 403, "not_admin", "Plugin moderation requires an operator grant")
			return
		}
		var body struct {
			Digest string `json:"digest"`
			Status string `json:"status"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || store.SetPluginStatus(body.Digest, body.Status) != nil {
			writeUsernameError(w, 400, "invalid_request", "Invalid artifact or moderation status")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]bool{"success": true})
		return
	}
	if strings.HasPrefix(path, "/artifacts/") && r.Method == http.MethodGet {
		digest := strings.TrimPrefix(path, "/artifacts/")
		if !pluginDigestPattern.MatchString(digest) {
			http.NotFound(w, r)
			return
		}
		artifact, err := store.PluginArtifact(digest)
		if err != nil {
			writeUsernameError(w, 410, "artifact_unavailable", "Plugin artifact unavailable or revoked")
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", `attachment; filename="`+digest+`.mjs.gz"`)
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
		_, _ = w.Write(artifact)
		return
	}
	http.NotFound(w, r)
}
