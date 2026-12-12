package server

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func mlsTestGroupID(t *testing.T) string {
	t.Helper()
	raw := make([]byte, mlsGroupIDBytes)
	if _, err := rand.Read(raw); err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(raw)
}

func mlsTestResult(t *testing.T, socket *fakeServerSocket, action string, success bool, code string) map[string]interface{} {
	t.Helper()
	emitted, exists := socket.lastEmitFor(EventServerActionResult)
	if !exists || len(emitted.args) != 1 {
		t.Fatalf("missing action result for %s", action)
	}
	payload, ok := emitted.args[0].(map[string]interface{})
	if !ok || payload["action"] != action || payload["success"] != success || payload["code"] != code {
		t.Fatalf("%s: got %+v, want success=%v code=%s", action, emitted.args[0], success, code)
	}
	return payload
}

type mlsTestFixture struct {
	cs                *ChatServer
	alice, bob, carol *testUserSigner
	sockets           []*fakeServerSocket
	leases            []int64
	dmRoomID          string
	sharedRoomID      string
}

func mlsTestDeviceID(user *testUserSigner) string {
	return "device-" + user.userID[:8]
}

func mlsTestManifest(user *testUserSigner, sequence int64, previousHash *string, status string) string {
	key := base64.StdEncoding.EncodeToString(make([]byte, 32))
	manifest := map[string]interface{}{
		"manifest": map[string]interface{}{
			"version": 1, "userId": user.userID, "serverAudience": "test-server",
			"sequence": sequence, "previousHash": previousHash,
			"devices": []map[string]interface{}{{
				"deviceId": mlsTestDeviceID(user), "mlsSignatureKey": key, "addedAt": 1, "authority": 0, "status": status,
			}},
		},
		"signature": "test-signature",
	}
	encoded, _ := json.Marshal(manifest)
	return string(encoded)
}

func newMLSTestFixture(t *testing.T) mlsTestFixture {
	t.Helper()
	cs := newIntegrationTestServer(t)
	var err error
	if cs.mls, err = newMLSStore(cs.store.(*SQLiteStore)); err != nil {
		t.Fatal(err)
	}
	alice, bob, carol := newTwoUserSigner(t), newTwoUserSigner(t), newTwoUserSigner(t)
	sockets := twoUserSockets(t, cs, alice, bob, carol)
	cs.mu.Lock()
	_, dmRoomID, _ := cs.ensureCanonicalDMRoomLocked("@dmid:"+alice.userID+"|"+bob.userID, alice.userID)
	cs.messages["shared"] = []Message{}
	sharedRoomID := cs.ensureRoomIDLocked("shared")
	cs.mu.Unlock()
	f := mlsTestFixture{cs: cs, alice: alice, bob: bob, carol: carol, sockets: sockets, dmRoomID: dmRoomID, sharedRoomID: sharedRoomID}
	for index, user := range []*testUserSigner{alice, bob, carol} {
		f.publish(t, index, user, mlsTestManifest(user, 1, nil, "active"))
		mlsTestResult(t, sockets[index], EventMLSPublishManifest, true, "ok")
		f.leases = append(f.leases, f.acquireLease(t, index, user))
	}
	return f
}

func (f mlsTestFixture) publish(t *testing.T, index int, user *testUserSigner, signedManifest string) {
	t.Helper()
	f.sockets[index].invokeEvent(t, EventMLSPublishManifest, twoUserSigned(t, user, EventMLSPublishManifest, map[string]interface{}{
		"signedManifest": signedManifest,
	}))
}

func (f mlsTestFixture) acquireLease(t *testing.T, index int, user *testUserSigner) int64 {
	t.Helper()
	f.sockets[index].invokeEvent(t, EventMLSAcquireLease, twoUserSigned(t, user, EventMLSAcquireLease, map[string]interface{}{
		"deviceId": mlsTestDeviceID(user),
	}))
	result := mlsTestResult(t, f.sockets[index], EventMLSAcquireLease, true, "ok")
	return result["lease"].(int64)
}

func (f mlsTestFixture) createGroup(t *testing.T, index int, user *testUserSigner, roomID, groupID string) {
	t.Helper()
	f.sockets[index].invokeEvent(t, EventMLSCreateGroup, twoUserSigned(t, user, EventMLSCreateGroup, map[string]interface{}{
		"roomId": roomID, "groupId": groupID, "deviceId": mlsTestDeviceID(user), "lease": float64(f.leases[index]),
	}))
}

func (f mlsTestFixture) appendWithLease(t *testing.T, index int, user *testUserSigner, event, groupID string, epoch int, payload []byte, lease int64) {
	t.Helper()
	f.sockets[index].invokeEvent(t, event, twoUserSigned(t, user, event, map[string]interface{}{
		"groupId": groupID, "epoch": float64(epoch), "payload": base64.StdEncoding.EncodeToString(payload),
		"deviceId": mlsTestDeviceID(user), "lease": float64(lease),
	}))
}

func (f mlsTestFixture) append(t *testing.T, index int, user *testUserSigner, event, groupID string, epoch int, payload []byte) {
	t.Helper()
	f.appendWithLease(t, index, user, event, groupID, epoch, payload, f.leases[index])
}

func mlsTestLog(t *testing.T, cs *ChatServer, groupID string) []mlsLogEntry {
	t.Helper()
	rows, err := cs.mls.store.db.Query(`SELECT server_seq, epoch, kind, sender_user_id, sender_device_id, payload FROM mls_log WHERE group_id = ? ORDER BY server_seq`, groupID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	entries := []mlsLogEntry{}
	for rows.Next() {
		var entry mlsLogEntry
		if err := rows.Scan(&entry.ServerSeq, &entry.Epoch, &entry.Kind, &entry.SenderID, &entry.DeviceID, &entry.Payload); err != nil {
			t.Fatal(err)
		}
		entries = append(entries, entry)
	}
	return entries
}

func TestMLSMessageRetryUsesDurableCiphertextReference(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	payload := []byte("encrypted application message")

	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, payload)
	first := mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, payload)
	replay := mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	if first["serverSeq"] != replay["serverSeq"] || len(mlsTestLog(t, f.cs, groupID)) != 1 {
		t.Fatal("duplicate ciphertext was appended twice")
	}

	f.append(t, 0, f.alice, EventMLSCommit, groupID, 0, []byte("commit"))
	mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")
	f.sockets[0].invokeEvent(t, EventMLSAck, twoUserSigned(t, f.alice, EventMLSAck, map[string]interface{}{
		"groupId": groupID, "deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]), "seq": float64(2),
	}))
	mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok")
	if len(mlsTestLog(t, f.cs, groupID)) != 0 {
		t.Fatal("acknowledged log entries were not collected")
	}
	var err error
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	oldLease := f.leases[0]
	f.leases[0] = f.acquireLease(t, 0, f.alice)
	f.appendWithLease(t, 0, f.alice, EventMLSSend, groupID, 0, payload, oldLease)
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "lease_superseded")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, payload)
	replay = mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	if first["serverSeq"] != replay["serverSeq"] || len(mlsTestLog(t, f.cs, groupID)) != 0 {
		t.Fatal("retry after log collection or restart appended the message again")
	}
	f.append(t, 0, f.alice, EventMLSSend, groupID, 1, payload)
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "invalid_request")
}

