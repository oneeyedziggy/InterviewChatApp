package server

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
)

type RoomCategory struct {
	ID                 string   `json:"id"`
	LabelCiphertext    string   `json:"labelCiphertext,omitempty"`
	DirectoryUpdatedAt int64    `json:"directoryUpdatedAt"`
	RoomIDs            []string `json:"roomIds"`
}

type RoomOrganization struct {
	DefaultCategoryID string         `json:"defaultCategoryId"`
	Revision          int64          `json:"revision"`
	Categories        []RoomCategory `json:"categories"`
}

type RegularRoomCreation struct {
	RoomID             string
	NameHash           string
	NameCiphertext     string
	DirectoryUpdatedAt int64
	CategoryID         string
	ExpectedRevision   *int64
	Display            *RoomDisplay
	CreatorUserID      string
	ServerID           string
}

var (
	errStaleOrganization = errors.New("stale room organization revision")
	errInvalidCategory   = errors.New("invalid room category")
	errInvalidRoom       = errors.New("invalid regular room")
	errRoomDisplay       = errors.New("room display persistence failed")
)

func validCategoryCiphertext(value string) bool {
	if len(value) == 0 || len(value) > maxIdentityCiphertextBytes {
		return false
	}
	var envelope struct {
		Version      string            `json:"version"`
		IV           string            `json:"iv"`
		Ciphertext   string            `json:"ciphertext"`
		KeyEnvelopes map[string]string `json:"keyEnvelopes"`
	}
	decoder := json.NewDecoder(strings.NewReader(value))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&envelope); err != nil || envelope.Version != "msg-v2" || len(envelope.KeyEnvelopes) == 0 {
		return false
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return false
	}
	iv, ivErr := base64.StdEncoding.DecodeString(envelope.IV)
	body, bodyErr := base64.StdEncoding.DecodeString(envelope.Ciphertext)
	if ivErr != nil || bodyErr != nil || len(iv) != 12 || len(body) < 16 {
		return false
	}
	for _, wrapped := range envelope.KeyEnvelopes {
		if !strings.HasPrefix(wrapped, "-----BEGIN PGP MESSAGE-----") {
			return false
		}
	}
	return true
}

func checkOrganizationRevision(tx *sql.Tx, expected int64) error {
	var revision int64
	if err := tx.QueryRow(`SELECT revision FROM room_organization WHERE id = 1`).Scan(&revision); err != nil {
		return fmt.Errorf("read room organization revision: %w", err)
	}
	if revision != expected {
		return errStaleOrganization
	}
	return nil
}

func (s *SQLiteStore) CreateRoomCategory(ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, string, error) {
	if !validCategoryCiphertext(ciphertext) || updatedAt <= 0 {
		return RoomOrganization{}, "", errInvalidCategory
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, "", fmt.Errorf("begin category creation: %w", err)
	}
	defer tx.Rollback()
	if err := checkOrganizationRevision(tx, expectedRevision); err != nil {
		return RoomOrganization{}, "", err
	}
	id := uuid.NewString()
	if _, err := tx.Exec(`
		INSERT INTO room_categories(category_id, label_ciphertext, directory_updated_at, category_order)
		VALUES (?, ?, ?, COALESCE((SELECT MAX(category_order) + 1 FROM room_categories), 0))
	`, id, ciphertext, updatedAt); err != nil {
		return RoomOrganization{}, "", fmt.Errorf("create room category: %w", err)
	}
	if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
		return RoomOrganization{}, "", fmt.Errorf("advance room organization revision: %w", err)
	}
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, "", err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, "", fmt.Errorf("commit category creation: %w", err)
	}
	return organization, id, nil
}

