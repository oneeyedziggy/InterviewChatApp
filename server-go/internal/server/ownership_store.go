package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrOwnerless       = errors.New("ownerless_state")
	ErrInvalidOwner    = errors.New("invalid_owner")
	ErrInvalidTransfer = errors.New("invalid_transfer")
)

type OwnershipEvent struct {
	ID             string   `json:"id"`
	Action         string   `json:"action"`
	Scope          string   `json:"scope"`
	ServerID       string   `json:"serverId"`
	RoomID         string   `json:"roomId,omitempty"`
	ActorID        string   `json:"actorId"`
	PreviousOwners []string `json:"previousOwners"`
	NewOwners      []string `json:"newOwners"`
	Timestamp      int64    `json:"timestamp"`
}

const ownershipSchema = `
CREATE TABLE IF NOT EXISTS server_owners (
	server_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	granted_at INTEGER NOT NULL,
	PRIMARY KEY(server_id, user_id)
);
CREATE TABLE IF NOT EXISTS room_owners (
	room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	explicit_owner INTEGER NOT NULL DEFAULT 1,
	granted_at INTEGER NOT NULL,
	PRIMARY KEY(room_id, user_id)
);
CREATE TABLE IF NOT EXISTS ownership_events (
	event_id TEXT NOT NULL PRIMARY KEY,
	action TEXT NOT NULL,
	scope TEXT NOT NULL,
	server_id TEXT NOT NULL,
	room_id TEXT NOT NULL DEFAULT '',
	actor_id TEXT NOT NULL,
	previous_owners_json TEXT NOT NULL,
	new_owners_json TEXT NOT NULL,
	timestamp INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ownership_notification_outbox (
	notification_id TEXT NOT NULL PRIMARY KEY,
	event_id TEXT NOT NULL REFERENCES ownership_events(event_id) ON DELETE CASCADE,
	recipient_id TEXT NOT NULL,
	delivered INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ownership_notifications_recipient
ON ownership_notification_outbox(recipient_id, delivered, created_at);
CREATE TABLE IF NOT EXISTS permanent_room_members (
	room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	granted_at INTEGER NOT NULL,
	PRIMARY KEY(room_id, user_id)
);
`

func ownershipNotificationID(eventID, recipientID string) string {
	digest := sha256.Sum256([]byte(eventID + "\x00" + recipientID))
	return hex.EncodeToString(digest[:])
}

func normalizedOwnerIDs(ids []string) []string {
	seen := make(map[string]bool)
	result := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id != "" && !seen[id] {
			seen[id] = true
			result = append(result, id)
		}
	}
	sort.Strings(result)
	return result
}

func ownersJSON(ids []string) (string, error) {
	value, err := json.Marshal(normalizedOwnerIDs(ids))
	if err != nil {
		return "", err
	}
	return string(value), nil
}

func (s *SQLiteStore) recordOwnershipEventTx(tx *sql.Tx, event OwnershipEvent) error {
	previousJSON, err := ownersJSON(event.PreviousOwners)
	if err != nil {
		return err
	}
	newJSON, err := ownersJSON(event.NewOwners)
	if err != nil {
		return err
	}
	if event.ID == "" {
		event.ID = uuid.NewString()
	}
	if event.Timestamp <= 0 {
		event.Timestamp = time.Now().UnixMilli()
	}
	_, err = tx.Exec(`INSERT INTO ownership_events(event_id,action,scope,server_id,room_id,actor_id,previous_owners_json,new_owners_json,timestamp)
		VALUES(?,?,?,?,?,?,?,?,?)`,
		event.ID, event.Action, event.Scope, event.ServerID, event.RoomID, event.ActorID, previousJSON, newJSON, event.Timestamp)
	return err
}

func (s *SQLiteStore) ServerOwners(serverID string) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT user_id FROM server_owners WHERE server_id=?`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	ids = normalizedOwnerIDs(ids)
	if len(ids) == 0 {
		return nil, ErrOwnerless
	}
	return ids, nil
}

func (s *SQLiteStore) ExplicitRoomOwners(roomID string) ([]string, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT user_id FROM room_owners WHERE room_id=? AND explicit_owner=1`, roomID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, false, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	ids = normalizedOwnerIDs(ids)
	return ids, len(ids) > 0, nil
}

func (s *SQLiteStore) EffectiveRoomOwners(serverID, roomID string) ([]string, error) {
	explicit, _, err := s.ExplicitRoomOwners(roomID)
	if err != nil {
		return nil, err
	}
	if len(explicit) > 0 {
		return explicit, nil
	}
	return s.ServerOwners(serverID)
}

