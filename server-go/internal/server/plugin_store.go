package server

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const maxPluginBytes = 512 * 1024
const maxPluginManifestBytes = 16 * 1024
const pluginPublisherQuota = 10 * 1024 * 1024

var pluginIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,47}@[1-9][0-9]{0,2}$`)
var pluginDigestPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type PluginManifest struct {
	SpecVersion      int               `json:"specVersion"`
	ID               string            `json:"id"`
	Kind             string            `json:"kind"`
	DisplayName      string            `json:"displayName"`
	ArtifactDigest   string            `json:"artifactDigest"`
	ArtifactEncoding string            `json:"artifactEncoding"`
	Permissions      []string          `json:"permissions"`
	ExternalChat     string            `json:"externalChat,omitempty"`
	EventKinds       []PluginEventKind `json:"eventKinds,omitempty"`
}

type PluginEventKind struct {
	Kind      string `json:"kind"`
	Ephemeral bool   `json:"ephemeral"`
}

type PluginPublication struct {
	Manifest           string `json:"manifest"`
	Digest             string `json:"digest"`
	PublisherUserID    string `json:"publisherUserId"`
	PublisherPublicKey string `json:"publisherPublicKey"`
	Signature          string `json:"signature"`
	Status             string `json:"status"`
	UploadedAt         int64  `json:"uploadedAt"`
	Artifact           []byte `json:"-"`
}

const pluginSchema = `
CREATE TABLE IF NOT EXISTS plugin_owners (
 plugin_id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_artifacts (
 digest TEXT PRIMARY KEY NOT NULL, plugin_id TEXT NOT NULL,
 manifest TEXT NOT NULL, publisher_user_id TEXT NOT NULL,
 publisher_public_key TEXT NOT NULL, signature TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', uploaded_at INTEGER NOT NULL,
 artifact BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS room_displays (
 room_id TEXT PRIMARY KEY NOT NULL, module_id TEXT NOT NULL, digest TEXT NOT NULL,
 params_ciphertext TEXT NOT NULL, created_by TEXT NOT NULL
);`

type RoomDisplay struct {
	RoomID           string `json:"roomId"`
	ModuleID         string `json:"moduleId"`
	Digest           string `json:"digest"`
	ParamsCiphertext string `json:"paramsCiphertext"`
	CreatedBy        string `json:"createdBy"`
}

func (store *SQLiteStore) SaveRoomDisplay(display RoomDisplay) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	return saveRoomDisplay(store.db, display)
}

type roomDisplayDatabase interface {
	Exec(string, ...interface{}) (sql.Result, error)
	QueryRow(string, ...interface{}) *sql.Row
}

func saveRoomDisplay(db roomDisplayDatabase, display RoomDisplay) error {
	if display.RoomID == "" || display.CreatedBy == "" || !pluginIDPattern.MatchString(display.ModuleID) ||
		!pluginDigestPattern.MatchString(display.Digest) || len(display.ParamsCiphertext) > 256*1024 {
		return errors.New("invalid room display")
	}
	if _, err := db.Exec(pluginSchema); err != nil {
		return err
	}
	if display.ModuleID != "text@1" && display.ModuleID != "chat-game@1" {
		var raw string
		if err := db.QueryRow("SELECT manifest FROM plugin_artifacts WHERE digest = ? AND status = 'approved'", display.Digest).Scan(&raw); err != nil {
			return errors.New("room display is not approved")
		}
		manifest, err := validatePluginManifest(raw)
		if err != nil || manifest.ID != display.ModuleID || manifest.Kind != "display" {
			return errors.New("room display identity mismatch")
		}
	}
	_, err := db.Exec("INSERT INTO room_displays(room_id,module_id,digest,params_ciphertext,created_by) VALUES(?,?,?,?,?)",
		display.RoomID, display.ModuleID, display.Digest, display.ParamsCiphertext, display.CreatedBy)
	return err
}

func (store *SQLiteStore) RoomDisplay(roomID string) (*RoomDisplay, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(pluginSchema); err != nil {
		return nil, err
	}
	var display RoomDisplay
	err := store.db.QueryRow("SELECT room_id,module_id,digest,params_ciphertext,created_by FROM room_displays WHERE room_id = ?", roomID).
		Scan(&display.RoomID, &display.ModuleID, &display.Digest, &display.ParamsCiphertext, &display.CreatedBy)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &display, nil
}

func validatePluginManifest(raw string) (PluginManifest, error) {
	var manifest PluginManifest
	if len(raw) > maxPluginManifestBytes || !utf8.ValidString(raw) {
		return manifest, errors.New("invalid plugin manifest size")
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&manifest); err != nil {
		return manifest, err
	}
	var trailing interface{}
	if decoder.Decode(&trailing) != io.EOF {
		return manifest, errors.New("trailing plugin manifest data")
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal([]byte(raw), &fields) != nil {
		return manifest, errors.New("invalid plugin manifest")
	}
	if manifest.SpecVersion != 1 || !pluginIDPattern.MatchString(manifest.ID) ||
		!pluginDigestPattern.MatchString(manifest.ArtifactDigest) || manifest.ArtifactEncoding != "gzip" ||
		strings.TrimSpace(manifest.DisplayName) == "" || utf8.RuneCountInString(manifest.DisplayName) > 80 ||
		(manifest.Kind != "display" && manifest.Kind != "content-transform") || manifest.Permissions == nil {
		return manifest, errors.New("invalid plugin identity or format")
	}
	permissions := map[string]bool{}
	for _, permission := range manifest.Permissions {
		if permissions[permission] || (permission != "room:events" && permission != "message:read" &&
			permission != "message:render-override" && permission != "storage:local") {
			return manifest, errors.New("unsupported plugin permission")
		}
		permissions[permission] = true
	}
	if manifest.Kind == "display" {
		if manifest.ExternalChat != "visible" && manifest.ExternalChat != "collapsible" && manifest.ExternalChat != "hidden" {
			return manifest, errors.New("display must declare externalChat")
		}
	} else if fields["externalChat"] != nil || permissions["room:events"] ||
		!permissions["message:read"] || !permissions["message:render-override"] {
		return manifest, errors.New("invalid transform permissions")
	}
	if permissions["room:events"] {
		if len(manifest.EventKinds) == 0 || len(manifest.EventKinds) > 32 {
			return manifest, errors.New("missing event kinds")
		}
		seen := map[string]bool{}
		for _, event := range manifest.EventKinds {
			if !moduleEventKindPattern.MatchString(event.Kind) || strings.HasPrefix(event.Kind, "host:") || seen[event.Kind] {
				return manifest, errors.New("invalid event kinds")
			}
			seen[event.Kind] = true
		}
	} else if fields["eventKinds"] != nil {
		return manifest, errors.New("event kinds require room event permission")
	}
	return manifest, nil
}

func pluginPublicationInput(tenant, publisher, manifest, digest string) string {
	manifestHash := sha256.Sum256([]byte(manifest))
	encoded, _ := json.Marshal([]string{"plugin-artifact:v1", tenant, publisher, hex.EncodeToString(manifestHash[:]), digest})
	return string(encoded)
}

func (store *SQLiteStore) SavePlugin(publication PluginPublication) error {
	manifest, err := validatePluginManifest(publication.Manifest)
	if err != nil {
		return err
	}
	if manifest.ID == "text@1" || manifest.ID == "chat-game@1" {
		return errors.New("reserved first-party plugin ID")
	}
	digest := sha256.Sum256(publication.Artifact)
	if len(publication.Artifact) > maxPluginBytes || len(publication.Artifact) < 3 ||
		!bytes.Equal(publication.Artifact[:3], []byte{0x1f, 0x8b, 8}) ||
		hex.EncodeToString(digest[:]) != manifest.ArtifactDigest || publication.Digest != manifest.ArtifactDigest ||
		publication.PublisherUserID == "" || publication.PublisherPublicKey == "" || publication.Signature == "" {
		return errors.New("invalid plugin artifact")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(pluginSchema); err != nil {
		return err
	}
	transaction, err := store.db.Begin()
	if err != nil {
		return err
	}
	defer transaction.Rollback()
	var owner string
	err = transaction.QueryRow("SELECT user_id FROM plugin_owners WHERE plugin_id = ?", manifest.ID).Scan(&owner)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if owner != "" && owner != publication.PublisherUserID {
		return errors.New("plugin ID belongs to another publisher")
	}
	var priorOwner, priorManifest string
	err = transaction.QueryRow("SELECT publisher_user_id, manifest FROM plugin_artifacts WHERE digest = ?", publication.Digest).Scan(&priorOwner, &priorManifest)
	if err == nil {
		if priorOwner != publication.PublisherUserID || priorManifest != publication.Manifest {
			return errors.New("artifact identity conflict")
		}
		return transaction.Commit()
	}
	if err != sql.ErrNoRows {
		return err
	}
	var used int
	if err := transaction.QueryRow("SELECT COALESCE(SUM(length(artifact)), 0) FROM plugin_artifacts WHERE publisher_user_id = ?", publication.PublisherUserID).Scan(&used); err != nil {
		return err
	}
	if used+len(publication.Artifact) > pluginPublisherQuota {
		return errors.New("publisher artifact quota exceeded")
	}
	if _, err := transaction.Exec("INSERT OR IGNORE INTO plugin_owners(plugin_id, user_id) VALUES(?, ?)", manifest.ID, publication.PublisherUserID); err != nil {
		return err
	}
	_, err = transaction.Exec(`INSERT INTO plugin_artifacts(digest,plugin_id,manifest,publisher_user_id,publisher_public_key,signature,status,uploaded_at,artifact)
VALUES(?,?,?,?,?,?,'pending',?,?)`, publication.Digest, manifest.ID, publication.Manifest, publication.PublisherUserID, publication.PublisherPublicKey, publication.Signature, time.Now().UnixMilli(), publication.Artifact)
	if err != nil {
		return err
	}
	return transaction.Commit()
}

func (store *SQLiteStore) ListPlugins(viewer string, admin bool) ([]PluginPublication, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(pluginSchema); err != nil {
		return nil, err
	}
	rows, err := store.db.Query(`SELECT digest,manifest,publisher_user_id,publisher_public_key,signature,status,uploaded_at
FROM plugin_artifacts WHERE status IN ('approved','revoked') OR publisher_user_id = ? OR ? ORDER BY uploaded_at DESC`, viewer, admin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []PluginPublication{}
	for rows.Next() {
		var publication PluginPublication
		if err := rows.Scan(&publication.Digest, &publication.Manifest, &publication.PublisherUserID, &publication.PublisherPublicKey, &publication.Signature, &publication.Status, &publication.UploadedAt); err != nil {
			return nil, err
		}
		result = append(result, publication)
	}
	return result, rows.Err()
}

func (store *SQLiteStore) PluginArtifact(digest string) ([]byte, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(pluginSchema); err != nil {
		return nil, err
	}
	var artifact []byte
	if err := store.db.QueryRow("SELECT artifact FROM plugin_artifacts WHERE digest = ? AND status = 'approved'", digest).Scan(&artifact); err != nil {
		return nil, err
	}
	actual := sha256.Sum256(artifact)
	if hex.EncodeToString(actual[:]) != digest {
		return nil, errors.New("stored artifact integrity failure")
	}
	return artifact, nil
}

func (store *SQLiteStore) SetPluginStatus(digest, status string) error {
	if !pluginDigestPattern.MatchString(digest) || (status != "approved" && status != "revoked") {
		return errors.New("invalid plugin status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(pluginSchema); err != nil {
		return err
	}
	result, err := store.db.Exec("UPDATE plugin_artifacts SET status = ? WHERE digest = ?", status, digest)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count != 1 {
		return sql.ErrNoRows
	}
	return nil
}
