package server

import (
	"strings"
	"testing"
	"time"
)

func TestCategoryManagementRequiresAuthenticatedRequests(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	before, err := cs.store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{EventClientCategoryCreate, EventClientCategoryReorder} {
		socket.invokeEvent(t, action, map[string]interface{}{
			"revision": before.Revision, "categoryId": before.DefaultCategoryID,
			"beforeId": "@end", "labelCiphertext": "ciphertext", "directoryUpdatedAt": time.Now().UnixMilli(),
		})
		result, ok := socket.lastEmitFor(EventServerActionResult)
		if !ok || result.args[0].(map[string]interface{})["success"] != false {
			t.Fatalf("unauthenticated %s was not rejected", action)
		}
	}
	after, err := cs.store.LoadRoomOrganization()
	if err != nil || after.Revision != before.Revision {
		t.Fatalf("unauthenticated request changed organization: %+v, %v", after, err)
	}
}

func TestCategoryMutationsCreateMoveAndRefresh(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user-1", "session-1")
	peer := newTestUserSigner(t, "user-2", "session-2")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	organization, err := cs.store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}
	ciphertext := twoUserCiphertext(t, "Private category label", user)
	updatedAt := time.Now().UnixMilli()
	create := map[string]interface{}{"labelCiphertext": ciphertext, "directoryUpdatedAt": updatedAt, "revision": organization.Revision, "nameLength": 22}
	socket.invokeEvent(t, EventClientCategoryCreate, twoUserSigned(t, user, EventClientCategoryCreate, create))
	result, ok := socket.lastEmitFor(EventServerActionResult)
	if !ok {
		t.Fatal("missing category result")
	}
	payload := result.args[0].(map[string]interface{})
	categoryID, _ := payload["categoryId"].(string)
	if payload["success"] != true || categoryID == "" {
		t.Fatalf("category creation failed: %+v", payload)
	}
	organization, err = cs.store.LoadRoomOrganization()
	if err != nil || len(organization.Categories) != 2 || organization.Categories[1].LabelCiphertext != ciphertext {
		t.Fatalf("category not persisted: %+v, %v", organization, err)
	}
	if strings.Contains(organization.Categories[1].LabelCiphertext, "Private category label") {
		t.Fatal("category ciphertext contains plaintext")
	}
	var persistedLabel string
	if err := cs.store.(*SQLiteStore).db.QueryRow(`SELECT label_ciphertext FROM room_categories WHERE category_id = ?`, categoryID).Scan(&persistedLabel); err != nil {
		t.Fatal(err)
	}
	if persistedLabel != ciphertext || strings.Contains(persistedLabel, "Private category label") {
		t.Fatal("stored category label is not the encrypted envelope")
	}

	room := map[string]interface{}{
		"roomNameHash": "selected-room-hash", "roomNameCiphertext": "room-ciphertext", "nameLength": 13,
		"roomDirectoryUpdatedAt": updatedAt, "categoryId": categoryID, "categoryRevision": organization.Revision,
	}
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, room))
	roomID := cs.roomNameHashes["selected-room-hash"]
	if roomID == "" {
		t.Fatal("room creation failed")
	}
	organization, err = cs.store.LoadRoomOrganization()
	if err != nil || len(organization.Categories[1].RoomIDs) != 1 || organization.Categories[1].RoomIDs[0] != roomID {
		t.Fatalf("room not assigned to selected category: %+v, %v", organization, err)
	}

	room["categoryId"] = organization.DefaultCategoryID
	room["categoryRevision"] = organization.Revision
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, room))
	result, _ = socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "room_exists" {
		t.Fatalf("duplicate room was not reported: %+v", result.args)
	}
	organization, err = cs.store.LoadRoomOrganization()
	if err != nil || len(organization.Categories[1].RoomIDs) != 1 {
		t.Fatalf("duplicate room moved unexpectedly: %+v, %v", organization, err)
	}

	move := map[string]interface{}{"roomId": roomID, "categoryId": organization.DefaultCategoryID, "revision": organization.Revision}
	tampered := twoUserSigned(t, user, EventClientCategoryMoveRoom, move)
	tampered["categoryId"] = categoryID
	socket.invokeEvent(t, EventClientCategoryMoveRoom, tampered)
	afterTamper, err := cs.store.LoadRoomOrganization()
	if err != nil || afterTamper.Revision != organization.Revision {
		t.Fatalf("tampered move changed organization: %+v, %v", afterTamper, err)
	}
	socket.invokeEvent(t, EventClientCategoryMoveRoom, twoUserSigned(t, user, EventClientCategoryMoveRoom, move))
	organization, err = cs.store.LoadRoomOrganization()
	if err != nil || len(organization.Categories[0].RoomIDs) != 1 || organization.Categories[0].RoomIDs[0] != roomID {
		t.Fatalf("room move failed: %+v, %v", organization, err)
	}
	stale := twoUserSigned(t, user, EventClientCategoryMoveRoom, move)
	socket.invokeEvent(t, EventClientCategoryMoveRoom, stale)
	result, _ = socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "stale_revision" {
		t.Fatalf("stale move was not rejected: %+v", result.args)
	}

	refreshed := twoUserCiphertext(t, "Private category label", user, peer)
	refresh := map[string]interface{}{"categoryId": categoryID, "labelCiphertext": refreshed, "directoryUpdatedAt": updatedAt, "revision": organization.Revision}
	socket.invokeEvent(t, EventClientCategoryRefresh, twoUserSigned(t, user, EventClientCategoryRefresh, refresh))
	organization, err = cs.store.LoadRoomOrganization()
	if err != nil || organization.Categories[1].LabelCiphertext != refreshed {
		t.Fatalf("category refresh failed: %+v, %v", organization, err)
	}
}