func (s *SQLiteStore) OwnershipEvents(limit int) ([]OwnershipEvent, error) {
	if limit <= 0 {
		limit = 100
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT event_id,action,scope,server_id,room_id,actor_id,previous_owners_json,new_owners_json,timestamp
		FROM ownership_events ORDER BY timestamp DESC, event_id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var events []OwnershipEvent
	for rows.Next() {
		var event OwnershipEvent
		var previousJSON, newJSON string
		if err := rows.Scan(&event.ID, &event.Action, &event.Scope, &event.ServerID, &event.RoomID, &event.ActorID, &previousJSON, &newJSON, &event.Timestamp); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(previousJSON), &event.PreviousOwners)
		_ = json.Unmarshal([]byte(newJSON), &event.NewOwners)
		events = append(events, event)
	}
	return events, rows.Err()
}

func (s *SQLiteStore) queueOwnershipNotificationsTx(tx *sql.Tx, event OwnershipEvent) error {
	recipients := append([]string{}, event.NewOwners...)
	recipients = append(recipients, event.PreviousOwners...)
	recipients = normalizedOwnerIDs(recipients)
	now := time.Now().UnixMilli()
	for _, recipient := range recipients {
		if recipient == "" || recipient == event.ActorID {
			continue
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO ownership_notification_outbox(notification_id,event_id,recipient_id,delivered,created_at)
			VALUES(?,?,?,0,?)`, ownershipNotificationID(event.ID, recipient), event.ID, recipient, now); err != nil {
			return err
		}
	}
	return nil
}

func (s *SQLiteStore) AddServerOwner(serverID, actorID, targetID string) (OwnershipEvent, error) {
	return s.mutateServerOwner(serverID, actorID, targetID, "add")
}

func (s *SQLiteStore) TransferServerOwner(serverID, actorID, targetID string) (OwnershipEvent, error) {
	return s.mutateServerOwner(serverID, actorID, targetID, "transfer")
}

func (s *SQLiteStore) RelinquishServerOwner(serverID, actorID string) (OwnershipEvent, error) {
	return s.mutateServerOwner(serverID, actorID, "", "relinquish")
}

func (s *SQLiteStore) mutateServerOwner(serverID, actorID, targetID, action string) (OwnershipEvent, error) {
	serverID, actorID, targetID = strings.TrimSpace(serverID), strings.TrimSpace(actorID), strings.TrimSpace(targetID)
	if serverID == "" || actorID == "" {
		return OwnershipEvent{}, ErrInvalidOwner
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return OwnershipEvent{}, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(ownershipSchema); err != nil {
		return OwnershipEvent{}, err
	}
	rows, err := tx.Query(`SELECT user_id FROM server_owners WHERE server_id=?`, serverID)
	if err != nil {
		return OwnershipEvent{}, err
	}
	var previous []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return OwnershipEvent{}, err
		}
		previous = append(previous, id)
	}
	if err := rows.Close(); err != nil {
		return OwnershipEvent{}, err
	}
	previous = normalizedOwnerIDs(previous)
	if len(previous) == 0 {
		return OwnershipEvent{}, ErrOwnerless
	}
	actorIsOwner := false
	for _, id := range previous {
		if id == actorID {
			actorIsOwner = true
		}
	}
	if !actorIsOwner {
		return OwnershipEvent{}, ErrInvalidOwner
	}
	newOwners := append([]string{}, previous...)
	switch action {
	case "add":
		if targetID == "" {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM users WHERE user_id=? AND COALESCE(public_key,'')<>'')`, targetID).Scan(&exists); err != nil {
			return OwnershipEvent{}, err
		}
		if !exists {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		newOwners = append(newOwners, targetID)
	case "transfer":
		if targetID == "" {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM users WHERE user_id=? AND COALESCE(public_key,'')<>'')`, targetID).Scan(&exists); err != nil {
			return OwnershipEvent{}, err
		}
		if !exists {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		replaced := make([]string, 0, len(newOwners))
		for _, id := range newOwners {
			if id != actorID {
				replaced = append(replaced, id)
			}
		}
		replaced = append(replaced, targetID)
		newOwners = replaced
	case "relinquish":
		if len(previous) <= 1 {
			return OwnershipEvent{}, ErrOwnerless
		}
		filtered := make([]string, 0, len(newOwners)-1)
		for _, id := range newOwners {
			if id != actorID {
				filtered = append(filtered, id)
			}
		}
		newOwners = filtered
	default:
		return OwnershipEvent{}, ErrInvalidTransfer
	}
	newOwners = normalizedOwnerIDs(newOwners)
	if len(newOwners) == 0 {
		return OwnershipEvent{}, ErrOwnerless
	}
	if action == "add" {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO server_owners(server_id,user_id,granted_at) VALUES(?,?,?)`, serverID, targetID, time.Now().UnixMilli()); err != nil {
			return OwnershipEvent{}, err
		}
	} else {
		if _, err := tx.Exec(`DELETE FROM server_owners WHERE server_id=? AND user_id=?`, serverID, actorID); err != nil {
			return OwnershipEvent{}, err
		}
		if action == "transfer" {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO server_owners(server_id,user_id,granted_at) VALUES(?,?,?)`, serverID, targetID, time.Now().UnixMilli()); err != nil {
				return OwnershipEvent{}, err
			}
		}
	}
	event := OwnershipEvent{Action: action, Scope: "server", ServerID: serverID, ActorID: actorID, PreviousOwners: previous, NewOwners: newOwners}
	event.ID = uuid.NewString()
	if err := s.recordOwnershipEventTx(tx, event); err != nil {
		return OwnershipEvent{}, err
	}
	if err := s.queueOwnershipNotificationsTx(tx, event); err != nil {
		return OwnershipEvent{}, err
	}
	if err := tx.Commit(); err != nil {
		return OwnershipEvent{}, fmt.Errorf("commit room ownership mutation: %w", err)
	}
	return event, nil
}

func (s *SQLiteStore) AddRoomOwner(serverID, roomID, actorID, targetID string) (OwnershipEvent, error) {
	return s.mutateRoomOwner(serverID, roomID, actorID, targetID, "add")
}

func (s *SQLiteStore) TransferRoomOwner(serverID, roomID, actorID, targetID string) (OwnershipEvent, error) {
	return s.mutateRoomOwner(serverID, roomID, actorID, targetID, "transfer")
}

func (s *SQLiteStore) RelinquishRoomOwner(serverID, roomID, actorID string) (OwnershipEvent, error) {
	return s.mutateRoomOwner(serverID, roomID, actorID, "", "relinquish")
}

func (s *SQLiteStore) mutateRoomOwner(serverID, roomID, actorID, targetID, action string) (OwnershipEvent, error) {
	serverID, roomID, actorID, targetID = strings.TrimSpace(serverID), strings.TrimSpace(roomID), strings.TrimSpace(actorID), strings.TrimSpace(targetID)
	if serverID == "" || roomID == "" || actorID == "" {
		return OwnershipEvent{}, ErrInvalidOwner
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return OwnershipEvent{}, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(ownershipSchema); err != nil {
		return OwnershipEvent{}, err
	}
	previous, explicit, err := s.explicitRoomOwnersTx(tx, roomID)
	if err != nil {
		return OwnershipEvent{}, err
	}
	if !explicit {
		previous, err = s.serverOwnersTx(tx, serverID)
		if err != nil {
			return OwnershipEvent{}, err
		}
	}
	actorIsOwner := false
	for _, id := range previous {
		if id == actorID {
			actorIsOwner = true
		}
	}
	if !actorIsOwner {
		return OwnershipEvent{}, ErrInvalidOwner
	}
	newOwners := append([]string{}, previous...)
	switch action {
	case "add":
		if targetID == "" {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM users WHERE user_id=? AND COALESCE(public_key,'')<>'')`, targetID).Scan(&exists); err != nil {
			return OwnershipEvent{}, err
		}
		if !exists {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		newOwners = append(newOwners, targetID)
	case "transfer":
		if targetID == "" {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM users WHERE user_id=? AND COALESCE(public_key,'')<>'')`, targetID).Scan(&exists); err != nil {
			return OwnershipEvent{}, err
		}
		if !exists {
			return OwnershipEvent{}, ErrInvalidTransfer
		}
		replaced := make([]string, 0, len(newOwners))
		for _, id := range previous {
			if id != actorID {
				replaced = append(replaced, id)
			}
		}
		replaced = append(replaced, targetID)
		newOwners = replaced
	case "relinquish":
		filtered := make([]string, 0, len(previous)-1)
		for _, id := range previous {
			if id != actorID {
				filtered = append(filtered, id)
			}
		}
		newOwners = filtered
	default:
		return OwnershipEvent{}, ErrInvalidTransfer
	}
	newOwners = normalizedOwnerIDs(newOwners)
	if len(newOwners) == 0 {
		serverOwners, err := s.serverOwnersTx(tx, serverID)
		if err != nil {
			return OwnershipEvent{}, err
		}
		newOwners = serverOwners
		if len(newOwners) == 0 {
			return OwnershipEvent{}, ErrOwnerless
		}
		if _, err := tx.Exec(`DELETE FROM room_owners WHERE room_id=?`, roomID); err != nil {
			return OwnershipEvent{}, fmt.Errorf("clear inherited room owners: %w", err)
		}
	} else {
		for _, id := range previous {
			if !containsOwner(newOwners, id) {
				if _, err := tx.Exec(`DELETE FROM room_owners WHERE room_id=? AND user_id=?`, roomID, id); err != nil {
					return OwnershipEvent{}, fmt.Errorf("remove prior room owner: %w", err)
				}
			}
		}
		for _, id := range newOwners {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO room_owners(room_id,user_id,explicit_owner,granted_at) VALUES(?,?,1,?)`, roomID, id, time.Now().UnixMilli()); err != nil {
				return OwnershipEvent{}, fmt.Errorf("persist explicit room owner: %w", err)
			}
		}
	}
	if action == "add" || action == "transfer" {
		if targetID != "" {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO permanent_room_members(room_id,user_id,granted_at) VALUES(?,?,?)`, roomID, targetID, time.Now().UnixMilli()); err != nil {
				return OwnershipEvent{}, fmt.Errorf("persist permanent room membership: %w", err)
			}
		}
	}
	event := OwnershipEvent{Action: action, Scope: "room", ServerID: serverID, RoomID: roomID, ActorID: actorID, PreviousOwners: previous, NewOwners: newOwners}
	event.ID = uuid.NewString()
	if err := s.recordOwnershipEventTx(tx, event); err != nil {
		return OwnershipEvent{}, fmt.Errorf("record room ownership event: %w", err)
	}
	if err := s.queueOwnershipNotificationsTx(tx, event); err != nil {
		return OwnershipEvent{}, fmt.Errorf("queue room ownership notification: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return OwnershipEvent{}, fmt.Errorf("commit room ownership mutation: %w", err)
	}
	return event, nil
}

func containsOwner(ids []string, target string) bool {
	for _, id := range ids {
		if id == target {
			return true
		}
	}
	return false
}

func (s *SQLiteStore) explicitRoomOwnersTx(tx *sql.Tx, roomID string) ([]string, bool, error) {
	rows, err := tx.Query(`SELECT user_id FROM room_owners WHERE room_id=? AND explicit_owner=1`, roomID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, false, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	ids = normalizedOwnerIDs(ids)
	return ids, len(ids) > 0, nil
}

func (s *SQLiteStore) serverOwnersTx(tx *sql.Tx, serverID string) ([]string, error) {
	rows, err := tx.Query(`SELECT user_id FROM server_owners WHERE server_id=?`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	ids = normalizedOwnerIDs(ids)
	if len(ids) == 0 {
		return nil, ErrOwnerless
	}
	return ids, nil
}

type OwnershipNotification struct {
	ID        string `json:"id"`
	EventID   string `json:"eventId"`
	Recipient string `json:"recipientId"`
	Delivered bool   `json:"delivered"`
}

func (s *SQLiteStore) PendingOwnershipNotifications(userID string) ([]OwnershipNotification, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, ErrInvalidOwner
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT notification_id,event_id,delivered
		FROM ownership_notification_outbox WHERE recipient_id=? AND delivered=0
		ORDER BY created_at, notification_id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var notifications []OwnershipNotification
	for rows.Next() {
		var notification OwnershipNotification
		var delivered int
		if err := rows.Scan(&notification.ID, &notification.EventID, &delivered); err != nil {
			return nil, err
		}
		notification.Recipient = userID
		notification.Delivered = delivered != 0
		notifications = append(notifications, notification)
	}
	return notifications, rows.Err()
}

func (s *SQLiteStore) AcknowledgeOwnershipNotification(notificationID string) error {
	notificationID = strings.TrimSpace(notificationID)
	if notificationID == "" {
		return ErrInvalidOwner
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE ownership_notification_outbox SET delivered=1 WHERE notification_id=?`, notificationID)
	return err
}