func (s *SQLiteStore) MoveRoomCategory(roomID, categoryID string, expectedRevision int64) (RoomOrganization, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin room move: %w", err)
	}
	defer tx.Rollback()
	if err := checkOrganizationRevision(tx, expectedRevision); err != nil {
		return RoomOrganization{}, err
	}
	var targetExists bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM room_categories WHERE category_id = ?)`, categoryID).Scan(&targetExists); err != nil {
		return RoomOrganization{}, fmt.Errorf("check target category: %w", err)
	}
	if !targetExists {
		return RoomOrganization{}, errInvalidCategory
	}
	var currentCategory string
	if err := tx.QueryRow(`SELECT category_id FROM room_category_assignments WHERE room_id = ?`, roomID).Scan(&currentCategory); errors.Is(err, sql.ErrNoRows) {
		return RoomOrganization{}, errInvalidRoom
	} else if err != nil {
		return RoomOrganization{}, fmt.Errorf("check room category: %w", err)
	}
	if currentCategory != categoryID {
		if _, err := tx.Exec(`
			UPDATE room_category_assignments SET category_id = ?, room_order =
				COALESCE((SELECT MAX(room_order) + 1 FROM room_category_assignments WHERE category_id = ?), 0)
			WHERE room_id = ?
		`, categoryID, categoryID, roomID); err != nil {
			return RoomOrganization{}, fmt.Errorf("move room category: %w", err)
		}
		if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
			return RoomOrganization{}, fmt.Errorf("advance room organization revision: %w", err)
		}
	}
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit room move: %w", err)
	}
	return organization, nil
}

func (s *SQLiteStore) CreateRegularRoom(room RegularRoomCreation) (RoomOrganization, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin regular room creation: %w", err)
	}
	defer tx.Rollback()
	if room.ExpectedRevision != nil {
		if err := checkOrganizationRevision(tx, *room.ExpectedRevision); err != nil {
			return RoomOrganization{}, err
		}
	}
	if room.RoomID == "" || room.NameHash == "" || room.NameCiphertext == "" || room.DirectoryUpdatedAt <= 0 {
		return RoomOrganization{}, errInvalidRoom
	}
	var duplicate bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM rooms WHERE room_name_hash = ?)`, room.NameHash).Scan(&duplicate); err != nil {
		return RoomOrganization{}, fmt.Errorf("check new room name: %w", err)
	}
	if duplicate {
		return RoomOrganization{}, errRoomNameTaken
	}
	if _, err := tx.Exec(`
		INSERT INTO rooms(room_id, room_key, room_name_hash, room_name_ciphertext, directory_updated_at, room_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, COALESCE((SELECT MAX(room_order) + 1 FROM rooms), 0), ?, ?)
	`, room.RoomID, room.RoomID, room.NameHash, room.NameCiphertext, room.DirectoryUpdatedAt, time.Now().Unix(), time.Now().Unix()); err != nil {
		return RoomOrganization{}, fmt.Errorf("create regular room: %w", err)
	}
	if err := assignRoomCategory(tx, room.RoomID, room.RoomID, true, room.CategoryID); err != nil {
		return RoomOrganization{}, err
	}
	if room.Display != nil {
		if room.Display.RoomID != room.RoomID {
			return RoomOrganization{}, fmt.Errorf("%w: room identity mismatch", errRoomDisplay)
		}
		if err := saveRoomDisplay(tx, *room.Display); err != nil {
			return RoomOrganization{}, fmt.Errorf("%w: %v", errRoomDisplay, err)
		}
	}
	if room.CreatorUserID != "" {
		if _, err := tx.Exec(`INSERT INTO room_owners(room_id,user_id,explicit_owner,granted_at) VALUES(?,?,1,?)`,
			room.RoomID, room.CreatorUserID, time.Now().UnixMilli()); err != nil {
			return RoomOrganization{}, fmt.Errorf("create room owner: %w", err)
		}
		eventID := uuid.NewString()
		previousJSON, _ := ownersJSON(nil)
		newJSON, _ := ownersJSON([]string{room.CreatorUserID})
		serverID := room.ServerID
		if serverID == "" {
			serverID = "default"
		}
		if _, err := tx.Exec(`INSERT INTO ownership_events(event_id,action,scope,server_id,room_id,actor_id,previous_owners_json,new_owners_json,timestamp)
			VALUES(?,?,?,?,?,?,?,?,?)`, eventID, "bootstrap", "room", serverID, room.RoomID, room.CreatorUserID, previousJSON, newJSON, time.Now().UnixMilli()); err != nil {
			return RoomOrganization{}, fmt.Errorf("record room ownership: %w", err)
		}
	}
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit regular room creation: %w", err)
	}
	return organization, nil
}