func TestMLSMessageReferencesAreScopedToSenderAndPayload(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	payload := []byte("same ciphertext")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, payload)
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	f.append(t, 1, f.bob, EventMLSSend, groupID, 0, payload)
	mlsTestResult(t, f.sockets[1], EventMLSSend, true, "ok")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("different ciphertext"))
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")

	secondDevice := mlsDeviceLease{UserID: f.alice.userID, DeviceID: "second-device", Lease: 1}
	if _, err := f.cs.mls.store.db.Exec(`INSERT INTO mls_devices (user_id, device_id, active, lease) VALUES (?, ?, 1, 1)`,
		secondDevice.UserID, secondDevice.DeviceID); err != nil {
		t.Fatal(err)
	}
	entry, err := f.cs.mls.appendEntry(groupID, 0, mlsKindApp, secondDevice, payload, nil, nil, 1)
	if err != nil || entry.Replayed || entry.ServerSeq != 4 {
		t.Fatalf("different device did not get a new entry: %+v, %v", entry, err)
	}
	replayed, err := f.cs.mls.appendEntry(groupID, 0, mlsKindApp, secondDevice, payload, nil, nil, 2)
	if err != nil || !replayed.Replayed || replayed.ServerSeq != 4 {
		t.Fatalf("same device retry was not recognized: %+v, %v", replayed, err)
	}
	if len(mlsTestLog(t, f.cs, groupID)) != 4 {
		t.Fatal("sender and ciphertext references were not independent")
	}
	otherGroup := mlsTestGroupID(t)
	creator := mlsDeviceLease{UserID: f.alice.userID, DeviceID: mlsTestDeviceID(f.alice), Lease: f.leases[0]}
	if _, err := f.cs.mls.createGroup(otherGroup, "another-room", creator, 1); err != nil {
		t.Fatal(err)
	}
	entry, err = f.cs.mls.appendEntry(otherGroup, 0, mlsKindApp, creator, payload, nil, nil, 1)
	if err != nil || entry.Replayed || entry.ServerSeq != 1 {
		t.Fatalf("different group did not get a new entry: %+v, %v", entry, err)
	}
}

func TestMLSMessageReferenceBackfillsRetainedMessages(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	db := f.cs.mls.store.db
	payload := []byte("retained pre-upgrade ciphertext")
	for seq := 1; seq <= 260; seq++ {
		message := payload
		if seq > 2 {
			message = []byte(fmt.Sprintf("retained ciphertext %d", seq))
		}
		if _, err := db.Exec(`INSERT INTO mls_log
			(group_id, server_seq, epoch, kind, sender_user_id, sender_device_id, payload, received_at)
			VALUES (?, ?, 0, 'app', ?, ?, ?, 1)`, groupID, seq, f.alice.userID, mlsTestDeviceID(f.alice), message); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`UPDATE mls_groups SET last_seq = 260 WHERE group_id = ?`, groupID); err != nil {
		t.Fatal(err)
	}
	var err error
	for i := 0; i < 2; i++ {
		f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
		if err != nil {
			t.Fatal(err)
		}
	}
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, payload)
	result := mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	if result["serverSeq"] != int64(1) {
		t.Fatal("duplicate legacy ciphertext did not resolve to the first sequence")
	}
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("retained ciphertext 260"))
	result = mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	if result["serverSeq"] != int64(260) || len(mlsTestLog(t, f.cs, groupID)) != 260 {
		t.Fatal("retained message was not backfilled for replay")
	}
}

func TestMLSCommitCanRequireCurrentLogSequence(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("earlier message"))
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")

	payload := func(expected float64) map[string]interface{} {
		return map[string]interface{}{
			"groupId": groupID, "epoch": float64(0), "payload": base64.StdEncoding.EncodeToString([]byte("commit")),
			"deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]), "expectedLastSeq": expected,
		}
	}
	tampered := twoUserSigned(t, f.alice, EventMLSCommit, payload(0))
	tampered["expectedLastSeq"] = float64(1)
	f.sockets[0].invokeEvent(t, EventMLSCommit, tampered)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "unauthorized")
	f.sockets[0].invokeEvent(t, EventMLSCommit, twoUserSigned(t, f.alice, EventMLSCommit, payload(0)))
	result := mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "stale_sequence")
	if result["currentSeq"] != int64(1) || len(mlsTestLog(t, f.cs, groupID)) != 1 {
		t.Fatal("sequence conflict changed the group log")
	}
	group, err := f.cs.mls.group(groupID)
	if err != nil || group.CurrentEpoch != 0 {
		t.Fatalf("sequence conflict advanced the epoch: %+v, %v", group, err)
	}
	f.sockets[0].invokeEvent(t, EventMLSCommit, twoUserSigned(t, f.alice, EventMLSCommit, payload(1)))
	result = mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")
	if result["serverSeq"] != int64(2) || len(mlsTestLog(t, f.cs, groupID)) != 2 {
		t.Fatal("commit did not append after the expected sequence")
	}
}

func TestMLSConditionalCommitRetrySurvivesPruningAndRestart(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	creator := mlsDeviceLease{UserID: f.alice.userID, DeviceID: mlsTestDeviceID(f.alice), Lease: f.leases[0]}
	welcome := &mlsWelcome{
		Payload:    []byte("welcome"),
		Recipients: []mlsDeviceRef{{UserID: f.bob.userID, DeviceID: mlsTestDeviceID(f.bob)}},
	}
	expected := int64(0)
	commit := []byte("commit ciphertext")
	first, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, welcome, &expected, 1)
	if err != nil || first.Replayed || first.ServerSeq != 1 {
		t.Fatalf("initial commit: %+v, %v", first, err)
	}
	replayed, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, welcome, &expected, 2)
	if err != nil || !replayed.Replayed || replayed.ServerSeq != first.ServerSeq {
		t.Fatalf("commit replay: %+v, %v", replayed, err)
	}
	modified := &mlsWelcome{Payload: []byte("different welcome"), Recipients: welcome.Recipients}
	if _, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, modified, &expected, 2); !errors.Is(err, errMLSCommitConflict) {
		t.Fatalf("changed Welcome returned %v", err)
	}
	modifiedRecipients := &mlsWelcome{
		Payload:    welcome.Payload,
		Recipients: []mlsDeviceRef{{UserID: f.alice.userID, DeviceID: mlsTestDeviceID(f.alice)}},
	}
	if _, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, modifiedRecipients, &expected, 2); !errors.Is(err, errMLSCommitConflict) {
		t.Fatalf("changed Welcome recipients returned %v", err)
	}
	if _, err := f.cs.mls.appendEntry(groupID, 1, mlsKindCommit, creator, commit, welcome, &expected, 2); !errors.Is(err, errMLSCommitConflict) {
		t.Fatalf("changed commit epoch returned %v", err)
	}
	changedSeq := int64(1)
	if _, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, welcome, &changedSeq, 2); !errors.Is(err, errMLSCommitConflict) {
		t.Fatalf("changed sequence precondition returned %v", err)
	}
	for index, user := range []*testUserSigner{f.alice, f.bob} {
		f.sockets[index].invokeEvent(t, EventMLSAck, twoUserSigned(t, user, EventMLSAck, map[string]interface{}{
			"groupId": groupID, "deviceId": mlsTestDeviceID(user), "lease": float64(f.leases[index]), "seq": float64(1),
		}))
		mlsTestResult(t, f.sockets[index], EventMLSAck, true, "ok")
	}
	if len(mlsTestLog(t, f.cs, groupID)) != 0 {
		t.Fatal("commit was not pruned after acknowledgement")
	}
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	old := creator.Lease
	creator.Lease = f.acquireLease(t, 0, f.alice)
	stale := creator
	stale.Lease = old
	if _, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, stale, commit, welcome, &expected, 3); !errors.Is(err, errMLSLeaseSuperseded) {
		t.Fatalf("stale lease returned %v", err)
	}
	replayed, err = f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, creator, commit, welcome, &expected, 3)
	if err != nil || !replayed.Replayed || replayed.ServerSeq != 1 || len(mlsTestLog(t, f.cs, groupID)) != 0 {
		t.Fatalf("commit was not replayed after pruning: %+v, %v", replayed, err)
	}
	var welcomeCount int
	if err := f.cs.mls.store.db.QueryRow(`SELECT COUNT(*) FROM mls_welcomes WHERE group_id = ?`, groupID).Scan(&welcomeCount); err != nil || welcomeCount != 0 {
		t.Fatalf("replayed commit recreated its Welcome: count=%d, err=%v", welcomeCount, err)
	}
}