func (s *SQLiteStore) PrepareAccountDeletion(serverID, userID string) error {
	serverID, userID = strings.TrimSpace(serverID), strings.TrimSpace(userID)
	if serverID == "" || userID == "" {
		return ErrInvalidOwner
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	previous, err := s.serverOwnersTx(tx, serverID)
	if err != nil {
		return err
	}
	isServerOwner := containsOwner(previous, userID)
	if isServerOwner && len(previous) <= 1 {
		return ErrOwnerless
	}
	if isServerOwner {
		if _, err := tx.Exec(`DELETE FROM server_owners WHERE server_id=? AND user_id=?`, serverID, userID); err != nil {
			return err
		}
	}
	rows, err := tx.Query(`SELECT DISTINCT room_id FROM room_owners WHERE user_id=?`, userID)
	if err != nil {
		return err
	}
	var roomIDs []string
	for rows.Next() {
		var roomID string
		if err := rows.Scan(&roomID); err != nil {
			rows.Close()
			return err
		}
		roomIDs = append(roomIDs, roomID)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	for _, roomID := range roomIDs {
		explicit, _, err := s.explicitRoomOwnersTx(tx, roomID)
		if err != nil {
			return err
		}
		if len(explicit) <= 1 {
			if _, err := tx.Exec(`DELETE FROM room_owners WHERE room_id=?`, roomID); err != nil {
				return err
			}
		} else {
			if _, err := tx.Exec(`DELETE FROM room_owners WHERE room_id=? AND user_id=?`, roomID, userID); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}
