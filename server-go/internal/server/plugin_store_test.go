package server

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"path/filepath"
	"testing"
)

func testPluginPublication(t *testing.T, id, publisher string) PluginPublication {
	t.Helper()
	var output bytes.Buffer
	writer := gzip.NewWriter(&output)
	if _, err := writer.Write([]byte("export default () => null;")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(output.Bytes())
	manifest, err := json.Marshal(PluginManifest{SpecVersion: 1, ID: id, Kind: "display", DisplayName: "Test", ArtifactDigest: hex.EncodeToString(digest[:]), ArtifactEncoding: "gzip", Permissions: []string{"message:read"}, ExternalChat: "visible"})
	if err != nil {
		t.Fatal(err)
	}
	return PluginPublication{Manifest: string(manifest), Digest: hex.EncodeToString(digest[:]), PublisherUserID: publisher, PublisherPublicKey: "key", Signature: "verified-at-handler", Artifact: output.Bytes()}
}

func TestPluginArtifactLifecycle(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "plugins.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	publication := testPluginPublication(t, "test-display@1", "alice")
	if err := store.SavePlugin(publication); err != nil {
		t.Fatal(err)
	}
	if err := store.SavePlugin(publication); err != nil {
		t.Fatalf("idempotent publish: %v", err)
	}
	other, err := store.ListPlugins("bob", false)
	if err != nil || len(other) != 0 {
		t.Fatalf("pending plugin visible to other users: %+v %v", other, err)
	}
	if _, err := store.PluginArtifact(publication.Digest); err == nil {
		t.Fatal("pending artifact downloadable")
	}
	if err := store.SetPluginStatus(publication.Digest, "approved"); err != nil {
		t.Fatal(err)
	}
	artifact, err := store.PluginArtifact(publication.Digest)
	if err != nil || !bytes.Equal(artifact, publication.Artifact) {
		t.Fatalf("approved download: %v", err)
	}
	if err := store.SetPluginStatus(publication.Digest, "revoked"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PluginArtifact(publication.Digest); err == nil {
		t.Fatal("revoked artifact downloadable")
	}
}

func TestPluginArtifactRejectsForgery(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "plugins.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	publication := testPluginPublication(t, "owned-display@1", "alice")
	if err := store.SavePlugin(publication); err != nil {
		t.Fatal(err)
	}
	publication.PublisherUserID = "bob"
	if err := store.SavePlugin(publication); err == nil {
		t.Fatal("publisher takeover accepted")
	}
	if err := store.SavePlugin(testPluginPublication(t, "text@1", "alice")); err == nil {
		t.Fatal("reserved ID accepted")
	}
	publication = testPluginPublication(t, "different@1", "alice")
	publication.Artifact[0] = 0
	if err := store.SavePlugin(publication); err == nil {
		t.Fatal("corrupt artifact accepted")
	}
	if _, err := validatePluginManifest(`{"specVersion":1,"trusted":true}`); err == nil {
		t.Fatal("self-authorized manifest accepted")
	}
}

func TestRoomDisplayBindingIsImmutable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rooms.db")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	display := RoomDisplay{RoomID: "room", ModuleID: "text@1", Digest: string(bytes.Repeat([]byte("a"), 64)), ParamsCiphertext: "opaque-encrypted-seed", CreatedBy: "alice"}
	if err := store.SaveRoomDisplay(display); err != nil {
		t.Fatal(err)
	}
	display.CreatedBy = "bob"
	if err := store.SaveRoomDisplay(display); err == nil {
		t.Fatal("room display ownership overwritten")
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	loaded, err := store.RoomDisplay("room")
	if err != nil || loaded == nil || loaded.CreatedBy != "alice" || loaded.ParamsCiphertext != "opaque-encrypted-seed" {
		t.Fatalf("binding not persisted: %+v %v", loaded, err)
	}
}

func TestPluginManifestEventDeclarations(t *testing.T) {
	manifest := PluginManifest{SpecVersion:1,ID:"game@1",Kind:"display",DisplayName:"Game",ArtifactDigest:string(bytes.Repeat([]byte("a"),64)),ArtifactEncoding:"gzip",Permissions:[]string{"room:events"},ExternalChat:"hidden"}
	encoded,_ := json.Marshal(manifest)
	if _,err := validatePluginManifest(string(encoded)); err == nil { t.Fatal("undeclared room events accepted") }
	manifest.EventKinds = []PluginEventKind{{Kind:"move",Ephemeral:true}}
	encoded,_ = json.Marshal(manifest)
	if _,err := validatePluginManifest(string(encoded)); err != nil { t.Fatal(err) }
	manifest.EventKinds = append(manifest.EventKinds,manifest.EventKinds[0])
	encoded,_ = json.Marshal(manifest)
	if _,err := validatePluginManifest(string(encoded)); err == nil { t.Fatal("duplicate event kind accepted") }
}