func TestMLSSignedUnknownCommitOutcomeRecoversWithNewOperationAndLease(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	f.cs.serverID = "test-server"
	var err error
	f.cs.auth, err = newAuthStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	session, err := f.cs.issueAuthSession(f.alice.userID)
	if err != nil {
		t.Fatal(err)
	}
	f.cs.mu.Lock()
	delete(f.cs.userSocketsByID, f.bob.userID)
	f.cs.mu.Unlock()
	wire := newFakeServerSocket("authenticated-mls")
	socket := &authenticatedSocket{ServerSocket: wire, server: f.cs}
	socket.OnEvent(EventMLSCommit, func(data interface{}) { f.cs.handleMLSCommit(socket, data, nil) })
	payload := map[string]interface{}{
		"groupId": groupID, "epoch": 0, "expectedLastSeq": 0,
		"payload": base64.StdEncoding.EncodeToString([]byte("opaque commit")),
		"welcome": base64.StdEncoding.EncodeToString([]byte("opaque welcome")),
		"welcomeRecipients": []map[string]string{{
			"userId": f.bob.userID, "deviceId": mlsTestDeviceID(f.bob),
		}},
		"deviceId": mlsTestDeviceID(f.alice), "lease": f.leases[0],
	}
	checkSigned := func(event string, result map[string]interface{}) {
		t.Helper()
		proof, ok := result["serverAuth"].(serverOutboundAuth)
		if !ok || proof.Event != event {
			t.Fatalf("%s is not signed", event)
		}
		unsigned := make(map[string]interface{}, len(result)-1)
		for key, value := range result {
			if key != "serverAuth" {
				unsigned[key] = value
			}
		}
		encoded, err := json.Marshal(unsigned)
		if err != nil {
			t.Fatal(err)
		}
		digest := sha256.Sum256(encoded)
		if proof.PayloadHash != hex.EncodeToString(digest[:]) {
			t.Fatalf("%s signature does not cover its payload", event)
		}
		if err := verifyAuthSignature(f.cs.serverPublicKey, buildServerSigningInput(proof), proof.Signature, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	send := func(operationID string, sequence uint64) map[string]interface{} {
		t.Helper()
		encodedPayload, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		now := time.Now()
		request := signedAuthRequest{
			Version: "auth-request:v2", Tenant: f.cs.serverID, UserID: f.alice.userID,
			Session: session, Purpose: "ws:" + EventMLSCommit, CreatedAt: now.UnixMilli(),
			ExpiresAt: now.Add(time.Minute).UnixMilli(), Sequence: sequence, OperationID: operationID,
			Payload: string(encodedPayload),
		}
		signature, err := f.alice.privateRing.SignDetached(crypto.NewPlainMessageFromString(request.signingInput()))
		if err != nil {
			t.Fatal(err)
		}
		request.Signature, err = signature.GetArmored()
		if err != nil {
			t.Fatal(err)
		}
		envelope, err := json.Marshal(map[string]interface{}{"auth": request})
		if err != nil {
			t.Fatal(err)
		}
		var data map[string]interface{}
		if err := json.Unmarshal(envelope, &data); err != nil {
			t.Fatal(err)
		}
		wire.invokeEvent(t, EventMLSCommit, data)
		emitted, ok := wire.lastEmitFor(authOperationResultEvent)
		if !ok {
			t.Fatal("missing signed operation outcome")
		}
		outcome := emitted.args[0].(map[string]interface{})
		checkSigned(authOperationResultEvent, outcome)
		return outcome
	}
	firstOperation := "mls-unknown-operation-1"
	if outcome := send(firstOperation, 1); outcome["success"] != true {
		t.Fatalf("initial commit failed: %+v", outcome)
	}
	original := mlsTestResult(t, wire, EventMLSCommit, true, "ok")
	checkSigned(EventServerActionResult, original)
	scope := authScope(f.cs.serverID, f.alice.userID, "operations")
	if _, err := f.cs.mls.store.db.Exec(`UPDATE auth_operations SET status = 'pending', result = NULL
		WHERE scope = ? AND operation_id = ?`, scope, firstOperation); err != nil {
		t.Fatal(err)
	}
	if outcome := send(firstOperation, 2); outcome["success"] != false || outcome["code"] != "outcome_unknown" {
		t.Fatalf("interrupted operation did not report an unknown outcome: %+v", outcome)
	}
	f.cs.auth, err = newAuthStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	lease, _, err := f.cs.mls.acquireLease(f.alice.userID, mlsTestDeviceID(f.alice))
	if err != nil {
		t.Fatal(err)
	}
	payload["lease"] = lease
	if outcome := send("mls-recovery-operation-2", 3); outcome["success"] != true {
		t.Fatalf("commit recovery failed: %+v", outcome)
	}
	replayed := mlsTestResult(t, wire, EventMLSCommit, true, "ok")
	checkSigned(EventServerActionResult, replayed)
	if replayed["operationId"] != "mls-recovery-operation-2" {
		t.Fatalf("replayed commit has the wrong operation ID: %+v", replayed)
	}
	if original["serverSeq"] != replayed["serverSeq"] || len(mlsTestLog(t, f.cs, groupID)) != 1 {
		t.Fatal("recovered commit changed the delivery log")
	}
	welcomes, err := f.cs.mls.pendingWelcomes(f.bob.userID, mlsTestDeviceID(f.bob))
	if err != nil || len(welcomes) != 1 {
		t.Fatalf("recovered commit duplicated or lost the Welcome: %+v, %v", welcomes, err)
	}
}

func TestMLSGroupRegistrationEnforcesDMParticipantsAndPendingPolicy(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)

	f.createGroup(t, 2, f.carol, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[2], EventMLSCreateGroup, false, "invalid_room")

	f.createGroup(t, 0, f.alice, f.sharedRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, false, "policy_pending")

	f.createGroup(t, 0, f.alice, f.dmRoomID, "too-short")
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, false, "invalid_request")

	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	created := mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	if created["groupId"] != groupID || created["currentEpoch"] != int64(0) {
		t.Fatalf("unexpected create result: %+v", created)
	}

	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	f.createGroup(t, 1, f.bob, f.dmRoomID, mlsTestGroupID(t))
	existing := mlsTestResult(t, f.sockets[1], EventMLSCreateGroup, false, "group_exists")
	if existing["groupId"] != groupID {
		t.Fatalf("losing creator was not told the registered group: %+v", existing)
	}
}

