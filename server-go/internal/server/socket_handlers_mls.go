package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"math"
	"regexp"
	"time"

	wsrt "chat-server-go/websocket"
)

const (
	mlsGroupIDBytes       = 32
	maxMLSAppMessageBytes = 16 * 1024
	maxMLSCommitBytes     = 256 * 1024
	maxMLSEpoch           = 1 << 53
	maxMLSManifestBytes   = 64 * 1024
	maxMLSManifestDevices = 32
	maxMLSKeyPackageBytes = 8 * 1024
	maxMLSKeyPackageBatch = 50
	maxMLSManifestUsers   = 50
	maxMLSWelcomeTargets  = 2 * maxMLSManifestDevices
)

var (
	mlsDeviceIDPattern    = regexp.MustCompile(`^[A-Za-z0-9_=-]{1,128}$`)
	mlsManifestHashFormat = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

func emitMLSResult(socket wsrt.ServerSocket, action string, success bool, code, message string, fields map[string]interface{}) {
	payload := map[string]interface{}{"action": action, "success": success, "code": code, "message": message}
	for key, value := range fields {
		payload[key] = value
	}
	socket.Emit(EventServerActionResult, payload)
}

func validMLSGroupID(groupID string) bool {
	decoded, err := base64.RawURLEncoding.DecodeString(groupID)
	return err == nil && len(decoded) == mlsGroupIDBytes
}

func parseMLSEpoch(raw interface{}) (int64, bool) {
	value, ok := raw.(float64)
	if !ok || value < 0 || value > maxMLSEpoch || value != math.Trunc(value) {
		return 0, false
	}
	return int64(value), true
}

func parseMLSLease(dataMap map[string]interface{}, userID string) (mlsDeviceLease, bool) {
	deviceID := parseStringField(dataMap, "deviceId")
	lease, ok := parseMLSEpoch(dataMap["lease"])
	if !ok || lease < 1 || !mlsDeviceIDPattern.MatchString(deviceID) {
		return mlsDeviceLease{}, false
	}
	return mlsDeviceLease{UserID: userID, DeviceID: deviceID, Lease: lease}, true
}

// emitMLSDeviceError reports lease and device failures; it returns false for
// errors that are not device related.
func emitMLSDeviceError(socket wsrt.ServerSocket, event string, err error) bool {
	switch {
	case errors.Is(err, errMLSUnknownDevice):
		emitMLSResult(socket, event, false, "unknown_device", "Device is not active for this account", nil)
	case errors.Is(err, errMLSLeaseSuperseded):
		emitMLSResult(socket, event, false, "lease_superseded", "Encrypted messaging is active in another session for this device", nil)
	default:
		return false
	}
	return true
}

// mlsRoomForUser resolves an authoritative server room ID and applies the same
// visibility rules as the legacy message path. DM rooms must be canonical and
// the user must be one of the two participants.
func (cs *ChatServer) mlsRoomForUser(roomID, userID string) (room string, isDM bool, ok bool) {
	cs.mu.RLock()
	defer cs.mu.RUnlock()
	room = cs.roomsByID[roomID]
	if room == "" || !isRoomVisibleToUser(cs.messages, room, userID) {
		return "", false, false
	}
	if first, second, dm := parseDMParticipants(room); dm {
		return room, true, room == buildCanonicalDMRoom(first, second)
	}
	return room, false, true
}

// mlsDeliverySocketIDsLocked returns the connected sockets that should receive a
// log entry. The sending socket already has the result and is excluded.
func (cs *ChatServer) mlsDeliverySocketIDsLocked(room, senderSocketID string) ([]string, bool) {
	first, second, dm := parseDMParticipants(room)
	if !dm {
		return nil, false
	}
	socketIDs := []string{}
	for _, userID := range []string{first, second} {
		if socketID := cs.userSocketsByID[userID]; socketID != "" && socketID != senderSocketID && !contains(socketIDs, socketID) {
			socketIDs = append(socketIDs, socketID)
		}
	}
	return socketIDs, true
}

func (cs *ChatServer) handleMLSCreateGroup(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, ok := data.(map[string]interface{})
	if !ok {
		emitMLSResult(socket, EventMLSCreateGroup, false, "invalid_request", "Invalid request", nil)
		return
	}
	auth, verified := cs.verifySignedMutation(socket, dataMap, EventMLSCreateGroup, []string{"roomId", "groupId", "deviceId", "lease"})
	if !verified {
		return
	}
	if cs.mls == nil {
		emitMLSResult(socket, EventMLSCreateGroup, false, "unavailable", "Encrypted messaging is unavailable", nil)
		return
	}
	roomID := parseStringField(dataMap, "roomId")
	groupID := parseStringField(dataMap, "groupId")
	creator, validLease := parseMLSLease(dataMap, auth.UserID)
	if !validMLSGroupID(groupID) || !validLease {
		emitMLSResult(socket, EventMLSCreateGroup, false, "invalid_request", "Invalid group ID or device", nil)
		return
	}
	_, isDM, allowed := cs.mlsRoomForUser(roomID, auth.UserID)
	if !allowed {
		emitMLSResult(socket, EventMLSCreateGroup, false, "invalid_room", "Unknown room", nil)
		return
	}
	// Who may own a shared room's group belongs to the pending permissions design.
	if !isDM {
		emitMLSResult(socket, EventMLSCreateGroup, false, "policy_pending", "Encrypted groups for shared rooms are not enabled yet", nil)
		return
	}

	group, err := cs.mls.createGroup(groupID, roomID, creator, time.Now().UnixMilli())
	if emitMLSDeviceError(socket, EventMLSCreateGroup, err) {
		return
	}
	switch {
	case errors.Is(err, errMLSGroupExists):
		emitMLSResult(socket, EventMLSCreateGroup, false, "group_exists", "Room already has an encrypted group", map[string]interface{}{
			"roomId": roomID, "groupId": group.GroupID, "currentEpoch": group.CurrentEpoch,
		})
		return
	case errors.Is(err, errMLSGroupIDInUse):
		emitMLSResult(socket, EventMLSCreateGroup, false, "invalid_request", "Group ID is already in use", nil)
		return
	case err != nil:
		log.Printf("[%s] ✗ Failed to persist MLS group: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSCreateGroup, false, "persistence_failed", "Unable to confirm group registration", nil)
		return
	}
	emitMLSResult(socket, EventMLSCreateGroup, true, "ok", "", map[string]interface{}{
		"roomId": roomID, "groupId": group.GroupID, "currentEpoch": group.CurrentEpoch,
	})
}

func (cs *ChatServer) handleMLSCommit(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	cs.handleMLSAppend(socket, data, defaultNsp, EventMLSCommit, mlsKindCommit, maxMLSCommitBytes)
}

func (cs *ChatServer) handleMLSSend(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	cs.handleMLSAppend(socket, data, defaultNsp, EventMLSSend, mlsKindApp, maxMLSAppMessageBytes)
}

func (cs *ChatServer) handleMLSAppend(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace, event, kind string, maxBytes int) {
	dataMap, ok := data.(map[string]interface{})
	if !ok {
		emitMLSResult(socket, event, false, "invalid_request", "Invalid request", nil)
		return
	}
	claims := []string{"groupId", "epoch", "payload", "deviceId", "lease"}
	_, hasWelcome := dataMap["welcome"]
	if hasWelcome {
		claims = append(claims, "welcome", "welcomeRecipients")
	}
	_, hasExpectedLastSeq := dataMap["expectedLastSeq"]
	if hasExpectedLastSeq {
		claims = append(claims, "expectedLastSeq")
	}
	auth, verified := cs.verifySignedMutation(socket, dataMap, event, claims)
	if !verified {
		return
	}
	if cs.mls == nil {
		emitMLSResult(socket, event, false, "unavailable", "Encrypted messaging is unavailable", nil)
		return
	}
	groupID := parseStringField(dataMap, "groupId")
	epoch, validEpoch := parseMLSEpoch(dataMap["epoch"])
	encoded, _ := dataMap["payload"].(string)
	sender, validLease := parseMLSLease(dataMap, auth.UserID)
	if !validMLSGroupID(groupID) || !validEpoch || !validLease || encoded == "" {
		emitMLSResult(socket, event, false, "invalid_request", "Invalid encrypted message", nil)
		return
	}
	if base64.StdEncoding.DecodedLen(len(encoded)) > maxBytes+2 {
		emitMLSResult(socket, event, false, "message_too_large", "Encrypted message is too large", nil)
		return
	}
	payload, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(payload) == 0 {
		emitMLSResult(socket, event, false, "invalid_request", "Invalid encrypted message", nil)
		return
	}
	if len(payload) > maxBytes {
		emitMLSResult(socket, event, false, "message_too_large", "Encrypted message is too large", nil)
		return
	}
	var expectedLastSeq *int64
	if hasExpectedLastSeq {
		sequence, valid := parseMLSEpoch(dataMap["expectedLastSeq"])
		if !valid || kind != mlsKindCommit {
			emitMLSResult(socket, event, false, "invalid_request", "Invalid previous MLS sequence", nil)
			return
		}
		expectedLastSeq = &sequence
	}

	group, err := cs.mls.group(groupID)
	if errors.Is(err, errMLSUnknownGroup) {
		emitMLSResult(socket, event, false, "unknown_group", "Unknown encrypted group", nil)
		return
	}
	if err != nil {
		log.Printf("[%s] ✗ Failed to load MLS group: %v", socket.ID(), err)
		emitMLSResult(socket, event, false, "unavailable", "Unable to load encrypted group", nil)
		return
	}
	room, _, allowed := cs.mlsRoomForUser(group.ServerRoomID, auth.UserID)
	if !allowed {
		emitMLSResult(socket, event, false, "invalid_room", "Unknown room", nil)
		return
	}
	var welcome *mlsWelcome
	if hasWelcome {
		if welcome, ok = cs.parseMLSWelcome(dataMap, kind, group.ServerRoomID); !ok {
			emitMLSResult(socket, event, false, "invalid_request", "Invalid Welcome", nil)
			return
		}
	}

	entry, err := cs.mls.appendEntry(groupID, epoch, kind, sender, payload, welcome, expectedLastSeq, time.Now().UnixMilli())
	if emitMLSDeviceError(socket, event, err) {
		return
	}
	var stale mlsStaleEpochError
	var staleSequence mlsStaleSequenceError
	switch {
	case errors.Is(err, errMLSMessageConflict):
		emitMLSResult(socket, event, false, "invalid_request", "Encrypted message epoch does not match the previous send", nil)
		return
	case errors.Is(err, errMLSCommitConflict):
		emitMLSResult(socket, event, false, "invalid_request", "Encrypted commit does not match the previous send", nil)
		return
	case errors.Is(err, errMLSWelcomeRecipient):
		emitMLSResult(socket, event, false, "invalid_request", "Welcome recipient is not an active device", nil)
		return
	case errors.Is(err, errMLSWelcomePending):
		emitMLSResult(socket, event, false, "welcome_pending", "Welcome recipient has pending encrypted delivery", nil)
		return
	case errors.As(err, &stale):
		emitMLSResult(socket, event, false, "stale_epoch", "Encrypted group changed", map[string]interface{}{
			"groupId": groupID, "currentEpoch": stale.CurrentEpoch,
		})
		return
	case errors.As(err, &staleSequence):
		emitMLSResult(socket, event, false, "stale_sequence", "Encrypted delivery log changed", map[string]interface{}{
			"groupId": groupID, "currentSeq": staleSequence.CurrentSeq,
		})
		return
	case err != nil:
		log.Printf("[%s] ✗ Failed to persist MLS %s: %v", socket.ID(), kind, err)
		emitMLSResult(socket, event, false, "persistence_failed", "Unable to confirm encrypted message persistence", nil)
		return
	}
	emitMLSResult(socket, event, true, "ok", "", map[string]interface{}{
		"groupId": groupID, "serverSeq": entry.ServerSeq, "epoch": entry.Epoch,
	})
	if entry.Replayed {
		return
	}
	cs.deliverMLSEntry(socket, defaultNsp, room, group.ServerRoomID, entry)
	if welcome != nil {
		cs.deliverMLSWelcome(socket, defaultNsp, group.ServerRoomID, entry, welcome)
	}
}

// parseMLSWelcome accepts a Welcome only on commits, and only for devices of
// users who can see the group's room. The store checks the devices are active.
func (cs *ChatServer) parseMLSWelcome(dataMap map[string]interface{}, kind, roomID string) (*mlsWelcome, bool) {
	encoded, _ := dataMap["welcome"].(string)
	rawRecipients, _ := dataMap["welcomeRecipients"].([]interface{})
	if kind != mlsKindCommit || encoded == "" || len(rawRecipients) == 0 || len(rawRecipients) > maxMLSWelcomeTargets ||
		base64.StdEncoding.DecodedLen(len(encoded)) > maxMLSCommitBytes+2 {
		return nil, false
	}
	payload, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(payload) == 0 || len(payload) > maxMLSCommitBytes {
		return nil, false
	}
	welcome := &mlsWelcome{Payload: payload}
	seen := map[mlsDeviceRef]bool{}
	for _, raw := range rawRecipients {
		recipientMap, _ := raw.(map[string]interface{})
		recipient := mlsDeviceRef{UserID: parseStringField(recipientMap, "userId"), DeviceID: parseStringField(recipientMap, "deviceId")}
		if recipient.UserID == "" || !mlsDeviceIDPattern.MatchString(recipient.DeviceID) || seen[recipient] {
			return nil, false
		}
		if _, _, visible := cs.mlsRoomForUser(roomID, recipient.UserID); !visible {
			return nil, false
		}
		seen[recipient] = true
		welcome.Recipients = append(welcome.Recipients, recipient)
	}
	return welcome, true
}

// deliverMLSWelcome pushes a Welcome to each recipient user's connected
// socket. Recipients that are offline, or connected from another device, get
// it from mls:fetch_welcomes.
func (cs *ChatServer) deliverMLSWelcome(socket wsrt.ServerSocket, defaultNsp *wsrt.Namespace, roomID string, entry mlsLogEntry, welcome *mlsWelcome) {
	deviceIDsByUser := map[string][]string{}
	for _, recipient := range welcome.Recipients {
		deviceIDsByUser[recipient.UserID] = append(deviceIDsByUser[recipient.UserID], recipient.DeviceID)
	}
	encoded := base64.StdEncoding.EncodeToString(welcome.Payload)
	for userID, deviceIDs := range deviceIDsByUser {
		cs.mu.RLock()
		socketID := cs.userSocketsByID[userID]
		cs.mu.RUnlock()
		if socketID == "" || socketID == string(socket.ID()) {
			continue
		}
		cs.emitNamespaceRoomSigned(defaultNsp, wsrt.Room(socketID), EventMLSWelcome, map[string]interface{}{
			"groupId": entry.GroupID, "roomId": roomID, "serverSeq": entry.ServerSeq, "deviceIds": deviceIDs, "payload": encoded,
		})
	}
}

func mlsEntryWire(entry mlsLogEntry) map[string]interface{} {
	return map[string]interface{}{
		"serverSeq":      entry.ServerSeq,
		"epoch":          entry.Epoch,
		"kind":           entry.Kind,
		"senderUserId":   entry.SenderID,
		"senderDeviceId": entry.DeviceID,
		"payload":        base64.StdEncoding.EncodeToString(entry.Payload),
	}
}

func (cs *ChatServer) deliverMLSEntry(socket wsrt.ServerSocket, defaultNsp *wsrt.Namespace, room, roomID string, entry mlsLogEntry) {
	delivery := map[string]interface{}{
		"groupId": entry.GroupID,
		"roomId":  roomID,
		"entries": []map[string]interface{}{mlsEntryWire(entry)},
	}
	cs.mu.RLock()
	socketIDs, targeted := cs.mlsDeliverySocketIDsLocked(room, string(socket.ID()))
	cs.mu.RUnlock()
	if !targeted {
		cs.emitBroadcastSigned(socket.Broadcast(), EventMLSDeliver, delivery)
		return
	}
	for _, socketID := range socketIDs {
		cs.emitNamespaceRoomSigned(defaultNsp, wsrt.Room(socketID), EventMLSDeliver, delivery)
	}
}

type mlsManifestWire struct {
	Manifest *struct {
		Version        int     `json:"version"`
		UserID         string  `json:"userId"`
		ServerAudience string  `json:"serverAudience"`
		Sequence       int64   `json:"sequence"`
		PreviousHash   *string `json:"previousHash"`
		Devices        []struct {
			DeviceID        string `json:"deviceId"`
			MLSSignatureKey string `json:"mlsSignatureKey"`
			AddedAt         int64  `json:"addedAt"`
			Authority       int64  `json:"authority"`
			Status          string `json:"status"`
		} `json:"devices"`
	} `json:"manifest"`
	Signature string `json:"signature"`
}

// parseMLSManifest checks the structure the server relies on. It mirrors
// validateDeviceManifest in src/utils/mls/deviceManifest.ts.
func parseMLSManifest(signedManifest, userID string) (int64, []mlsManifestDevice, bool) {
	if len(signedManifest) > maxMLSManifestBytes {
		return 0, nil, false
	}
	decoder := json.NewDecoder(bytes.NewReader([]byte(signedManifest)))
	decoder.DisallowUnknownFields()
	var wire mlsManifestWire
	if decoder.Decode(&wire) != nil || decoder.More() || wire.Manifest == nil || wire.Signature == "" {
		return 0, nil, false
	}
	manifest := wire.Manifest
	if manifest.Version != 1 || manifest.UserID != userID || manifest.ServerAudience == "" || manifest.Sequence < 1 || manifest.Sequence > maxMLSEpoch {
		return 0, nil, false
	}
	if (manifest.Sequence == 1) != (manifest.PreviousHash == nil) ||
		(manifest.PreviousHash != nil && !mlsManifestHashFormat.MatchString(*manifest.PreviousHash)) {
		return 0, nil, false
	}
	if len(manifest.Devices) == 0 || len(manifest.Devices) > maxMLSManifestDevices {
		return 0, nil, false
	}
	devices := make([]mlsManifestDevice, 0, len(manifest.Devices))
	seen := map[string]bool{}
	for _, device := range manifest.Devices {
		key, err := base64.StdEncoding.DecodeString(device.MLSSignatureKey)
		if !mlsDeviceIDPattern.MatchString(device.DeviceID) || seen[device.DeviceID] || err != nil || len(key) != 32 ||
			device.Authority < 0 || (device.Status != "active" && device.Status != "revoked") {
			return 0, nil, false
		}
		seen[device.DeviceID] = true
		devices = append(devices, mlsManifestDevice{DeviceID: device.DeviceID, Active: device.Status == "active"})
	}
	return manifest.Sequence, devices, true
}

func (cs *ChatServer) mlsVerified(socket wsrt.ServerSocket, data interface{}, event string, claims []string) (map[string]interface{}, socketMutationAuth, bool) {
	dataMap, ok := data.(map[string]interface{})
	if !ok {
		emitMLSResult(socket, event, false, "invalid_request", "Invalid request", nil)
		return nil, socketMutationAuth{}, false
	}
	auth, verified := cs.verifySignedMutation(socket, dataMap, event, claims)
	if !verified {
		return nil, socketMutationAuth{}, false
	}
	if cs.mls == nil {
		emitMLSResult(socket, event, false, "unavailable", "Encrypted messaging is unavailable", nil)
		return nil, socketMutationAuth{}, false
	}
	return dataMap, auth, true
}

func (cs *ChatServer) handleMLSPublishManifest(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSPublishManifest, []string{"signedManifest"})
	if !ok {
		return
	}
	signedManifest, _ := dataMap["signedManifest"].(string)
	sequence, devices, valid := parseMLSManifest(signedManifest, auth.UserID)
	if !valid {
		emitMLSResult(socket, EventMLSPublishManifest, false, "invalid_request", "Invalid device manifest", nil)
		return
	}
	err := cs.mls.publishManifest(auth.UserID, sequence, signedManifest, devices, time.Now().UnixMilli())
	var stale mlsStaleManifestError
	switch {
	case errors.As(err, &stale):
		emitMLSResult(socket, EventMLSPublishManifest, false, "stale_manifest", "Device manifest sequence is out of date", map[string]interface{}{"currentSequence": stale.CurrentSequence})
	case err != nil:
		log.Printf("[%s] ? Failed to persist device manifest: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSPublishManifest, false, "persistence_failed", "Unable to confirm device manifest", nil)
	default:
		emitMLSResult(socket, EventMLSPublishManifest, true, "ok", "", map[string]interface{}{"sequence": sequence})
	}
}

func (cs *ChatServer) handleMLSGetManifests(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, _, ok := cs.mlsVerified(socket, data, EventMLSGetManifests, nil)
	if !ok {
		return
	}
	rawUserIDs, _ := dataMap["userIds"].([]interface{})
	after, _ := dataMap["afterSequence"].(map[string]interface{})
	if len(rawUserIDs) == 0 || len(rawUserIDs) > maxMLSManifestUsers {
		emitMLSResult(socket, EventMLSGetManifests, false, "invalid_request", "Invalid user list", nil)
		return
	}
	manifests := make(map[string][]string, len(rawUserIDs))
	for _, raw := range rawUserIDs {
		userID, _ := raw.(string)
		afterSequence := int64(0)
		if value, present := after[userID]; present {
			parsed, valid := parseMLSEpoch(value)
			if !valid {
				emitMLSResult(socket, EventMLSGetManifests, false, "invalid_request", "Invalid manifest sequence", nil)
				return
			}
			afterSequence = parsed
		}
		if userID == "" {
			emitMLSResult(socket, EventMLSGetManifests, false, "invalid_request", "Invalid user list", nil)
			return
		}
		userManifests, err := cs.mls.manifests(userID, afterSequence)
		if err != nil {
			log.Printf("[%s] ? Failed to load device manifests: %v", socket.ID(), err)
			emitMLSResult(socket, EventMLSGetManifests, false, "unavailable", "Unable to load device manifests", nil)
			return
		}
		manifests[userID] = userManifests
	}
	emitMLSResult(socket, EventMLSGetManifests, true, "ok", "", map[string]interface{}{"manifests": manifests})
}

func (cs *ChatServer) handleMLSAcquireLease(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSAcquireLease, []string{"deviceId"})
	if !ok {
		return
	}
	deviceID := parseStringField(dataMap, "deviceId")
	if !mlsDeviceIDPattern.MatchString(deviceID) {
		emitMLSResult(socket, EventMLSAcquireLease, false, "invalid_request", "Invalid device", nil)
		return
	}
	lease, available, err := cs.mls.acquireLease(auth.UserID, deviceID)
	if emitMLSDeviceError(socket, EventMLSAcquireLease, err) {
		return
	}
	if err != nil {
		log.Printf("[%s] ? Failed to persist device lease: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSAcquireLease, false, "persistence_failed", "Unable to confirm device lease", nil)
		return
	}
	emitMLSResult(socket, EventMLSAcquireLease, true, "ok", "", map[string]interface{}{
		"deviceId": deviceID, "lease": lease, "keyPackageCapabilityVersion": mlsKeyPackageCapabilityVersion,
		"compatibleKeyPackages": available, "durableMessageRefsVersion": 1, "durableCommitRefsVersion": 1,
		"targetedKeyPackageClaimsVersion": 1,
	})
}

func (cs *ChatServer) handleMLSKeyPackageInventory(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSKeyPackageInventory, []string{"deviceId", "lease"})
	if !ok {
		return
	}
	owner, valid := parseMLSLease(dataMap, auth.UserID)
	if !valid {
		emitMLSResult(socket, EventMLSKeyPackageInventory, false, "invalid_request", "Invalid device lease", nil)
		return
	}
	available, err := cs.mls.keyPackageInventory(owner)
	if emitMLSDeviceError(socket, EventMLSKeyPackageInventory, err) {
		return
	}
	if err != nil {
		log.Printf("[%s] Failed to load MLS KeyPackage inventory: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSKeyPackageInventory, false, "unavailable", "Unable to load KeyPackage inventory", nil)
		return
	}
	emitMLSResult(socket, EventMLSKeyPackageInventory, true, "ok", "", map[string]interface{}{
		"deviceId": owner.DeviceID, "keyPackageCapabilityVersion": mlsKeyPackageCapabilityVersion,
		"compatibleKeyPackages": available,
	})
}

func (cs *ChatServer) handleMLSUploadKeyPackages(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	claims := []string{"deviceId", "lease", "keyPackages"}
	if raw, ok := data.(map[string]interface{}); ok {
		if _, exists := raw["capabilityVersion"]; exists {
			claims = append(claims, "capabilityVersion")
		}
	}
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSUploadKeyPackages, claims)
	if !ok {
		return
	}
	owner, validLease := parseMLSLease(dataMap, auth.UserID)
	rawPackages, _ := dataMap["keyPackages"].([]interface{})
	capabilityVersion := int64(1)
	validVersion := true
	if raw, exists := dataMap["capabilityVersion"]; exists {
		capabilityVersion, validVersion = parseMLSEpoch(raw)
		validVersion = validVersion && capabilityVersion >= 1 && capabilityVersion <= mlsKeyPackageCapabilityVersion
	}
	if !validLease || !validVersion || len(rawPackages) == 0 || len(rawPackages) > maxMLSKeyPackageBatch {
		emitMLSResult(socket, EventMLSUploadKeyPackages, false, "invalid_request", "Invalid KeyPackage upload", nil)
		return
	}
	keyPackages := make([][]byte, 0, len(rawPackages))
	for _, raw := range rawPackages {
		encoded, _ := raw.(string)
		decoded, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(decoded) == 0 || len(decoded) > maxMLSKeyPackageBytes {
			emitMLSResult(socket, EventMLSUploadKeyPackages, false, "invalid_request", "Invalid KeyPackage", nil)
			return
		}
		keyPackages = append(keyPackages, decoded)
	}
	available, err := cs.mls.uploadKeyPackages(owner, keyPackages, capabilityVersion, time.Now().UnixMilli())
	if emitMLSDeviceError(socket, EventMLSUploadKeyPackages, err) {
		return
	}
	switch {
	case errors.Is(err, errMLSKeyPackageLimit):
		emitMLSResult(socket, EventMLSUploadKeyPackages, false, "too_many_keypackages", "Too many KeyPackages stored for this device", nil)
	case err != nil:
		log.Printf("[%s] ? Failed to persist KeyPackages: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSUploadKeyPackages, false, "persistence_failed", "Unable to confirm KeyPackage upload", nil)
	default:
		emitMLSResult(socket, EventMLSUploadKeyPackages, true, "ok", "", map[string]interface{}{"available": available, "capabilityVersion": capabilityVersion})
	}
}

// handleMLSClaimKeyPackages only serves a target who shares the group's room
// with the claimer, so KeyPackages cannot be drained by unrelated users.
func (cs *ChatServer) handleMLSClaimKeyPackages(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	claims := []string{"groupId", "targetUserId"}
	if raw, ok := data.(map[string]interface{}); ok {
		if _, exists := raw["minimumCapabilityVersion"]; exists {
			claims = append(claims, "minimumCapabilityVersion")
		}
		if _, exists := raw["deviceIds"]; exists {
			claims = append(claims, "deviceIds")
		}
	}
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSClaimKeyPackages, claims)
	if !ok {
		return
	}
	groupID := parseStringField(dataMap, "groupId")
	targetUserID := parseStringField(dataMap, "targetUserId")
	minimumVersion := int64(1)
	validVersion := true
	if raw, exists := dataMap["minimumCapabilityVersion"]; exists {
		minimumVersion, validVersion = parseMLSEpoch(raw)
		validVersion = validVersion && minimumVersion >= 1 && minimumVersion <= mlsKeyPackageCapabilityVersion
	}
	if !validMLSGroupID(groupID) || targetUserID == "" || !validVersion {
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "invalid_request", "Invalid KeyPackage claim", nil)
		return
	}
	var deviceIDs []string
	if raw, exists := dataMap["deviceIds"]; exists {
		values, valid := raw.([]interface{})
		if !valid || len(values) == 0 || len(values) > maxMLSManifestDevices {
			emitMLSResult(socket, EventMLSClaimKeyPackages, false, "invalid_request", "Invalid KeyPackage target devices", nil)
			return
		}
		deviceIDs = make([]string, 0, len(values))
		seen := make(map[string]bool, len(values))
		for _, value := range values {
			deviceID, valid := value.(string)
			if !valid || !mlsDeviceIDPattern.MatchString(deviceID) || seen[deviceID] {
				emitMLSResult(socket, EventMLSClaimKeyPackages, false, "invalid_request", "Invalid KeyPackage target devices", nil)
				return
			}
			seen[deviceID] = true
			deviceIDs = append(deviceIDs, deviceID)
		}
	}
	group, err := cs.mls.group(groupID)
	if errors.Is(err, errMLSUnknownGroup) {
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "unknown_group", "Unknown encrypted group", nil)
		return
	}
	if err != nil {
		log.Printf("[%s] ? Failed to load MLS group: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "unavailable", "Unable to load encrypted group", nil)
		return
	}
	_, isDM, claimerAllowed := cs.mlsRoomForUser(group.ServerRoomID, auth.UserID)
	_, _, targetAllowed := cs.mlsRoomForUser(group.ServerRoomID, targetUserID)
	if !claimerAllowed || !targetAllowed {
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "invalid_room", "User is not in this room", nil)
		return
	}
	if !isDM {
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "policy_pending", "Encrypted groups for shared rooms are not enabled yet", nil)
		return
	}
	claimed, missing, err := cs.mls.claimKeyPackages(targetUserID, minimumVersion, deviceIDs)
	if err != nil {
		log.Printf("[%s] ? Failed to claim KeyPackages: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSClaimKeyPackages, false, "persistence_failed", "Unable to confirm KeyPackage claim", nil)
		return
	}
	keyPackages := make([]map[string]interface{}, 0, len(claimed))
	for _, keyPackage := range claimed {
		keyPackages = append(keyPackages, map[string]interface{}{
			"deviceId": keyPackage.DeviceID, "keyPackage": base64.StdEncoding.EncodeToString(keyPackage.KeyPackage),
		})
	}
	emitMLSResult(socket, EventMLSClaimKeyPackages, true, "ok", "", map[string]interface{}{
		"targetUserId": targetUserID, "keyPackages": keyPackages, "missingDevices": missing, "minimumCapabilityVersion": minimumVersion,
		"targetedKeyPackageClaimsVersion": 1,
	})
}