func TestCategoryCreationRejectsPlaintextAndPersistenceFailure(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user-1", "session-1")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	organization, err := cs.store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}

	t.Run("advanced mutations require signed claims", func(t *testing.T) {
		cs := newIntegrationTestServer(t)
		socket, _, _ := newRegisteredFakeSocket(t, cs)
		user := newTestUserSigner(t, "user-1", "session-1")
		cs.userPubKeys[user.userID] = user.publicKey
		cs.sessionCache.Set(user.sessionID, user.userID)
		org, err := cs.store.LoadRoomOrganization()
		if err != nil {
			t.Fatal(err)
		}
		org, categoryID, err := cs.store.CreateRoomCategory(twoUserCiphertext(t, "First", user), 1, org.Revision)
		if err != nil {
			t.Fatal(err)
		}
		rename := map[string]interface{}{
			"categoryId": categoryID, "labelCiphertext": twoUserCiphertext(t, "Second", user), "nameLength": 6,
			"directoryUpdatedAt": int64(2), "revision": org.Revision,
		}
		tampered := twoUserSigned(t, user, EventClientCategoryRename, rename)
		tampered["categoryId"] = org.DefaultCategoryID
		socket.invokeEvent(t, EventClientCategoryRename, tampered)
		after, err := cs.store.LoadRoomOrganization()
		if err != nil || after.Revision != org.Revision {
			t.Fatalf("tampered rename changed organization: %+v, %v", after, err)
		}
		socket.invokeEvent(t, EventClientCategoryRename, twoUserSigned(t, user, EventClientCategoryRename, rename))
		org, err = cs.store.LoadRoomOrganization()
		if err != nil || org.Categories[1].DirectoryUpdatedAt != 2 {
			t.Fatalf("signed rename failed: %+v, %v", org, err)
		}
		reorder := map[string]interface{}{"categoryId": categoryID, "beforeId": org.DefaultCategoryID, "revision": org.Revision}
		socket.invokeEvent(t, EventClientCategoryReorder, twoUserSigned(t, user, EventClientCategoryReorder, reorder))
		org, err = cs.store.LoadRoomOrganization()
		if err != nil || org.Categories[0].ID != categoryID {
			t.Fatalf("signed reorder failed: %+v, %v", org, err)
		}
		remove := map[string]interface{}{"categoryId": categoryID, "destinationId": org.DefaultCategoryID, "revision": org.Revision}
		socket.invokeEvent(t, EventClientCategoryDelete, twoUserSigned(t, user, EventClientCategoryDelete, remove))
		org, err = cs.store.LoadRoomOrganization()
		if err != nil || len(org.Categories) != 1 {
			t.Fatalf("signed delete failed: %+v, %v", org, err)
		}
	})

	request := map[string]interface{}{"labelCiphertext": "plaintext", "directoryUpdatedAt": time.Now().UnixMilli(), "revision": organization.Revision, "nameLength": 5}
	socket.invokeEvent(t, EventClientCategoryCreate, twoUserSigned(t, user, EventClientCategoryCreate, request))
	result, _ := socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "invalid_request" {
		t.Fatalf("plaintext category was not rejected: %+v", result.args)
	}
	store := cs.store.(*SQLiteStore)
	if _, err := store.db.Exec(`CREATE TRIGGER reject_category BEFORE INSERT ON room_categories BEGIN SELECT RAISE(ABORT, 'test failure'); END`); err != nil {
		t.Fatal(err)
	}
	request["labelCiphertext"] = twoUserCiphertext(t, "label", user)
	socket.invokeEvent(t, EventClientCategoryCreate, twoUserSigned(t, user, EventClientCategoryCreate, request))
	result, _ = socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "persistence_failed" {
		t.Fatalf("persistence failure was not reported: %+v", result.args)
	}
	after, err := store.LoadRoomOrganization()
	if err != nil || after.Revision != organization.Revision || len(after.Categories) != 1 {
		t.Fatalf("failed creation changed organization: %+v, %v", after, err)
	}
}