func TestMLSLogEpochGateOrderingAndVisibility(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	f.append(t, 1, f.bob, EventMLSCommit, groupID, 0, []byte("bob-commit"))
	committed := mlsTestResult(t, f.sockets[1], EventMLSCommit, true, "ok")
	if committed["serverSeq"] != int64(1) || committed["epoch"] != int64(0) {
		t.Fatalf("unexpected commit result: %+v", committed)
	}

	f.append(t, 0, f.alice, EventMLSCommit, groupID, 0, []byte("alice-competing-commit"))
	stale := mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "stale_epoch")
	if stale["currentEpoch"] != int64(1) {
		t.Fatalf("stale commit did not report the current epoch: %+v", stale)
	}

	f.append(t, 1, f.bob, EventMLSSend, groupID, 0, []byte("old-epoch-message"))
	mlsTestResult(t, f.sockets[1], EventMLSSend, false, "stale_epoch")

	f.append(t, 0, f.alice, EventMLSSend, groupID, 1, []byte("alice-message"))
	sent := mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	if sent["serverSeq"] != int64(2) || sent["epoch"] != int64(1) {
		t.Fatalf("unexpected send result: %+v", sent)
	}

	f.append(t, 2, f.carol, EventMLSSend, groupID, 1, []byte("outsider"))
	mlsTestResult(t, f.sockets[2], EventMLSSend, false, "invalid_room")

	f.append(t, 0, f.alice, EventMLSSend, mlsTestGroupID(t), 1, []byte("nowhere"))
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "unknown_group")

	f.append(t, 0, f.alice, EventMLSSend, groupID, 1, make([]byte, maxMLSAppMessageBytes+1))
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "message_too_large")

	entries := mlsTestLog(t, f.cs, groupID)
	if len(entries) != 2 {
		t.Fatalf("got %d log entries, want 2", len(entries))
	}
	if entries[0].Kind != mlsKindCommit || entries[0].SenderID != f.bob.userID || string(entries[0].Payload) != "bob-commit" {
		t.Fatalf("unexpected first entry: %+v", entries[0])
	}
	if entries[1].Kind != mlsKindApp || entries[1].Epoch != 1 || entries[1].SenderID != f.alice.userID || string(entries[1].Payload) != "alice-message" {
		t.Fatalf("unexpected second entry: %+v", entries[1])
	}
}

func TestMLSSendRejectsPayloadChangedAfterSigning(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	for _, field := range []string{"payload", "epoch", "groupId"} {
		signed := twoUserSigned(t, f.alice, EventMLSSend, map[string]interface{}{
			"groupId": groupID, "epoch": float64(0), "payload": base64.StdEncoding.EncodeToString([]byte("original")),
			"deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]),
		})
		switch field {
		case "payload":
			signed[field] = base64.StdEncoding.EncodeToString([]byte("tampered"))
		case "epoch":
			signed[field] = float64(1)
		default:
			signed[field] = mlsTestGroupID(t)
		}
		f.sockets[0].invokeEvent(t, EventMLSSend, signed)
		mlsTestResult(t, f.sockets[0], EventMLSSend, false, "unauthorized")
	}
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 0 {
		t.Fatalf("tampered sends were logged: %d", len(entries))
	}
}

func TestMLSConcurrentCommitsAtOneEpochHaveOneWinner(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	alice := mlsDeviceLease{UserID: f.alice.userID, DeviceID: mlsTestDeviceID(f.alice), Lease: f.leases[0]}
	if _, err := f.cs.mls.createGroup(groupID, f.dmRoomID, alice, 1); err != nil {
		t.Fatal(err)
	}
	const attempts = 16
	var wg sync.WaitGroup
	results := make(chan error, attempts)
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := f.cs.mls.appendEntry(groupID, 0, mlsKindCommit, alice, []byte{byte(i)}, nil, nil, 1)
			results <- err
		}(i)
	}
	wg.Wait()
	close(results)
	winners := 0
	for err := range results {
		if err == nil {
			winners++
		} else if _, stale := err.(mlsStaleEpochError); !stale {
			t.Fatalf("unexpected commit error: %v", err)
		}
	}
	group, err := f.cs.mls.group(groupID)
	if err != nil {
		t.Fatal(err)
	}
	if winners != 1 || group.CurrentEpoch != 1 || len(mlsTestLog(t, f.cs, groupID)) != 1 {
		t.Fatalf("winners=%d epoch=%d; want exactly one accepted commit", winners, group.CurrentEpoch)
	}
}

func TestMLSDeliveryTargetsOnlyOtherDMParticipantSockets(t *testing.T) {
	f := newMLSTestFixture(t)
	f.cs.mu.Lock()
	f.cs.userSocketsByID[f.alice.userID] = "alice-socket"
	f.cs.userSocketsByID[f.bob.userID] = "bob-socket"
	f.cs.userSocketsByID[f.carol.userID] = "carol-socket"
	room := f.cs.roomsByID[f.dmRoomID]
	socketIDs, targeted := f.cs.mlsDeliverySocketIDsLocked(room, "alice-socket")
	f.cs.mu.Unlock()
	if !targeted || len(socketIDs) != 1 || socketIDs[0] != "bob-socket" {
		t.Fatalf("got targeted=%v sockets=%v, want only Bob's socket", targeted, socketIDs)
	}
}

func TestMLSManifestPublishRequiresOwnerAndConsecutiveSequence(t *testing.T) {
	f := newMLSTestFixture(t)
	first := mlsTestManifest(f.alice, 1, nil, "active")

	f.publish(t, 0, f.alice, first)
	stale := mlsTestResult(t, f.sockets[0], EventMLSPublishManifest, false, "stale_manifest")
	if stale["currentSequence"] != int64(1) {
		t.Fatalf("unexpected stale result: %+v", stale)
	}

	hash := strings.Repeat("a", 64)
	for name, manifest := range map[string]string{
		"another user":  mlsTestManifest(f.bob, 2, &hash, "active"),
		"missing hash":  mlsTestManifest(f.alice, 2, nil, "active"),
		"unknown field": strings.Replace(mlsTestManifest(f.alice, 2, &hash, "active"), `"signature"`, `"extra":1,"signature"`, 1),
		"bad status":    mlsTestManifest(f.alice, 2, &hash, "paused"),
	} {
		f.publish(t, 0, f.alice, manifest)
		if result := mlsTestResult(t, f.sockets[0], EventMLSPublishManifest, false, "invalid_request"); result == nil {
			t.Fatalf("%s was accepted", name)
		}
	}

	second := mlsTestManifest(f.alice, 2, &hash, "active")
	f.publish(t, 0, f.alice, second)
	mlsTestResult(t, f.sockets[0], EventMLSPublishManifest, true, "ok")

	f.sockets[2].invokeEvent(t, EventMLSGetManifests, twoUserSigned(t, f.carol, EventMLSGetManifests, map[string]interface{}{
		"userIds": []interface{}{f.alice.userID}, "afterSequence": map[string]interface{}{f.alice.userID: float64(1)},
	}))
	fetched := mlsTestResult(t, f.sockets[2], EventMLSGetManifests, true, "ok")["manifests"].(map[string][]string)
	if len(fetched[f.alice.userID]) != 1 || fetched[f.alice.userID][0] != second {
		t.Fatalf("manifest fetch did not return the exact signed text after sequence 1: %+v", fetched)
	}
}