// mlsVisibleGroup loads a group and applies the room visibility check for the
// requesting user. It emits the failure result itself.
func (cs *ChatServer) mlsVisibleGroup(socket wsrt.ServerSocket, event, groupID, userID string) (mlsGroup, bool) {
	group, err := cs.mls.group(groupID)
	if errors.Is(err, errMLSUnknownGroup) {
		emitMLSResult(socket, event, false, "unknown_group", "Unknown encrypted group", nil)
		return mlsGroup{}, false
	}
	if err != nil {
		log.Printf("[%s] ? Failed to load MLS group: %v", socket.ID(), err)
		emitMLSResult(socket, event, false, "unavailable", "Unable to load encrypted group", nil)
		return mlsGroup{}, false
	}
	if _, _, allowed := cs.mlsRoomForUser(group.ServerRoomID, userID); !allowed {
		emitMLSResult(socket, event, false, "invalid_room", "Unknown room", nil)
		return mlsGroup{}, false
	}
	return group, true
}

func (cs *ChatServer) handleMLSFetch(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSFetch, nil)
	if !ok {
		return
	}
	groupID := parseStringField(dataMap, "groupId")
	afterSeq, validSeq := parseMLSEpoch(dataMap["afterSeq"])
	if !validMLSGroupID(groupID) || !validSeq {
		emitMLSResult(socket, EventMLSFetch, false, "invalid_request", "Invalid fetch", nil)
		return
	}
	if _, visible := cs.mlsVisibleGroup(socket, EventMLSFetch, groupID, auth.UserID); !visible {
		return
	}
	result, err := cs.mls.fetchEntries(groupID, afterSeq)
	if err != nil {
		log.Printf("[%s] ? Failed to fetch MLS log: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSFetch, false, "unavailable", "Unable to load encrypted messages", nil)
		return
	}
	entries := make([]map[string]interface{}, 0, len(result.Entries))
	for _, entry := range result.Entries {
		entries = append(entries, mlsEntryWire(entry))
	}
	emitMLSResult(socket, EventMLSFetch, true, "ok", "", map[string]interface{}{
		"groupId": groupID, "entries": entries, "hasMore": result.HasMore,
		"currentEpoch": result.CurrentEpoch, "lastSeq": result.LastSeq, "firstSeq": result.FirstSeq,
	})
}