func (s *SQLiteStore) RefreshCategoryCiphertext(categoryID, ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, error) {
	if !validCategoryCiphertext(ciphertext) || updatedAt <= 0 {
		return RoomOrganization{}, errInvalidCategory
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin category directory refresh: %w", err)
	}
	defer tx.Rollback()
	if err := checkOrganizationRevision(tx, expectedRevision); err != nil {
		return RoomOrganization{}, err
	}
	result, err := tx.Exec(`
		UPDATE room_categories SET label_ciphertext = ?
		WHERE category_id = ? AND label_ciphertext IS NOT NULL AND directory_updated_at = ?
	`, ciphertext, categoryID, updatedAt)
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("refresh category directory: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("check category directory refresh: %w", err)
	}
	if changed != 1 {
		return RoomOrganization{}, errInvalidCategory
	}
	if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
		return RoomOrganization{}, fmt.Errorf("advance room organization revision: %w", err)
	}
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit category directory refresh: %w", err)
	}
	return organization, nil
}

func (s *SQLiteStore) changeRoomOrganization(expectedRevision int64, change func(*sql.Tx, RoomOrganization) (bool, error)) (RoomOrganization, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin organization change: %w", err)
	}
	defer tx.Rollback()
	if err := checkOrganizationRevision(tx, expectedRevision); err != nil {
		return RoomOrganization{}, err
	}
	current, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	changed, err := change(tx, current)
	if err != nil {
		return RoomOrganization{}, err
	}
	if changed {
		if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
			return RoomOrganization{}, fmt.Errorf("advance room organization revision: %w", err)
		}
	}
	result, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit organization change: %w", err)
	}
	return result, nil
}

func (s *SQLiteStore) RenameRoomCategory(categoryID, ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, error) {
	if categoryID == "" || !validCategoryCiphertext(ciphertext) || updatedAt <= 0 {
		return RoomOrganization{}, errInvalidCategory
	}
	return s.changeRoomOrganization(expectedRevision, func(tx *sql.Tx, current RoomOrganization) (bool, error) {
		for _, category := range current.Categories {
			if category.ID == categoryID {
				if updatedAt <= category.DirectoryUpdatedAt {
					return false, errInvalidCategory
				}
				_, err := tx.Exec(`UPDATE room_categories SET label_ciphertext = ?, directory_updated_at = ? WHERE category_id = ?`, ciphertext, updatedAt, categoryID)
				if err != nil {
					return false, fmt.Errorf("rename category: %w", err)
				}
				return true, nil
			}
		}
		return false, errInvalidCategory
	})
}

func (s *SQLiteStore) DeleteRoomCategory(categoryID, destinationID string, expectedRevision int64) (RoomOrganization, error) {
	if categoryID == "" || destinationID == "" || categoryID == destinationID {
		return RoomOrganization{}, errInvalidCategory
	}
	return s.changeRoomOrganization(expectedRevision, func(tx *sql.Tx, current RoomOrganization) (bool, error) {
		var source *RoomCategory
		var destinationExists bool
		for i := range current.Categories {
			if current.Categories[i].ID == categoryID {
				source = &current.Categories[i]
			}
			if current.Categories[i].ID == destinationID {
				destinationExists = true
			}
		}
		if source == nil || !destinationExists {
			return false, errInvalidCategory
		}
		var lastOrder int64
		if err := tx.QueryRow(`SELECT COALESCE(MAX(room_order), -1) FROM room_category_assignments WHERE category_id = ?`, destinationID).Scan(&lastOrder); err != nil {
			return false, fmt.Errorf("read destination room order: %w", err)
		}
		for _, roomID := range source.RoomIDs {
			lastOrder++
			if _, err := tx.Exec(`UPDATE room_category_assignments SET category_id = ?, room_order = ? WHERE room_id = ?`, destinationID, lastOrder, roomID); err != nil {
				return false, fmt.Errorf("move category room: %w", err)
			}
		}
		if current.DefaultCategoryID == categoryID {
			if _, err := tx.Exec(`UPDATE room_organization SET default_category_id = ? WHERE id = 1`, destinationID); err != nil {
				return false, fmt.Errorf("change default category: %w", err)
			}
		}
		if _, err := tx.Exec(`DELETE FROM room_categories WHERE category_id = ?`, categoryID); err != nil {
			return false, fmt.Errorf("delete category: %w", err)
		}
		return true, nil
	})
}

