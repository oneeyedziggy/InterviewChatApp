package server

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func writeResetFixture(t *testing.T, path string, contents []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, contents, 0o600); err != nil {
		t.Fatal(err)
	}
}

func resetFixture(t *testing.T) (string, string, []string) {
	t.Helper()
	root := t.TempDir()
	external := filepath.Join(t.TempDir(), "tenant.sqlite3")
	defaultDB := filepath.Join(root, "chat-state.sqlite3")
	keys := []string{
		filepath.Join(root, "server-gpg-key.asc"),
		filepath.Join(root, "server-gpg-private-key.asc"),
		filepath.Join(filepath.Dir(external), "tenant.server-gpg-key.asc"),
		filepath.Join(filepath.Dir(external), "tenant.server-gpg-private-key.asc"),
	}
	for _, path := range append([]string{defaultDB, defaultDB + "-wal", external, external + "-shm"}, keys...) {
		writeResetFixture(t, path, []byte("fixture"))
	}
	registry, err := json.Marshal(serverRegistryFile{Servers: []registryEntry{
		{ID: "default", DBPath: defaultDB}, {ID: "tenant", DBPath: external},
	}})
	if err != nil {
		t.Fatal(err)
	}
	writeResetFixture(t, filepath.Join(root, "servers_index.json"), registry)
	return root, external, keys
}

func TestResetServerStateIncludesExternalDatabasesAndPreservesKeys(t *testing.T) {
	root, external, keys := resetFixture(t)
	unrelated := filepath.Join(root, "unrelated.txt")
	writeResetFixture(t, unrelated, []byte("keep"))
	checked := false
	err := resetServerState(root, false, func(paths []string) error {
		checked = true
		if len(paths) != 5 {
			t.Fatalf("expected five existing reset targets, got %v", paths)
		}
		if _, err := os.Stat(external); err != nil {
			t.Fatalf("database removed before preflight: %v", err)
		}
		return nil
	})
	if err != nil || !checked {
		t.Fatalf("reset failed: %v", err)
	}
	for _, path := range []string{
		filepath.Join(root, "chat-state.sqlite3"), filepath.Join(root, "chat-state.sqlite3-wal"),
		external, external + "-shm", filepath.Join(root, "servers_index.json"),
	} {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("expected %s to be removed: %v", path, err)
		}
	}
	for _, path := range append(keys, unrelated) {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("expected %s to remain: %v", path, err)
		}
	}
}