func (cs *ChatServer) handleMLSFetchWelcomes(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSFetchWelcomes, nil)
	if !ok {
		return
	}
	deviceID := parseStringField(dataMap, "deviceId")
	if !mlsDeviceIDPattern.MatchString(deviceID) {
		emitMLSResult(socket, EventMLSFetchWelcomes, false, "invalid_request", "Invalid device", nil)
		return
	}
	pending, err := cs.mls.pendingWelcomes(auth.UserID, deviceID)
	if err != nil {
		log.Printf("[%s] ? Failed to load MLS Welcomes: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSFetchWelcomes, false, "unavailable", "Unable to load encrypted group invitations", nil)
		return
	}
	welcomes := make([]map[string]interface{}, 0, len(pending))
	for _, welcome := range pending {
		if _, _, visible := cs.mlsRoomForUser(welcome.ServerRoomID, auth.UserID); !visible {
			continue
		}
		welcomes = append(welcomes, map[string]interface{}{
			"groupId": welcome.GroupID, "roomId": welcome.ServerRoomID, "serverSeq": welcome.ServerSeq,
			"payload": base64.StdEncoding.EncodeToString(welcome.Payload),
		})
	}
	emitMLSResult(socket, EventMLSFetchWelcomes, true, "ok", "", map[string]interface{}{"deviceId": deviceID, "welcomes": welcomes})
}

