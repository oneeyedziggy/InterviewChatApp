package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSPAStaticRoutes(t *testing.T) {
	output := t.TempDir()
	if err := os.WriteFile(filepath.Join(output, "index.html"), []byte("<!doctype html><title>SPA entry</title>"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(output, "static", "js"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(output, "static", "js", "app.js"), []byte("console.log('spa');"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(output, "private-key-broker-sw.js"), []byte("self.onmessage = () => {};"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OUT_DIR", output)
	t.Setenv("APP_BASE_PATH", "/chatApp")
	handler := NewHTTPHandler(&ServerManager{})
	cases := []struct {
		path   string
		method string
		status int
		entry  bool
	}{
		{"/login", http.MethodGet, http.StatusOK, true},
		{"/diagrams/database", http.MethodGet, http.StatusOK, true},
		{"/chatApp/login", http.MethodGet, http.StatusOK, true},
		{"/chatApp/diagrams/database", http.MethodGet, http.StatusOK, true},
		{"/private-key-broker-sw.js", http.MethodGet, http.StatusOK, false},
		{"/static/js/app.js", http.MethodGet, http.StatusOK, false},
		{"/chatApp/static/js/app.js", http.MethodGet, http.StatusOK, false},
		{"/static/js/missing.js", http.MethodGet, http.StatusNotFound, false},
		{"/static/wasm/missing.wasm", http.MethodGet, http.StatusNotFound, false},
		{"/chatApp/static/js/missing.js", http.MethodGet, http.StatusNotFound, false},
		{"/_next/static/js/missing.js", http.MethodGet, http.StatusNotFound, false},
		{"/chatApp/_next/static/js/missing.js", http.MethodGet, http.StatusNotFound, false},
		{"/api/not-a-route", http.MethodGet, http.StatusNotFound, false},
		{"/api", http.MethodGet, http.StatusNotFound, false},
		{"/login", http.MethodPost, http.StatusMethodNotAllowed, false},
	}
	for _, test := range cases {
		t.Run(test.method+test.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(test.method, test.path, nil))
			if response.Code != test.status {
				t.Fatalf("expected %d, got %d: %s", test.status, response.Code, response.Body.String())
			}
			if strings.Contains(response.Body.String(), "SPA entry") != test.entry {
				t.Fatalf("unexpected SPA fallback: %s", response.Body.String())
			}
		})
	}

	for _, assetPath := range []string{"/static/js/app.js", "/chatApp/static/js/app.js"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, assetPath, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("expected asset %s to return 200, got %d", assetPath, response.Code)
		}
		if contentType := response.Header().Get("Content-Type"); !strings.Contains(contentType, "javascript") {
			t.Fatalf("expected JavaScript MIME type for %s, got %q", assetPath, contentType)
		}
	}
}