func reorderedIDs(ids []string, itemID, beforeID string) ([]string, bool, error) {
	if itemID == "" {
		return nil, false, errInvalidCategory
	}
	found, beforeFound := false, beforeID == ""
	for _, id := range ids {
		found = found || id == itemID
		beforeFound = beforeFound || id == beforeID
	}
	if !found || !beforeFound {
		return nil, false, errInvalidCategory
	}
	if itemID == beforeID {
		return ids, false, nil
	}
	result := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == itemID {
			continue
		}
		if id == beforeID {
			result = append(result, itemID)
		}
		result = append(result, id)
	}
	if beforeID == "" {
		result = append(result, itemID)
	}
	for i := range ids {
		if ids[i] != result[i] {
			return result, true, nil
		}
	}
	return result, false, nil
}

func (s *SQLiteStore) ReorderRoomCategory(categoryID, beforeID string, expectedRevision int64) (RoomOrganization, error) {
	return s.changeRoomOrganization(expectedRevision, func(tx *sql.Tx, current RoomOrganization) (bool, error) {
		ids := make([]string, len(current.Categories))
		for i, category := range current.Categories {
			ids[i] = category.ID
		}
		ordered, changed, err := reorderedIDs(ids, categoryID, beforeID)
		if err != nil || !changed {
			return false, err
		}
		for i, id := range ordered {
			if _, err := tx.Exec(`UPDATE room_categories SET category_order = ? WHERE category_id = ?`, i, id); err != nil {
				return false, fmt.Errorf("reorder categories: %w", err)
			}
		}
		return true, nil
	})
}

func (s *SQLiteStore) ReorderCategoryRoom(categoryID, roomID, beforeID string, expectedRevision int64) (RoomOrganization, error) {
	return s.changeRoomOrganization(expectedRevision, func(tx *sql.Tx, current RoomOrganization) (bool, error) {
		var sourceID string
		for _, category := range current.Categories {
			for _, id := range category.RoomIDs {
				if id == roomID {
					sourceID = category.ID
					break
				}
			}
		}
		if sourceID == "" {
			return false, errInvalidRoom
		}
		for _, category := range current.Categories {
			if category.ID != categoryID {
				continue
			}
			ids := category.RoomIDs
			if sourceID != categoryID {
				if beforeID == roomID {
					return false, errInvalidRoom
				}
				ids = append(append([]string(nil), ids...), roomID)
			}
			ordered, changed, err := reorderedIDs(ids, roomID, beforeID)
			if err != nil {
				return false, errInvalidRoom
			}
			if sourceID != categoryID {
				if _, err := tx.Exec(`UPDATE room_category_assignments SET category_id = ? WHERE room_id = ?`, categoryID, roomID); err != nil {
					return false, fmt.Errorf("move room category: %w", err)
				}
				changed = true
			}
			if !changed {
				return false, nil
			}
			for i, id := range ordered {
				if _, err := tx.Exec(`UPDATE room_category_assignments SET room_order = ? WHERE room_id = ? AND category_id = ?`, i, id, categoryID); err != nil {
					return false, fmt.Errorf("reorder category rooms: %w", err)
				}
			}
			return true, nil
		}
		return false, errInvalidCategory
	})
}

const roomOrganizationSchema = `
CREATE TABLE IF NOT EXISTS room_categories (
	category_id TEXT NOT NULL PRIMARY KEY,
	label_ciphertext TEXT,
	directory_updated_at INTEGER NOT NULL DEFAULT 0,
	category_order INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_organization (
	id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
	default_category_id TEXT NOT NULL REFERENCES room_categories(category_id),
	revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE IF NOT EXISTS room_category_assignments (
	room_id TEXT NOT NULL PRIMARY KEY REFERENCES rooms(room_id) ON DELETE CASCADE,
	category_id TEXT NOT NULL REFERENCES room_categories(category_id),
	room_order INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_category_order
ON room_category_assignments(category_id, room_order, room_id);
`