func TestMLSLeaseFencesOlderSessionsAndRevokedDevices(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	oldLease := f.leases[0]
	newLease := f.acquireLease(t, 0, f.alice)
	if newLease != oldLease+1 {
		t.Fatalf("lease did not advance: old=%d new=%d", oldLease, newLease)
	}
	f.appendWithLease(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("from old tab"), oldLease)
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "lease_superseded")
	f.appendWithLease(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("from new tab"), newLease)
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")

	hash := strings.Repeat("b", 64)
	f.publish(t, 0, f.alice, mlsTestManifest(f.alice, 2, &hash, "revoked"))
	mlsTestResult(t, f.sockets[0], EventMLSPublishManifest, true, "ok")
	f.appendWithLease(t, 0, f.alice, EventMLSSend, groupID, 0, []byte("from revoked device"), newLease)
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "unknown_device")
	f.sockets[0].invokeEvent(t, EventMLSAcquireLease, twoUserSigned(t, f.alice, EventMLSAcquireLease, map[string]interface{}{
		"deviceId": mlsTestDeviceID(f.alice),
	}))
	mlsTestResult(t, f.sockets[0], EventMLSAcquireLease, false, "unknown_device")
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 1 || entries[0].DeviceID != mlsTestDeviceID(f.alice) {
		t.Fatalf("unexpected log after fencing: %+v", entries)
	}
}

func TestMLSKeyPackagesAreSingleUseAndClaimsAreScopedToSharedRooms(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	upload := func(lease int64, packages ...string) {
		raw := make([]interface{}, len(packages))
		for i, keyPackage := range packages {
			raw[i] = base64.StdEncoding.EncodeToString([]byte(keyPackage))
		}
		f.sockets[1].invokeEvent(t, EventMLSUploadKeyPackages, twoUserSigned(t, f.bob, EventMLSUploadKeyPackages, map[string]interface{}{
			"deviceId": mlsTestDeviceID(f.bob), "lease": float64(lease), "keyPackages": raw,
		}))
	}
	upload(f.leases[1]+1, "kp-stale")
	mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, false, "lease_superseded")
	upload(f.leases[1], "kp-1", "kp-2", "kp-1")
	if result := mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok"); result["available"] != 2 {
		t.Fatalf("duplicate KeyPackage was stored twice: %+v", result)
	}

	claim := func(index int, user *testUserSigner) {
		f.sockets[index].invokeEvent(t, EventMLSClaimKeyPackages, twoUserSigned(t, user, EventMLSClaimKeyPackages, map[string]interface{}{
			"groupId": groupID, "targetUserId": f.bob.userID,
		}))
	}
	claim(2, f.carol)
	mlsTestResult(t, f.sockets[2], EventMLSClaimKeyPackages, false, "invalid_room")

	seen := map[string]bool{}
	for i := 0; i < 2; i++ {
		claim(0, f.alice)
		packages := mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, true, "ok")["keyPackages"].([]map[string]interface{})
		if len(packages) != 1 || packages[0]["deviceId"] != mlsTestDeviceID(f.bob) {
			t.Fatalf("unexpected claim: %+v", packages)
		}
		seen[packages[0]["keyPackage"].(string)] = true
	}
	if len(seen) != 2 {
		t.Fatal("a KeyPackage was handed out twice")
	}
	// A browser may retry the same persisted upload after losing its response,
	// even after both packages were claimed and the server restarted.
	var err error
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	upload(f.leases[1], "kp-1", "kp-2")
	if result := mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok"); result["available"] != 0 {
		t.Fatalf("previously claimed KeyPackages became available again: %+v", result)
	}
	claim(0, f.alice)
	exhausted := mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, true, "ok")
	if packages := exhausted["keyPackages"].([]map[string]interface{}); len(packages) != 0 {
		t.Fatalf("claimed KeyPackages were issued again: %+v", packages)
	}
	if missing := exhausted["missingDevices"].([]string); len(missing) != 1 || missing[0] != mlsTestDeviceID(f.bob) {
		t.Fatalf("exhausted device was not reported: %+v", exhausted)
	}
}

func TestMLSKeyPackageRefMigrationAndLimitRollback(t *testing.T) {
	f := newMLSTestFixture(t)
	owner := mlsDeviceLease{
		UserID: f.bob.userID, DeviceID: mlsTestDeviceID(f.bob), Lease: f.leases[1],
	}

	// Simulate a package stored before the reference history was introduced.
	oldPackage := []byte("previously-uploaded")
	digest := sha256.Sum256(oldPackage)
	ref := owner.UserID + "\x00" + owner.DeviceID + "\x00" + hex.EncodeToString(digest[:])
	if _, err := f.cs.mls.store.db.Exec(`INSERT INTO mls_keypackages(kp_ref, user_id, device_id, payload, uploaded_at) VALUES (?, ?, ?, ?, ?)`,
		ref, owner.UserID, owner.DeviceID, oldPackage, 1); err != nil {
		t.Fatal(err)
	}
	var err error
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	claimed, missing, err := f.cs.mls.claimKeyPackages(owner.UserID, 2, nil)
	if err != nil || len(claimed) != 0 || len(missing) != 1 {
		t.Fatalf("legacy package was presented as compatible: claimed=%v missing=%v err=%v", claimed, missing, err)
	}
	claimed, missing, err = f.cs.mls.claimKeyPackages(owner.UserID, 1, nil)
	if err != nil || len(claimed) != 1 || len(missing) != 0 {
		t.Fatalf("claiming migrated package: claimed=%v missing=%v err=%v", claimed, missing, err)
	}
	if available, err := f.cs.mls.uploadKeyPackages(owner, [][]byte{oldPackage}, 1, 2); err != nil || available != 0 {
		t.Fatalf("migrated claimed package reappeared: available=%d err=%v", available, err)
	}

	batch := make([][]byte, maxMLSKeyPackagesPerDevice+1)
	for i := range batch {
		batch[i] = []byte(fmt.Sprintf("new-package-%d", i))
	}
	if _, err := f.cs.mls.uploadKeyPackages(owner, batch, 1, 3); !errors.Is(err, errMLSKeyPackageLimit) {
		t.Fatalf("over-limit upload returned %v", err)
	}
	if available, err := f.cs.mls.uploadKeyPackages(owner, batch[:1], 1, 4); err != nil || available != 1 {
		t.Fatalf("failed upload did not roll back reference history: available=%d err=%v", available, err)
	}
}

