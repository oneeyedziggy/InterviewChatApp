package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	server "chat-server-go/internal/server"
)

func TestSafeOutputPathStaysWithinDataDirectory(t *testing.T) {
	dataDir := t.TempDir()
	path, err := safeOutputPath(dataDir, "actors/fixtures.json")
	if err != nil {
		t.Fatalf("safeOutputPath failed: %v", err)
	}
	if path != filepath.Join(dataDir, "actors", "fixtures.json") {
		t.Fatalf("unexpected output path: %s", path)
	}
	if _, err := safeOutputPath(dataDir, filepath.Join("..", "fixtures.json")); err == nil {
		t.Fatal("expected path escape to fail")
	}
}

func TestFixtureRegistrationAndInvitesUseV2Auth(t *testing.T) {
	t.Setenv("PERFORMANCE_RUN_ID", "auth-fixture-test")
	manager, err := server.NewServerManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer manager.Close()
	endpoint := httptest.NewServer(server.NewHTTPHandler(manager))
	defer endpoint.Close()
	base, err := url.Parse(endpoint.URL)
	if err != nil {
		t.Fatal(err)
	}
	client := &fixtureClient{baseURL: base, http: &http.Client{}}
	if err := client.loadServerKey(context.Background()); err != nil {
		t.Fatal(err)
	}
	first, err := client.registerActor(context.Background(), 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if first.ServerID != client.serverID || len(strings.Split(first.SessionID, ".")) != 5 {
		t.Fatal("fixture lacks canonical tenant or JWE session")
	}
	invite, err := client.createInvite(context.Background(), first)
	if err != nil {
		t.Fatal(err)
	}
	second, err := client.registerActor(context.Background(), 1, invite)
	if err != nil {
		t.Fatal(err)
	}
	if second.UserID == first.UserID {
		t.Fatal("fixture actors share an identity")
	}
	if _, err := client.createInvite(context.Background(), first); err != nil {
		t.Fatalf("subsequent signed invite request: %v", err)
	}
}

func TestWriteManifestUsesPrivatePermissions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fixtures.json")
	if err := writeManifest(path, manifest{Version: 1}); err != nil {
		t.Fatalf("writeManifest failed: %v", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat manifest: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("manifest permissions are too broad: %o", info.Mode().Perm())
	}
}