func (s *SQLiteStore) migrateRoomOrganization() error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin room organization migration: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.Exec(roomOrganizationSchema); err != nil {
		return fmt.Errorf("initialize room organization schema: %w", err)
	}
	var defaultID string
	err = tx.QueryRow(`SELECT default_category_id FROM room_organization WHERE id = 1`).Scan(&defaultID)
	if errors.Is(err, sql.ErrNoRows) {
		var count int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM room_categories`).Scan(&count); err != nil {
			return fmt.Errorf("inspect room categories: %w", err)
		}
		if count != 0 {
			return fmt.Errorf("room organization is missing its default category reference")
		}
		defaultID = uuid.NewString()
		if _, err := tx.Exec(`INSERT INTO room_categories(category_id, category_order) VALUES (?, 0)`, defaultID); err != nil {
			return fmt.Errorf("create default room category: %w", err)
		}
		if _, err := tx.Exec(`INSERT INTO room_organization(id, default_category_id) VALUES (1, ?)`, defaultID); err != nil {
			return fmt.Errorf("create room organization: %w", err)
		}
		rows, err := tx.Query(`SELECT room_id, room_key FROM rooms ORDER BY room_order, updated_at, room_key`)
		if err != nil {
			return fmt.Errorf("read rooms for category migration: %w", err)
		}
		type room struct{ id, key string }
		var rooms []room
		for rows.Next() {
			var r room
			if err := rows.Scan(&r.id, &r.key); err != nil {
				rows.Close()
				return fmt.Errorf("read room for category migration: %w", err)
			}
			rooms = append(rooms, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return fmt.Errorf("iterate rooms for category migration: %w", err)
		}
		if err := rows.Close(); err != nil {
			return fmt.Errorf("close rooms for category migration: %w", err)
		}
		for _, room := range rooms {
			if err := assignDefaultCategory(tx, room.id, room.key, true); err != nil {
				return err
			}
		}
	} else if err != nil {
		return fmt.Errorf("load default room category: %w", err)
	}
	if _, err := loadRoomOrganization(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit room organization migration: %w", err)
	}
	return nil
}

func roomExistsForCategory(tx *sql.Tx, roomID string) (bool, error) {
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM rooms WHERE room_id = ?)`, roomID).Scan(&exists); err != nil {
		return false, fmt.Errorf("check room %q for category assignment: %w", roomID, err)
	}
	return exists, nil
}

func assignDefaultCategory(tx *sql.Tx, roomID, roomKey string, allowNew bool) error {
	return assignRoomCategory(tx, roomID, roomKey, allowNew, "")
}

func assignRoomCategory(tx *sql.Tx, roomID, roomKey string, allowNew bool, selectedCategoryID string) error {
	if strings.HasPrefix(roomKey, "@dmid:") {
		if _, _, valid := parseDMParticipants(roomKey); !valid {
			return fmt.Errorf("invalid DM room identity %q", roomKey)
		}
		var count int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM room_category_assignments WHERE room_id = ?`, roomID).Scan(&count); err != nil {
			return fmt.Errorf("check DM category assignment: %w", err)
		}
		if count != 0 {
			return fmt.Errorf("DM room %q has a category assignment", roomID)
		}
		return nil
	}
	if !allowNew {
		var valid bool
		if err := tx.QueryRow(`
			SELECT EXISTS(SELECT 1 FROM room_category_assignments a
			JOIN room_categories c ON c.category_id = a.category_id WHERE a.room_id = ?)
		`, roomID).Scan(&valid); err != nil {
			return fmt.Errorf("check category assignment for room %q: %w", roomID, err)
		}
		if !valid {
			return fmt.Errorf("invalid category assignment for room %q", roomID)
		}
		return nil
	}
	categoryID := selectedCategoryID
	if categoryID == "" {
		if err := tx.QueryRow(`
			SELECT c.category_id FROM room_organization o
			JOIN room_categories c ON c.category_id = o.default_category_id WHERE o.id = 1
		`).Scan(&categoryID); err != nil {
			return fmt.Errorf("load default category for room %q: %w", roomID, err)
		}
	} else {
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM room_categories WHERE category_id = ?)`, categoryID).Scan(&exists); err != nil {
			return fmt.Errorf("check room category: %w", err)
		}
		if !exists {
			return errInvalidCategory
		}
	}
	result, err := tx.Exec(`
		INSERT INTO room_category_assignments(room_id, category_id, room_order)
		VALUES (?, ?, COALESCE(
			(SELECT MAX(room_order) + 1 FROM room_category_assignments WHERE category_id = ?), 0))
		ON CONFLICT(room_id) DO NOTHING
	`, roomID, categoryID, categoryID)
	if err != nil {
		return fmt.Errorf("assign default category to room %q: %w", roomID, err)
	}
	inserted, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("check category assignment for room %q: %w", roomID, err)
	}
	if inserted != 1 {
		return fmt.Errorf("room %q already has a category assignment", roomID)
	}
	if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
		return fmt.Errorf("advance room organization revision: %w", err)
	}
	return nil
}