func TestMLSTargetedKeyPackageClaimsAreAtomic(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	first := mlsDeviceLease{UserID: f.bob.userID, DeviceID: mlsTestDeviceID(f.bob), Lease: f.leases[1]}
	second := mlsDeviceLease{UserID: f.bob.userID, DeviceID: "second-device", Lease: 1}
	if _, err := f.cs.mls.store.db.Exec(`INSERT INTO mls_devices (user_id, device_id, active, lease) VALUES (?, ?, 1, 1)`,
		second.UserID, second.DeviceID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.cs.mls.uploadKeyPackages(first, [][]byte{[]byte("first-package")}, 2, 1); err != nil {
		t.Fatal(err)
	}
	claim := func(devices []interface{}) map[string]interface{} {
		f.sockets[0].invokeEvent(t, EventMLSClaimKeyPackages, twoUserSigned(t, f.alice, EventMLSClaimKeyPackages, map[string]interface{}{
			"groupId": groupID, "targetUserId": f.bob.userID, "minimumCapabilityVersion": float64(2), "deviceIds": devices,
		}))
		return mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, true, "ok")
	}
	result := claim([]interface{}{first.DeviceID, second.DeviceID})
	if len(result["keyPackages"].([]map[string]interface{})) != 0 ||
		len(result["missingDevices"].([]string)) != 1 || result["missingDevices"].([]string)[0] != second.DeviceID {
		t.Fatalf("partial targeted claim returned %+v", result)
	}
	if available, err := f.cs.mls.keyPackageInventory(first); err != nil || available != 1 {
		t.Fatalf("partial targeted claim consumed an available package: %d, %v", available, err)
	}
	result = claim([]interface{}{first.DeviceID, "inactive-or-unknown"})
	if len(result["keyPackages"].([]map[string]interface{})) != 0 ||
		len(result["missingDevices"].([]string)) != 1 || result["missingDevices"].([]string)[0] != "inactive-or-unknown" {
		t.Fatalf("inactive targeted claim returned %+v", result)
	}
	if available, err := f.cs.mls.keyPackageInventory(first); err != nil || available != 1 {
		t.Fatalf("inactive targeted claim consumed an available package: %d, %v", available, err)
	}
	if _, err := f.cs.mls.uploadKeyPackages(second, [][]byte{[]byte("second-package")}, 2, 1); err != nil {
		t.Fatal(err)
	}
	result = claim([]interface{}{second.DeviceID})
	packages := result["keyPackages"].([]map[string]interface{})
	if len(packages) != 1 || packages[0]["deviceId"] != second.DeviceID || len(result["missingDevices"].([]string)) != 0 {
		t.Fatalf("targeted claim returned %+v", result)
	}
	if available, err := f.cs.mls.keyPackageInventory(first); err != nil || available != 1 {
		t.Fatalf("unselected device package was consumed: %d, %v", available, err)
	}
	tampered := twoUserSigned(t, f.alice, EventMLSClaimKeyPackages, map[string]interface{}{
		"groupId": groupID, "targetUserId": f.bob.userID, "deviceIds": []interface{}{first.DeviceID},
	})
	tampered["deviceIds"] = []interface{}{second.DeviceID}
	f.sockets[0].invokeEvent(t, EventMLSClaimKeyPackages, tampered)
	mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, false, "unauthorized")
	f.sockets[0].invokeEvent(t, EventMLSClaimKeyPackages, twoUserSigned(t, f.alice, EventMLSClaimKeyPackages, map[string]interface{}{
		"groupId": groupID, "targetUserId": f.bob.userID, "deviceIds": []interface{}{first.DeviceID, first.DeviceID},
	}))
	mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, false, "invalid_request")
	if _, err := f.cs.mls.uploadKeyPackages(second, [][]byte{[]byte("another-second-package")}, 2, 2); err != nil {
		t.Fatal(err)
	}
	result = claim([]interface{}{first.DeviceID, second.DeviceID})
	if len(result["keyPackages"].([]map[string]interface{})) != 2 || len(result["missingDevices"].([]string)) != 0 {
		t.Fatalf("complete targeted claim returned %+v", result)
	}
	if available, err := f.cs.mls.keyPackageInventory(first); err != nil || available != 0 {
		t.Fatalf("complete targeted claim did not consume first package: %d, %v", available, err)
	}
}

func TestMLSKeyPackageCapabilitySelection(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	upload := func(version float64, value string) {
		f.sockets[1].invokeEvent(t, EventMLSUploadKeyPackages, twoUserSigned(t, f.bob, EventMLSUploadKeyPackages, map[string]interface{}{
			"deviceId": mlsTestDeviceID(f.bob), "lease": float64(f.leases[1]),
			"capabilityVersion": version, "keyPackages": []interface{}{base64.StdEncoding.EncodeToString([]byte(value))},
		}))
	}
	claim := func(version float64) map[string]interface{} {
		f.sockets[0].invokeEvent(t, EventMLSClaimKeyPackages, twoUserSigned(t, f.alice, EventMLSClaimKeyPackages, map[string]interface{}{
			"groupId": groupID, "targetUserId": f.bob.userID, "minimumCapabilityVersion": version,
		}))
		return mlsTestResult(t, f.sockets[0], EventMLSClaimKeyPackages, true, "ok")
	}
	upload(1, "old")
	mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok")
	tampered := twoUserSigned(t, f.bob, EventMLSUploadKeyPackages, map[string]interface{}{
		"deviceId": mlsTestDeviceID(f.bob), "lease": float64(f.leases[1]),
		"capabilityVersion": float64(1), "keyPackages": []interface{}{base64.StdEncoding.EncodeToString([]byte("tampered"))},
	})
	tampered["capabilityVersion"] = float64(2)
	f.sockets[1].invokeEvent(t, EventMLSUploadKeyPackages, tampered)
	mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, false, "unauthorized")
	upload(2, "new")
	if result := mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok"); result["capabilityVersion"] != int64(2) {
		t.Fatalf("upload did not confirm capability version: %+v", result)
	}
	f.leases[1] = f.acquireLease(t, 1, f.bob)
	leaseResult := mlsTestResult(t, f.sockets[1], EventMLSAcquireLease, true, "ok")
	if leaseResult["keyPackageCapabilityVersion"] != mlsKeyPackageCapabilityVersion || leaseResult["compatibleKeyPackages"] != 1 ||
		leaseResult["durableMessageRefsVersion"] != 1 || leaseResult["durableCommitRefsVersion"] != 1 ||
		leaseResult["targetedKeyPackageClaimsVersion"] != 1 {
		t.Fatalf("lease did not report compatible inventory: %+v", leaseResult)
	}
	var err error
	f.cs.mls, err = newMLSStore(f.cs.store.(*SQLiteStore))
	if err != nil {
		t.Fatal(err)
	}
	result := claim(2)
	packages := result["keyPackages"].([]map[string]interface{})
	if result["minimumCapabilityVersion"] != int64(2) || len(packages) != 1 || packages[0]["keyPackage"] != base64.StdEncoding.EncodeToString([]byte("new")) {
		t.Fatalf("wrong package for required capability: %+v", result)
	}
	upload(2, "old")
	mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok")
	upload(2, "new")
	mlsTestResult(t, f.sockets[1], EventMLSUploadKeyPackages, true, "ok")
	result = claim(2)
	if len(result["keyPackages"].([]map[string]interface{})) != 0 || len(result["missingDevices"].([]string)) != 1 {
		t.Fatalf("old or already-claimed package was issued as compatible: %+v", result)
	}
	result = claim(1)
	packages = result["keyPackages"].([]map[string]interface{})
	if len(packages) != 1 || packages[0]["keyPackage"] != base64.StdEncoding.EncodeToString([]byte("old")) {
		t.Fatalf("older package was not preserved: %+v", result)
	}
}

