package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func TestPluginHTTPPublicationAndModeration(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "plugins.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	key, err := crypto.GenerateKey("publisher", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	ring, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	server := &ChatServer{serverID: "tenant-a", store: store, userPubKeys: map[string]string{"alice": publicKey}}
	publication := testPluginPublication(t, "calendar@1", "alice")
	signature, err := ring.SignDetached(crypto.NewPlainMessageFromString(pluginPublicationInput("tenant-a", "alice", publication.Manifest, publication.Digest)))
	if err != nil {
		t.Fatal(err)
	}
	armored, err := signature.GetArmored()
	if err != nil {
		t.Fatal(err)
	}
	body := map[string]string{"manifest": publication.Manifest, "artifact": base64.StdEncoding.EncodeToString(publication.Artifact), "signature": armored}
	request := func(userID, method, path string, body interface{}) *httptest.ResponseRecorder {
		t.Helper()
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(encoded))
		if userID != "" {
			req = req.WithContext(context.WithValue(req.Context(), authHTTPRequestKey{}, signedAuthRequest{UserID: userID, Tenant: "tenant-a"}))
		}
		response := httptest.NewRecorder()
		server.handleModules(response, req)
		return response
	}
	if response := request("", http.MethodGet, "/api/modules", nil); response.Code != 401 {
		t.Fatalf("unsigned request: %d", response.Code)
	}
	t.Setenv("MODULE_UPLOADS", "disabled")
	if response := request("alice", http.MethodPost, "/api/modules", body); response.Code != 403 {
		t.Fatalf("disabled uploads: %d", response.Code)
	}
	t.Setenv("MODULE_UPLOADS", "open")
	if response := request("alice", http.MethodPost, "/api/modules", body); response.Code != 201 {
		t.Fatalf("publish: %d %s", response.Code, response.Body.String())
	}
	if response := request("alice", http.MethodGet, "/api/modules/artifacts/"+publication.Digest, nil); response.Code != 410 {
		t.Fatalf("pending download: %d", response.Code)
	}
	status := map[string]string{"digest": publication.Digest, "status": "approved"}
	if response := request("alice", http.MethodPost, "/api/modules/status", status); response.Code != 403 {
		t.Fatalf("ungranted moderation: %d", response.Code)
	}
	t.Setenv("MODULE_ADMIN_USER_IDS", "alice")
	if response := request("alice", http.MethodPost, "/api/modules/status", status); response.Code != 200 {
		t.Fatalf("approve: %d", response.Code)
	}
	response := request("alice", http.MethodGet, "/api/modules/artifacts/"+publication.Digest, nil)
	if response.Code != 200 || !bytes.Equal(response.Body.Bytes(), publication.Artifact) {
		t.Fatalf("download: %d", response.Code)
	}
	if response.Header().Get("X-Content-Type-Options") != "nosniff" || response.Header().Get("Content-Disposition") == "" {
		t.Fatal("missing artifact security headers")
	}
	status["status"] = "revoked"
	if response := request("alice", http.MethodPost, "/api/modules/status", status); response.Code != 200 {
		t.Fatalf("revoke: %d", response.Code)
	}
	if response := request("alice", http.MethodGet, "/api/modules/artifacts/"+publication.Digest, nil); response.Code != 410 {
		t.Fatalf("revoked download: %d", response.Code)
	}
	server.serverID = "other-tenant"
	if response := request("alice", http.MethodPost, "/api/modules", body); response.Code != 401 {
		t.Fatalf("cross-tenant signature: %d", response.Code)
	}
}

func TestPluginHTTPRequiresSignedAuth(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	server := &ChatServer{auth: auth, serverID: "tenant-a"}
	for _, path := range []string{"/api/modules", "/api/modules/status", "/api/modules/artifacts/abc"} {
		response := httptest.NewRecorder()
		if server.authenticateHTTP(response, httptest.NewRequest(http.MethodGet, path, nil)) {
			t.Fatalf("unsigned plugin route accepted: %s", path)
		}
		if response.Code != 401 {
			t.Fatalf("expected auth failure: %d", response.Code)
		}
	}
}
