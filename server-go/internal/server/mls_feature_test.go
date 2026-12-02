package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func TestMLSGateControlsStoreAndStatus(t *testing.T) {
	key, err := crypto.GenerateKey("server", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { SetMLSEnabled(false) })
	for _, enabled := range []bool{false, true} {
		SetMLSEnabled(enabled)
		cs := newChatServer(filepath.Join(t.TempDir(), "gate.db"), keyRing, publicKey)
		var tables int
		if err := cs.store.(*SQLiteStore).db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name LIKE 'mls\_%' ESCAPE '\'`).Scan(&tables); err != nil {
			t.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		cs.handleServerStatus(recorder, httptest.NewRequest(http.MethodGet, "/api/server-status", nil))
		var status struct {
			MLSEnabled bool `json:"mlsEnabled"`
		}
		if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
			t.Fatal(err)
		}
		cs.auth.store.Close()
		cs.sessionCache.Close()
		cs.userCache.Close()
		if (cs.mls != nil) != enabled || (tables > 0) != enabled || status.MLSEnabled != enabled {
			t.Fatalf("enabled=%t: store=%t tables=%d status=%t", enabled, cs.mls != nil, tables, status.MLSEnabled)
		}
	}
}