func TestMLSKeyPackageInventoryChecksLeaseAndCompatibleCount(t *testing.T) {
	f := newMLSTestFixture(t)
	for version := 1; version <= 2; version++ {
		f.sockets[0].invokeEvent(t, EventMLSUploadKeyPackages, twoUserSigned(t, f.alice, EventMLSUploadKeyPackages, map[string]interface{}{
			"deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]),
			"capabilityVersion": float64(version), "keyPackages": []interface{}{
				base64.StdEncoding.EncodeToString([]byte(fmt.Sprintf("version-%d", version))),
			},
		}))
		mlsTestResult(t, f.sockets[0], EventMLSUploadKeyPackages, true, "ok")
	}
	inventory := func(user *testUserSigner, socket int, lease int64) {
		f.sockets[socket].invokeEvent(t, EventMLSKeyPackageInventory, twoUserSigned(t, user, EventMLSKeyPackageInventory, map[string]interface{}{
			"deviceId": mlsTestDeviceID(f.alice), "lease": float64(lease),
		}))
	}
	inventory(f.bob, 1, f.leases[0])
	mlsTestResult(t, f.sockets[1], EventMLSKeyPackageInventory, false, "unknown_device")
	tampered := twoUserSigned(t, f.alice, EventMLSKeyPackageInventory, map[string]interface{}{
		"deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]),
	})
	tampered["lease"] = float64(f.leases[0] + 1)
	f.sockets[0].invokeEvent(t, EventMLSKeyPackageInventory, tampered)
	mlsTestResult(t, f.sockets[0], EventMLSKeyPackageInventory, false, "unauthorized")
	inventory(f.alice, 0, f.leases[0])
	result := mlsTestResult(t, f.sockets[0], EventMLSKeyPackageInventory, true, "ok")
	if result["compatibleKeyPackages"] != 1 || result["deviceId"] != mlsTestDeviceID(f.alice) ||
		result["keyPackageCapabilityVersion"] != mlsKeyPackageCapabilityVersion {
		t.Fatalf("unexpected compatible inventory: %+v", result)
	}
	// Reading inventory must not advance the active lease.
	inventory(f.alice, 0, f.leases[0])
	mlsTestResult(t, f.sockets[0], EventMLSKeyPackageInventory, true, "ok")
	old := f.leases[0]
	f.leases[0] = f.acquireLease(t, 0, f.alice)
	inventory(f.alice, 0, old)
	mlsTestResult(t, f.sockets[0], EventMLSKeyPackageInventory, false, "lease_superseded")
	inventory(f.alice, 0, f.leases[0])
	mlsTestResult(t, f.sockets[0], EventMLSKeyPackageInventory, true, "ok")
}

func TestActionResultsAreSigned(t *testing.T) {
	for _, action := range []string{EventMLSCommit, EventClientCategoryCreate, "newRoom"} {
		t.Run(action, func(t *testing.T) {
			cs := newIntegrationTestServer(t)
			wire := newFakeServerSocket("mls-result")
			socket := &authenticatedSocket{ServerSocket: wire, server: cs, result: &authOperationResult{}, operationID: "operation"}
			payload := map[string]interface{}{
				"action": action, "success": true, "code": "ok", "serverSeq": int64(4),
			}
			socket.Emit(EventServerActionResult, payload)
			result := mlsTestResult(t, wire, action, true, "ok")
			check := func(result map[string]interface{}) {
				t.Helper()
				proof, ok := result["serverAuth"].(serverOutboundAuth)
				if !ok || proof.Event != EventServerActionResult {
					t.Fatal("action result is not signed")
				}
				unsigned := make(map[string]interface{}, len(result)-1)
				for key, value := range result {
					if key != "serverAuth" {
						unsigned[key] = value
					}
				}
				encoded, err := json.Marshal(unsigned)
				if err != nil {
					t.Fatal(err)
				}
				digest := sha256.Sum256(encoded)
				if proof.PayloadHash != hex.EncodeToString(digest[:]) {
					t.Fatal("action result signature does not cover its payload")
				}
				if err := verifyAuthSignature(cs.serverPublicKey, buildServerSigningInput(proof), proof.Signature, time.Now()); err != nil {
					t.Fatal(err)
				}
			}
			check(result)
			var replay map[string]interface{}
			if err := json.Unmarshal(socket.result.Events[0].Payload, &replay); err != nil {
				t.Fatal(err)
			}
			cs.emitSocketSigned(wire, EventServerActionResult, replay)
			check(mlsTestResult(t, wire, action, true, "ok"))
		})
	}
}

func (f mlsTestFixture) commitWithWelcome(t *testing.T, event string, groupID string, epoch int, recipients ...*testUserSigner) {
	t.Helper()
	rawRecipients := make([]interface{}, 0, len(recipients))
	for _, recipient := range recipients {
		rawRecipients = append(rawRecipients, map[string]interface{}{"userId": recipient.userID, "deviceId": mlsTestDeviceID(recipient)})
	}
	f.sockets[0].invokeEvent(t, event, twoUserSigned(t, f.alice, event, map[string]interface{}{
		"groupId": groupID, "epoch": float64(epoch), "payload": base64.StdEncoding.EncodeToString([]byte("add-commit")),
		"deviceId": mlsTestDeviceID(f.alice), "lease": float64(f.leases[0]),
		"welcome": base64.StdEncoding.EncodeToString([]byte("welcome")), "welcomeRecipients": rawRecipients,
	}))
}

func (f mlsTestFixture) fetch(t *testing.T, index int, user *testUserSigner, groupID string, afterSeq int) {
	t.Helper()
	f.sockets[index].invokeEvent(t, EventMLSFetch, twoUserSigned(t, user, EventMLSFetch, map[string]interface{}{
		"groupId": groupID, "afterSeq": float64(afterSeq),
	}))
}

func (f mlsTestFixture) ack(t *testing.T, index int, user *testUserSigner, groupID string, seq int) {
	t.Helper()
	f.sockets[index].invokeEvent(t, EventMLSAck, twoUserSigned(t, user, EventMLSAck, map[string]interface{}{
		"groupId": groupID, "deviceId": mlsTestDeviceID(user), "lease": float64(f.leases[index]), "seq": float64(seq),
	}))
}