func TestRoomCreationRejectsInvalidCategoriesAndRollsBackFailedAssignment(t *testing.T) {
	cs := newIntegrationTestServer(t)
	socket, _, _ := newRegisteredFakeSocket(t, cs)
	user := newTestUserSigner(t, "user-1", "session-1")
	cs.userPubKeys[user.userID] = user.publicKey
	cs.sessionCache.Set(user.sessionID, user.userID)
	store := cs.store.(*SQLiteStore)
	organization, err := store.LoadRoomOrganization()
	if err != nil {
		t.Fatal(err)
	}

	t.Run("commits display with category", func(t *testing.T) {
		cs := newIntegrationTestServer(t)
		socket, _, _ := newRegisteredFakeSocket(t, cs)
		user := newTestUserSigner(t, "user-1", "session-1")
		cs.userPubKeys[user.userID] = user.publicKey
		cs.sessionCache.Set(user.sessionID, user.userID)
		org, err := cs.store.LoadRoomOrganization()
		if err != nil {
			t.Fatal(err)
		}
		org, categoryID, err := cs.store.CreateRoomCategory(twoUserCiphertext(t, "Projects", user), 1, org.Revision)
		if err != nil {
			t.Fatal(err)
		}
		request := map[string]interface{}{
			"roomNameHash": "display-room", "roomNameCiphertext": "ciphertext", "nameLength": 12,
			"roomDirectoryUpdatedAt": time.Now().UnixMilli(), "categoryId": categoryID,
			"categoryRevision": org.Revision, "moduleId": "text@1",
			"moduleDigest": strings.Repeat("a", 64), "moduleParamsCiphertext": "encrypted",
		}
		socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, request))
		roomID := cs.roomNameHashes["display-room"]
		current, err := cs.store.LoadRoomOrganization()
		if err != nil || roomID == "" || len(current.Categories[1].RoomIDs) != 1 || current.Categories[1].RoomIDs[0] != roomID {
			t.Fatalf("display room not assigned to category: %+v, %v", current, err)
		}
		display, err := cs.store.(*SQLiteStore).RoomDisplay(roomID)
		if err != nil || display == nil || display.ModuleID != "text@1" || display.ParamsCiphertext != "encrypted" {
			t.Fatalf("display binding not persisted: %+v, %v", display, err)
		}

		request["roomNameHash"] = "rejected-display-room"
		request["categoryRevision"] = current.Revision
		request["moduleId"] = "unapproved@1"
		socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, request))
		result, _ := socket.lastEmitFor(EventServerActionResult)
		if result.args[0].(map[string]interface{})["code"] != "display_persistence_failed" {
			t.Fatalf("unapproved display was accepted: %+v", result.args)
		}
		after, err := cs.store.LoadRoomOrganization()
		if err != nil || after.Revision != current.Revision || cs.roomNameHashes["rejected-display-room"] != "" {
			t.Fatalf("failed display changed organization or memory: %+v, %v", after, err)
		}
		var count int
		if err := cs.store.(*SQLiteStore).db.QueryRow(`SELECT COUNT(*) FROM rooms WHERE room_name_hash = ?`, "rejected-display-room").Scan(&count); err != nil || count != 0 {
			t.Fatalf("failed display left room in database: %d, %v", count, err)
		}
	})
	request := map[string]interface{}{
		"roomNameHash": "new-hash", "roomNameCiphertext": "ciphertext", "nameLength": 8,
		"roomDirectoryUpdatedAt": time.Now().UnixMilli(),
		"categoryId":             "missing", "categoryRevision": organization.Revision,
	}
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, request))
	result, _ := socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "invalid_request" {
		t.Fatalf("invalid category was accepted: %+v", result.args)
	}
	request["categoryId"] = organization.DefaultCategoryID
	request["categoryRevision"] = organization.Revision + 1
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, request))
	result, _ = socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "stale_revision" {
		t.Fatalf("stale category was accepted: %+v", result.args)
	}
	if _, err := store.db.Exec(`CREATE TRIGGER reject_room_assignment BEFORE INSERT ON room_category_assignments BEGIN SELECT RAISE(ABORT, 'assignment failed'); END`); err != nil {
		t.Fatal(err)
	}
	request["categoryRevision"] = organization.Revision
	socket.invokeEvent(t, EventClientNewRoom, twoUserSigned(t, user, EventClientNewRoom, request))
	result, _ = socket.lastEmitFor(EventServerActionResult)
	if result.args[0].(map[string]interface{})["code"] != "persistence_failed" {
		t.Fatalf("assignment failure was not reported: %+v", result.args)
	}
	var count int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM rooms WHERE room_name_hash = ?`, "new-hash").Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed room creation left a persisted room: %d, %v", count, err)
	}
	if cs.roomNameHashes["new-hash"] != "" {
		t.Fatal("failed room creation was published in memory")
	}
	after, err := store.LoadRoomOrganization()
	if err != nil || after.Revision != organization.Revision {
		t.Fatalf("failed room creation changed organization: %+v, %v", after, err)
	}
}
