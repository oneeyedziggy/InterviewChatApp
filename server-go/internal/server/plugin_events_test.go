package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func TestModuleEventLogIsOrderedIdempotentAndOpaque(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(),"events.db"))
	if err != nil { t.Fatal(err) }
	defer store.Close()
	event := ModuleEvent{ID:"one",RoomID:"room-a",ModuleID:"game@1",Digest:strings.Repeat("a",64),Kind:"tile:mutate",SenderUserID:"alice",Ciphertext:"opaque"}
	first, err := store.AppendModuleEvent("alice:operation-one",event)
	if err != nil || first.Sequence != 1 { t.Fatalf("first event: %+v %v",first,err) }
	event.ID = "retry-id"
	retry, err := store.AppendModuleEvent("alice:operation-one",event)
	if err != nil || retry.ID != first.ID || retry.Sequence != first.Sequence { t.Fatalf("retry: %+v %v",retry,err) }
	event.ID = "two"
	second, err := store.AppendModuleEvent("alice:operation-two",event)
	if err != nil || second.Sequence != 2 { t.Fatalf("second event: %+v %v",second,err) }
	event.Ciphertext = "tampered"
	if _,err := store.AppendModuleEvent("alice:operation-two",event); err == nil { t.Fatal("operation payload substitution accepted") }
	rows, err := store.ModuleEvents("room-a",0)
	if err != nil || len(rows) != 2 || rows[0].Ciphertext != "opaque" { t.Fatalf("replay: %+v %v",rows,err) }
	other, err := store.ModuleEvents("room-b",0)
	if err != nil || len(other) != 0 { t.Fatal("cross-room replay data") }
	event.ID = "move"
	event.Ephemeral = true
	if _,err := store.AppendModuleEvent("alice:ephemeral",event); err != nil { t.Fatal(err) }
	rows,err = store.ModuleEvents("room-a",0)
	if err != nil || len(rows) != 2 { t.Fatal("ephemeral event persisted") }
}

func TestModuleNotificationsRequireServerSignature(t *testing.T) {
	if !shouldSignServerEvent(EventServerModuleEvent) { t.Fatal("module notification missing from server signing allowlist") }
	key,err:=crypto.GenerateKey("server","","x25519",0)
	if err!=nil {t.Fatal(err)}
	ring,err:=crypto.NewKeyRing(key)
	if err!=nil {t.Fatal(err)}
	server:=&ChatServer{serverKeyRing:ring}
	payload:=map[string]interface{}{"moduleEvent":ModuleEvent{ID:"id",RoomID:"room",Ciphertext:"opaque",Ephemeral:true}}
	encoded,err:=json.Marshal(payload)
	if err!=nil {t.Fatal(err)}
	digest:=sha256.Sum256(encoded)
	signed:=server.withServerSignature(EventServerModuleEvent,payload).(map[string]interface{})
	auth,ok:=signed["serverAuth"].(serverOutboundAuth)
	if !ok||auth.Event!=EventServerModuleEvent||auth.PayloadHash!=hex.EncodeToString(digest[:]) {t.Fatal("module payload lacks bound server signature")}
	proof,err:=crypto.NewPGPSignatureFromArmored(auth.Signature)
	if err!=nil {t.Fatal(err)}
	if err:=ring.VerifyDetached(crypto.NewPlainMessageFromString(buildServerSigningInput(auth)),proof,0);err!=nil {t.Fatal(err)}
}