func TestMLSWelcomeIsQueuedForActiveParticipantDevicesOnly(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")

	f.commitWithWelcome(t, EventMLSCommit, groupID, 0, f.carol)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "invalid_request")
	f.commitWithWelcome(t, EventMLSSend, groupID, 0, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSSend, false, "invalid_request")
	hash := strings.Repeat("c", 64)
	f.publish(t, 1, f.bob, mlsTestManifest(f.bob, 2, &hash, "revoked"))
	mlsTestResult(t, f.sockets[1], EventMLSPublishManifest, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 0, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "invalid_request")
	if group, _ := f.cs.mls.group(groupID); group.CurrentEpoch != 0 {
		t.Fatalf("rejected Welcome still advanced the epoch to %d", group.CurrentEpoch)
	}

	f.publish(t, 1, f.bob, mlsTestManifest(f.bob, 3, &hash, "active"))
	mlsTestResult(t, f.sockets[1], EventMLSPublishManifest, true, "ok")
	f.leases[1] = f.acquireLease(t, 1, f.bob)
	f.ack(t, 1, f.bob, groupID, 0)
	mlsTestResult(t, f.sockets[1], EventMLSAck, false, "not_tracked")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 0, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")

	f.sockets[1].invokeEvent(t, EventMLSFetchWelcomes, twoUserSigned(t, f.bob, EventMLSFetchWelcomes, map[string]interface{}{"deviceId": mlsTestDeviceID(f.bob)}))
	welcomes := mlsTestResult(t, f.sockets[1], EventMLSFetchWelcomes, true, "ok")["welcomes"].([]map[string]interface{})
	if len(welcomes) != 1 || welcomes[0]["groupId"] != groupID || welcomes[0]["serverSeq"] != int64(1) || welcomes[0]["roomId"] != f.dmRoomID {
		t.Fatalf("unexpected pending Welcomes: %+v", welcomes)
	}
	f.ack(t, 1, f.bob, groupID, 1)
	mlsTestResult(t, f.sockets[1], EventMLSAck, true, "ok")
	f.sockets[1].invokeEvent(t, EventMLSFetchWelcomes, twoUserSigned(t, f.bob, EventMLSFetchWelcomes, map[string]interface{}{"deviceId": mlsTestDeviceID(f.bob)}))
	if remaining := mlsTestResult(t, f.sockets[1], EventMLSFetchWelcomes, true, "ok")["welcomes"].([]map[string]interface{}); len(remaining) != 0 {
		t.Fatalf("acknowledged Welcome is still pending: %+v", remaining)
	}
}

func TestMLSPendingWelcomeAndUnreadLogCannotBeOverwritten(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 0, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")
	f.append(t, 0, f.alice, EventMLSSend, groupID, 1, []byte("offline message"))
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")

	f.ack(t, 1, f.bob, groupID, 0)
	mlsTestResult(t, f.sockets[1], EventMLSAck, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 1, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "welcome_pending")
	if group, err := f.cs.mls.group(groupID); err != nil || group.CurrentEpoch != 1 {
		t.Fatalf("rejected Welcome advanced epoch: group=%+v err=%v", group, err)
	}
	welcomes, err := f.cs.mls.pendingWelcomes(f.bob.userID, mlsTestDeviceID(f.bob))
	if err != nil || len(welcomes) != 1 || welcomes[0].ServerSeq != 1 {
		t.Fatalf("original Welcome was lost: welcomes=%+v err=%v", welcomes, err)
	}
	f.ack(t, 1, f.bob, groupID, 1)
	mlsTestResult(t, f.sockets[1], EventMLSAck, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 1, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, false, "welcome_pending")
	f.ack(t, 0, f.alice, groupID, 2)
	mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok")
	f.fetch(t, 1, f.bob, groupID, 1)
	result := mlsTestResult(t, f.sockets[1], EventMLSFetch, true, "ok")
	if entries := result["entries"].([]map[string]interface{}); len(entries) != 1 || entries[0]["serverSeq"] != int64(2) {
		t.Fatalf("unread message was lost: %+v", result)
	}
	f.ack(t, 1, f.bob, groupID, 2)
	mlsTestResult(t, f.sockets[1], EventMLSAck, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 1, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")
}

func TestMLSFetchAckAndRetentionFollowActiveCursors(t *testing.T) {
	f := newMLSTestFixture(t)
	groupID := mlsTestGroupID(t)
	f.createGroup(t, 0, f.alice, f.dmRoomID, groupID)
	mlsTestResult(t, f.sockets[0], EventMLSCreateGroup, true, "ok")
	f.commitWithWelcome(t, EventMLSCommit, groupID, 0, f.bob)
	mlsTestResult(t, f.sockets[0], EventMLSCommit, true, "ok")
	for _, text := range []string{"one", "two"} {
		f.append(t, 0, f.alice, EventMLSSend, groupID, 1, []byte(text))
		mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	}

	f.fetch(t, 2, f.carol, groupID, 0)
	mlsTestResult(t, f.sockets[2], EventMLSFetch, false, "invalid_room")
	f.fetch(t, 1, f.bob, groupID, 1)
	fetched := mlsTestResult(t, f.sockets[1], EventMLSFetch, true, "ok")
	entries := fetched["entries"].([]map[string]interface{})
	if len(entries) != 2 || entries[0]["serverSeq"] != int64(2) || entries[1]["senderDeviceId"] != mlsTestDeviceID(f.alice) ||
		fetched["lastSeq"] != int64(3) || fetched["currentEpoch"] != int64(1) || fetched["firstSeq"] != int64(1) || fetched["hasMore"] != false {
		t.Fatalf("unexpected fetch: %+v", fetched)
	}

	f.ack(t, 1, f.bob, groupID, 4)
	mlsTestResult(t, f.sockets[1], EventMLSAck, false, "invalid_request")
	f.ack(t, 1, f.bob, groupID, 3)
	mlsTestResult(t, f.sockets[1], EventMLSAck, true, "ok")
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 3 {
		t.Fatalf("entries were deleted before the creator's device received them: %d left", len(entries))
	}
	f.ack(t, 0, f.alice, groupID, 2)
	mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok")
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 1 || entries[0].ServerSeq != 3 {
		t.Fatalf("retention did not delete entries every device received: %+v", entries)
	}
	f.ack(t, 0, f.alice, groupID, 1)
	if result := mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok"); result["deliveredSeq"] != int64(2) {
		t.Fatalf("cursor moved backwards: %+v", result)
	}

	f.append(t, 0, f.alice, EventMLSSend, groupID, 1, []byte("three"))
	mlsTestResult(t, f.sockets[0], EventMLSSend, true, "ok")
	f.ack(t, 0, f.alice, groupID, 4)
	mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok")
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 1 || entries[0].ServerSeq != 4 {
		t.Fatalf("an unreceived entry was deleted: %+v", entries)
	}
	hash := strings.Repeat("d", 64)
	f.publish(t, 1, f.bob, mlsTestManifest(f.bob, 2, &hash, "revoked"))
	mlsTestResult(t, f.sockets[1], EventMLSPublishManifest, true, "ok")
	f.ack(t, 0, f.alice, groupID, 4)
	mlsTestResult(t, f.sockets[0], EventMLSAck, true, "ok")
	if entries := mlsTestLog(t, f.cs, groupID); len(entries) != 0 {
		t.Fatalf("a revoked device still holds the log: %+v", entries)
	}
	f.fetch(t, 0, f.alice, groupID, 0)
	if result := mlsTestResult(t, f.sockets[0], EventMLSFetch, true, "ok"); result["firstSeq"] != int64(5) || len(result["entries"].([]map[string]interface{})) != 0 {
		t.Fatalf("fetch did not report the truncated log: %+v", result)
	}
}