func (s *SQLiteStore) LoadRoomOrganization() (RoomOrganization, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("begin room organization read: %w", err)
	}
	defer tx.Rollback()
	organization, err := loadRoomOrganization(tx)
	if err != nil {
		return RoomOrganization{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomOrganization{}, fmt.Errorf("commit room organization read: %w", err)
	}
	return organization, nil
}

func loadRoomOrganization(tx *sql.Tx) (RoomOrganization, error) {
	var organization RoomOrganization
	if err := tx.QueryRow(`SELECT default_category_id, revision FROM room_organization WHERE id = 1`).Scan(&organization.DefaultCategoryID, &organization.Revision); err != nil {
		return RoomOrganization{}, fmt.Errorf("load room organization: %w", err)
	}
	rows, err := tx.Query(`SELECT category_id, COALESCE(label_ciphertext, ''), directory_updated_at FROM room_categories ORDER BY category_order, category_id`)
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("load room categories: %w", err)
	}
	categoryIndexes := make(map[string]int)
	for rows.Next() {
		var category RoomCategory
		if err := rows.Scan(&category.ID, &category.LabelCiphertext, &category.DirectoryUpdatedAt); err != nil {
			rows.Close()
			return RoomOrganization{}, fmt.Errorf("read room category: %w", err)
		}
		category.RoomIDs = []string{}
		categoryIndexes[category.ID] = len(organization.Categories)
		organization.Categories = append(organization.Categories, category)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return RoomOrganization{}, fmt.Errorf("iterate room categories: %w", err)
	}
	if err := rows.Close(); err != nil {
		return RoomOrganization{}, fmt.Errorf("close room categories: %w", err)
	}
	if _, ok := categoryIndexes[organization.DefaultCategoryID]; !ok || organization.DefaultCategoryID == "" || organization.Revision < 0 {
		return RoomOrganization{}, fmt.Errorf("invalid default room category or organization revision")
	}
	rows, err = tx.Query(`
		SELECT rooms.room_id, rooms.room_key, assignments.category_id
		FROM rooms LEFT JOIN room_category_assignments AS assignments ON assignments.room_id = rooms.room_id
		ORDER BY assignments.category_id, assignments.room_order, rooms.room_id`)
	if err != nil {
		return RoomOrganization{}, fmt.Errorf("load room category assignments: %w", err)
	}
	for rows.Next() {
		var roomID, roomKey string
		var categoryID sql.NullString
		if err := rows.Scan(&roomID, &roomKey, &categoryID); err != nil {
			rows.Close()
			return RoomOrganization{}, fmt.Errorf("read room category assignment: %w", err)
		}
		if strings.HasPrefix(roomKey, "@dmid:") {
			if _, _, valid := parseDMParticipants(roomKey); !valid || categoryID.Valid {
				rows.Close()
				return RoomOrganization{}, fmt.Errorf("invalid DM category assignment for room %q", roomID)
			}
			continue
		}
		index, ok := categoryIndexes[categoryID.String]
		if !categoryID.Valid || !ok {
			rows.Close()
			return RoomOrganization{}, fmt.Errorf("invalid category assignment for room %q", roomID)
		}
		organization.Categories[index].RoomIDs = append(organization.Categories[index].RoomIDs, roomID)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return RoomOrganization{}, fmt.Errorf("iterate room category assignments: %w", err)
	}
	if err := rows.Close(); err != nil {
		return RoomOrganization{}, fmt.Errorf("close room category assignments: %w", err)
	}
	var orphanCount int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM room_category_assignments a LEFT JOIN rooms r ON r.room_id = a.room_id WHERE r.room_id IS NULL`).Scan(&orphanCount); err != nil {
		return RoomOrganization{}, fmt.Errorf("check orphaned room category assignments: %w", err)
	}
	if orphanCount != 0 {
		return RoomOrganization{}, fmt.Errorf("room organization has %d orphaned assignments", orphanCount)
	}
	return organization, nil
}
