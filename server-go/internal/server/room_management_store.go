package server

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var errRoomNameTaken = errors.New("room name is already in use")

func (s *SQLiteStore) RenameRegularRoom(roomID, ciphertext, nameHash string, expectedUpdatedAt, updatedAt int64) error {
	if roomID == "" || strings.HasPrefix(roomID, "@dmid:") || !validCategoryCiphertext(ciphertext) ||
		!pluginDigestPattern.MatchString(nameHash) || updatedAt <= expectedUpdatedAt {
		return errInvalidRoom
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin room rename: %w", err)
	}
	defer tx.Rollback()
	var current int64
	if err := tx.QueryRow(`SELECT directory_updated_at FROM rooms WHERE room_id = ? AND EXISTS
		(SELECT 1 FROM room_category_assignments WHERE room_id = ?)`, roomID, roomID).Scan(&current); errors.Is(err, sql.ErrNoRows) {
		return errInvalidRoom
	} else if err != nil {
		return fmt.Errorf("read room metadata: %w", err)
	}
	if current != expectedUpdatedAt {
		return errStaleOrganization
	}
	var duplicate bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM rooms WHERE room_name_hash = ? AND room_id <> ?)`,
		nameHash, roomID).Scan(&duplicate); err != nil {
		return fmt.Errorf("check room name: %w", err)
	}
	if duplicate {
		return errRoomNameTaken
	}
	if _, err := tx.Exec(`UPDATE rooms SET room_name_ciphertext = ?, room_name_hash = ?, directory_updated_at = ?
		WHERE room_id = ?`, ciphertext, nameHash, updatedAt, roomID); err != nil {
		return fmt.Errorf("rename room: %w", err)
	}
	return tx.Commit()
}

func (s *SQLiteStore) DeleteRegularRoom(roomID string, expectedRevision int64) (RoomOrganization, error) {
	if roomID == "" || strings.HasPrefix(roomID, "@dmid:") {
		return RoomOrganization{}, errInvalidRoom
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin room deletion: %w", err)
	}
	defer tx.Rollback()
	if err := checkOrganizationRevision(tx, expectedRevision); err != nil {
		return RoomOrganization{}, err
	}
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM room_category_assignments WHERE room_id = ?)`, roomID).Scan(&exists); err != nil {
		return RoomOrganization{}, fmt.Errorf("check room: %w", err)
	}
	if !exists {
		return RoomOrganization{}, errInvalidRoom
	}
	if _, err := tx.Exec(pluginSchema + moduleEventSchema + mlsSchema); err != nil {
		return RoomOrganization{}, fmt.Errorf("initialize room feature tables: %w", err)
	}
	if _, err := tx.Exec(`INSERT INTO deleted_rooms(room_id, room_key) SELECT room_id, room_key FROM rooms WHERE room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("record room deletion: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM room_displays WHERE room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("remove room display: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM plugin_events WHERE room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("remove room plugin events: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM mls_groups WHERE server_room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("remove room MLS history: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM access_grant_requests WHERE original_room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("remove room access requests: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM rooms WHERE room_id = ?`, roomID); err != nil {
		return RoomOrganization{}, fmt.Errorf("delete room: %w", err)
	}
	if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
		return RoomOrganization{}, fmt.Errorf("advance room organization revision: %w", err)
	}
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit room deletion: %w", err)
	}
	return organization, nil
}