func (cs *ChatServer) handleMLSAck(socket wsrt.ServerSocket, data interface{}, defaultNsp *wsrt.Namespace) {
	dataMap, auth, ok := cs.mlsVerified(socket, data, EventMLSAck, []string{"groupId", "deviceId", "lease", "seq"})
	if !ok {
		return
	}
	groupID := parseStringField(dataMap, "groupId")
	seq, validSeq := parseMLSEpoch(dataMap["seq"])
	device, validLease := parseMLSLease(dataMap, auth.UserID)
	if !validMLSGroupID(groupID) || !validSeq || !validLease {
		emitMLSResult(socket, EventMLSAck, false, "invalid_request", "Invalid acknowledgement", nil)
		return
	}
	if _, visible := cs.mlsVisibleGroup(socket, EventMLSAck, groupID, auth.UserID); !visible {
		return
	}
	delivered, err := cs.mls.ack(device, groupID, seq)
	if emitMLSDeviceError(socket, EventMLSAck, err) {
		return
	}
	switch {
	case errors.Is(err, errMLSUnknownGroup):
		emitMLSResult(socket, EventMLSAck, false, "unknown_group", "Unknown encrypted group", nil)
	case errors.Is(err, errMLSNotTracked):
		emitMLSResult(socket, EventMLSAck, false, "not_tracked", "Device has not joined this encrypted group", nil)
	case errors.Is(err, errMLSAckAhead):
		emitMLSResult(socket, EventMLSAck, false, "invalid_request", "Acknowledged message does not exist", nil)
	case err != nil:
		log.Printf("[%s] ? Failed to persist MLS cursor: %v", socket.ID(), err)
		emitMLSResult(socket, EventMLSAck, false, "persistence_failed", "Unable to confirm acknowledgement", nil)
	default:
		emitMLSResult(socket, EventMLSAck, true, "ok", "", map[string]interface{}{"groupId": groupID, "deliveredSeq": delivered})
	}
}