func TestResetServerStateCanRegenerateIdentities(t *testing.T) {
	root, _, keys := resetFixture(t)
	if err := resetServerState(root, true, func([]string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	for _, path := range keys {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("expected signing key %s to be removed: %v", path, err)
		}
	}
}

func TestResetServerStateResolvesDataRootSymlink(t *testing.T) {
	root, external, keys := resetFixture(t)
	link := filepath.Join(t.TempDir(), "linked-parent")
	if err := os.Symlink(filepath.Dir(root), link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	alias := filepath.Join(link, filepath.Base(root))
	registry, err := json.Marshal(serverRegistryFile{Servers: []registryEntry{
		{ID: "default", DBPath: filepath.Join(alias, "chat-state.sqlite3")},
		{ID: "tenant", DBPath: external},
	}})
	if err != nil {
		t.Fatal(err)
	}
	writeResetFixture(t, filepath.Join(root, "servers_index.json"), registry)
	err = resetServerState(alias, false, func(paths []string) error {
		for _, path := range paths {
			if strings.HasPrefix(path, link+string(filepath.Separator)) {
				t.Fatalf("reset target was not resolved: %s", path)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("reset through linked data root: %v", err)
	}
	for _, path := range []string{filepath.Join(root, "chat-state.sqlite3"), external, filepath.Join(root, "servers_index.json")} {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("expected %s to be removed: %v", path, err)
		}
	}
	for _, path := range keys {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("expected key %s to remain: %v", path, err)
		}
	}
}

func TestResetServerStateRejectsSymlinkInsideDataRoot(t *testing.T) {
	root, external, _ := resetFixture(t)
	link := filepath.Join(root, "linked-directory")
	if err := os.Symlink(filepath.Dir(external), link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	registry, err := json.Marshal(serverRegistryFile{Servers: []registryEntry{
		{ID: "tenant", DBPath: filepath.Join(link, filepath.Base(external))},
	}})
	if err != nil {
		t.Fatal(err)
	}
	writeResetFixture(t, filepath.Join(root, "servers_index.json"), registry)
	err = resetServerState(root, false, func([]string) error { return nil })
	if err == nil || !strings.Contains(err.Error(), "traverses a symbolic link") {
		t.Fatalf("expected symlinked subdirectory rejection, got %v", err)
	}
	for _, path := range []string{filepath.Join(root, "chat-state.sqlite3"), external, filepath.Join(root, "servers_index.json")} {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("preflight failure removed %s: %v", path, err)
		}
	}
}

func TestResetServerStateChecksOpenFilesThroughDataRootSymlink(t *testing.T) {
	if _, err := exec.LookPath("lsof"); err != nil {
		if _, err := exec.LookPath("fuser"); err != nil {
			t.Skip("lsof and fuser are unavailable")
		}
	}
	root, external, _ := resetFixture(t)
	link := filepath.Join(t.TempDir(), "linked-data")
	if err := os.Symlink(root, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	database := filepath.Join(root, "chat-state.sqlite3")
	open, err := os.Open(database)
	if err != nil {
		t.Fatal(err)
	}
	err = ResetServerState(link, false)
	if closeErr := open.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err == nil || !strings.Contains(err.Error(), "in use") {
		t.Fatalf("expected open database rejection, got %v", err)
	}
	for _, path := range []string{database, external, filepath.Join(root, "servers_index.json")} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("open-file rejection removed %s: %v", path, err)
		}
	}
	if err := ResetServerState(link, false); err != nil {
		t.Fatalf("reset after closing database: %v", err)
	}
}

func TestResetServerStateResolvesMissingDataRoot(t *testing.T) {
	parent := t.TempDir()
	link := filepath.Join(t.TempDir(), "linked-parent")
	if err := os.Symlink(parent, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	targets, err := planServerStateReset(filepath.Join(link, "new", "data"), false)
	if err != nil || len(targets) != 0 {
		t.Fatalf("plan missing linked data root: %v, %v", targets, err)
	}
}

func TestResetServerStateRejectsDanglingDataRootSymlink(t *testing.T) {
	parent := t.TempDir()
	link := filepath.Join(parent, "linked-data")
	if err := os.Symlink(filepath.Join(parent, "missing"), link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	_, err := planServerStateReset(filepath.Join(link, "data"), false)
	if err == nil || !strings.Contains(err.Error(), "dangling symbolic link") {
		t.Fatalf("expected dangling data root rejection, got %v", err)
	}
}

func TestResetServerStateFailsBeforeDeletion(t *testing.T) {
	for _, scenario := range []string{"malformed registry", "invalid path", "in use", "symlink"} {
		t.Run(scenario, func(t *testing.T) {
			root, external, _ := resetFixture(t)
			registryPath := filepath.Join(root, "servers_index.json")
			switch scenario {
			case "malformed registry":
				writeResetFixture(t, registryPath, []byte("{"))
			case "invalid path":
				registry, _ := json.Marshal(serverRegistryFile{Servers: []registryEntry{{ID: "x", DBPath: external + ".txt"}}})
				writeResetFixture(t, registryPath, registry)
			case "symlink":
				link := filepath.Join(root, "link.sqlite3")
				if err := os.Symlink(external, link); err != nil {
					t.Skipf("symlinks unavailable: %v", err)
				}
				registry, _ := json.Marshal(serverRegistryFile{Servers: []registryEntry{{ID: "x", DBPath: link}}})
				writeResetFixture(t, registryPath, registry)
			}
			check := func([]string) error {
				if scenario == "in use" {
					return errors.New("in use")
				}
				return nil
			}
			if err := resetServerState(root, true, check); err == nil {
				t.Fatal("expected reset to fail")
			}
			for _, path := range []string{filepath.Join(root, "chat-state.sqlite3"), external, registryPath} {
				if _, err := os.Stat(path); err != nil {
					t.Errorf("preflight failure removed %s: %v", path, err)
				}
			}
		})
	}
}

func TestResetServerStateRejectsDirectories(t *testing.T) {
	root, external, _ := resetFixture(t)
	if err := os.Remove(external); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(external, 0o700); err != nil {
		t.Fatal(err)
	}
	err := resetServerState(root, false, func([]string) error { return nil })
	if err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("expected directory rejection, got %v", err)
	}
}
