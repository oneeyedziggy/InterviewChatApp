package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"sync"

	_ "modernc.org/sqlite"
)

const sqliteSchema = `
CREATE TABLE IF NOT EXISTS users (
	user_id TEXT NOT NULL PRIMARY KEY,
	username TEXT NOT NULL DEFAULT '',
	public_key TEXT,
	public_key_updated_at INTEGER NOT NULL DEFAULT 0,
	username_ciphertext TEXT,
	directory_updated_at INTEGER NOT NULL DEFAULT 0,
	invited_by_user_id TEXT,
	joined_at INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
	room_id TEXT NOT NULL PRIMARY KEY,
	room_key TEXT NOT NULL UNIQUE,
	room_name_hash TEXT,
	room_name_ciphertext TEXT,
	directory_updated_at INTEGER NOT NULL DEFAULT 0,
	room_order INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deleted_rooms (
	room_id TEXT NOT NULL PRIMARY KEY,
	room_key TEXT NOT NULL UNIQUE
);

CREATE TRIGGER IF NOT EXISTS prevent_deleted_room_recreation
BEFORE INSERT ON rooms
WHEN EXISTS (SELECT 1 FROM deleted_rooms WHERE room_id = NEW.room_id OR room_key = NEW.room_key)
BEGIN
	SELECT RAISE(ABORT, 'room was deleted');
END;

CREATE TABLE IF NOT EXISTS messages (
	message_id TEXT NOT NULL PRIMARY KEY,
	room_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	content TEXT,
	key_transfer_encrypted_package TEXT,
	key_transfer_from_user_id TEXT,
	encrypted_message TEXT,
	encrypted_for_json TEXT,
	versions_json TEXT,
	current_version INTEGER,
	visible_to_json TEXT,
	reply_to INTEGER,
	vote_total INTEGER,
	user_votes_json TEXT,
	edited INTEGER NOT NULL DEFAULT 0,
	deleted INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL,
	FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE,
	FOREIGN KEY(user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_user_created_at
ON messages(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_room_created_at
ON messages(room_id, created_at DESC);

CREATE TABLE IF NOT EXISTS invites (
	invite_id TEXT NOT NULL PRIMARY KEY,
	code_hash TEXT NOT NULL UNIQUE,
	created_by_user_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'active',
	max_uses INTEGER,
	used_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_invites_code_hash
ON invites(code_hash);

CREATE TABLE IF NOT EXISTS access_grant_requests (
	request_id TEXT NOT NULL PRIMARY KEY,
	requesting_user_id TEXT NOT NULL,
	original_sender_id TEXT NOT NULL,
	original_room_id TEXT NOT NULL,
	message_timestamp INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending'
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_access_grant_requests_unique
ON access_grant_requests(requesting_user_id, original_sender_id, original_room_id, message_timestamp, status);

CREATE TABLE IF NOT EXISTS message_history (
	history_id INTEGER PRIMARY KEY AUTOINCREMENT,
	message_id TEXT NOT NULL,
	room_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	content TEXT,
	key_transfer_encrypted_package TEXT,
	key_transfer_from_user_id TEXT,
	encrypted_message TEXT,
	encrypted_for_json TEXT,
	versions_json TEXT,
	current_version INTEGER,
	visible_to_json TEXT,
	reply_to INTEGER,
	vote_total INTEGER,
	user_votes_json TEXT,
	edited INTEGER NOT NULL,
	deleted INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	FOREIGN KEY(message_id) REFERENCES messages(message_id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS trg_message_index_history_on_update
BEFORE UPDATE ON messages
FOR EACH ROW
WHEN
	COALESCE(OLD.content, '') <> COALESCE(NEW.content, '')
	OR COALESCE(OLD.key_transfer_encrypted_package, '') <> COALESCE(NEW.key_transfer_encrypted_package, '')
	OR COALESCE(OLD.key_transfer_from_user_id, '') <> COALESCE(NEW.key_transfer_from_user_id, '')
	OR COALESCE(OLD.encrypted_message, '') <> COALESCE(NEW.encrypted_message, '')
	OR COALESCE(OLD.encrypted_for_json, '') <> COALESCE(NEW.encrypted_for_json, '')
	OR COALESCE(OLD.versions_json, '') <> COALESCE(NEW.versions_json, '')
	OR COALESCE(OLD.current_version, -1) <> COALESCE(NEW.current_version, -1)
	OR COALESCE(OLD.visible_to_json, '') <> COALESCE(NEW.visible_to_json, '')
	OR COALESCE(OLD.reply_to, -1) <> COALESCE(NEW.reply_to, -1)
	OR OLD.edited <> NEW.edited
	OR OLD.deleted <> NEW.deleted
BEGIN
	INSERT INTO message_history (
		message_id,
		room_id,
		user_id,
		created_at,
		content,
		key_transfer_encrypted_package,
		key_transfer_from_user_id,
		encrypted_message,
		encrypted_for_json,
		versions_json,
		current_version,
		visible_to_json,
		reply_to,
		vote_total,
		user_votes_json,
		edited,
		deleted,
		updated_at
	)
	VALUES (
		OLD.message_id,
		OLD.room_id,
		OLD.user_id,
		OLD.created_at,
		OLD.content,
		OLD.key_transfer_encrypted_package,
		OLD.key_transfer_from_user_id,
		OLD.encrypted_message,
		OLD.encrypted_for_json,
		OLD.versions_json,
		OLD.current_version,
		OLD.visible_to_json,
		OLD.reply_to,
		OLD.vote_total,
		OLD.user_votes_json,
		OLD.edited,
		OLD.deleted,
		CAST(strftime('%s', 'now') AS INTEGER)
	);
END;
`

type SQLiteStore struct {
	filepath string
	db       *sql.DB
	mu       sync.Mutex
	metrics  persistenceCounters
}

func (s *SQLiteStore) PersistenceStats() PersistenceStats {
	stats := s.metrics.snapshot()
	stats.DatabaseBytes = fileSize(s.filepath)
	stats.WALBytes = fileSize(s.filepath + "-wal")
	return stats
}

func (s *SQLiteStore) Close() error {
	return s.db.Close()
}

func NewSQLiteStore(path string) (*SQLiteStore, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open sqlite db: %w", err)
	}

	store := &SQLiteStore{filepath: path, db: db}
	if err := store.init(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

func (s *SQLiteStore) init() error {
	pragmas := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA cache_size = 1000000000;",
		"PRAGMA foreign_keys = true;",
		"PRAGMA temp_store = memory;",
	}
	for _, pragma := range pragmas {
		if _, err := s.db.Exec(pragma); err != nil {
			return fmt.Errorf("apply pragma %q: %w", pragma, err)
		}
	}
	if _, err := s.db.Exec(sqliteSchema); err != nil {
		return fmt.Errorf("initialize sqlite schema: %w", err)
	}
	if err := s.migrateTextPrimaryKeysNotNull(); err != nil {
		return err
	}
	if err := s.migrateAddRoomCreatedAtAndInvitedBy(); err != nil {
		return err
	}
	if err := s.migrateRoomOrganization(); err != nil {
		return err
	}
	if _, err := s.db.Exec(usernameSchema); err != nil {
		return fmt.Errorf("initialize username schema: %w", err)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin ownership schema: %w", err)
	}
	if _, err := tx.Exec(ownershipSchema); err != nil {
		tx.Rollback()
		return fmt.Errorf("initialize ownership schema: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit ownership schema: %w", err)
	}
	return nil
}

// migrateAddRoomCreatedAtAndInvitedBy adds columns introduced for multi-server
// invites/oldest-room support to databases created before they existed, and
// backfills rooms.created_at from updated_at as a best-effort approximation.
func (s *SQLiteStore) migrateAddRoomCreatedAtAndInvitedBy() error {
	hasCreatedAt, err := s.hasColumn("rooms", "created_at")
	if err != nil {
		return err
	}
	if !hasCreatedAt {
		if _, err := s.db.Exec(`ALTER TABLE rooms ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;`); err != nil {
			return fmt.Errorf("add rooms.created_at column: %w", err)
		}
	}
	if _, err := s.db.Exec(`UPDATE rooms SET created_at = updated_at WHERE created_at = 0;`); err != nil {
		return fmt.Errorf("backfill rooms.created_at: %w", err)
	}

	hasInvitedBy, err := s.hasColumn("users", "invited_by_user_id")
	if err != nil {
		return err
	}
	if !hasInvitedBy {
		if _, err := s.db.Exec(`ALTER TABLE users ADD COLUMN invited_by_user_id TEXT;`); err != nil {
			return fmt.Errorf("add users.invited_by_user_id column: %w", err)
		}
	}
	hasJoinedAt, err := s.hasColumn("users", "joined_at")
	if err != nil {
		return err
	}
	if !hasJoinedAt {
		if _, err := s.db.Exec(`ALTER TABLE users ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0;`); err != nil {
			return fmt.Errorf("add users.joined_at column: %w", err)
		}
	}
	if _, err := s.db.Exec(`UPDATE users SET joined_at = CASE WHEN updated_at > 0 THEN updated_at ELSE CAST(strftime('%s', 'now') AS INTEGER) END WHERE joined_at = 0;`); err != nil {
		return fmt.Errorf("backfill users.joined_at: %w", err)
	}
	return nil
}

func (s *SQLiteStore) hasColumn(table, column string) (bool, error) {
	rows, err := s.db.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return false, fmt.Errorf("inspect %s table info: %w", table, err)
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name string
		var columnType string
		var notNull int
		var defaultValue sql.NullString
		var primaryKeyPosition int
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKeyPosition); err != nil {
			return false, fmt.Errorf("scan %s table info: %w", table, err)
		}
		if name == column {
			return true, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("iterate %s table info: %w", table, err)
	}
	return false, nil
}

func (s *SQLiteStore) migrateTextPrimaryKeysNotNull() error {
	needsMigration, err := s.needsTextPrimaryKeyMigration()
	if err != nil {
		return err
	}
	if !needsMigration {
		return nil
	}

	for table, column := range map[string]string{
		"users":    "user_id",
		"rooms":    "room_id",
		"messages": "message_id",
	} {
		nullCount, err := s.countNullPrimaryKeys(table, column)
		if err != nil {
			return err
		}
		if nullCount > 0 {
			return fmt.Errorf("cannot migrate %s.%s to NOT NULL primary key: found %d null values", table, column, nullCount)
		}
	}

	if _, err := s.db.Exec(`PRAGMA foreign_keys = OFF;`); err != nil {
		return fmt.Errorf("disable foreign keys for primary key migration: %w", err)
	}
	defer func() {
		if _, err := s.db.Exec(`PRAGMA foreign_keys = ON;`); err != nil {
			log.Printf("[SQLiteStore] failed to restore foreign keys after primary key migration: %v", err)
		}
	}()

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin primary key migration: %w", err)
	}
	defer func() {
		if tx != nil {
			_ = tx.Rollback()
		}
	}()

	migrationSQL := `
DROP TRIGGER IF EXISTS trg_message_index_history_on_update;
DROP INDEX IF EXISTS idx_messages_user_created_at;
DROP INDEX IF EXISTS idx_messages_room_created_at;
ALTER TABLE message_history RENAME TO message_history_pk_migration_old;
ALTER TABLE messages RENAME TO messages_pk_migration_old;
ALTER TABLE rooms RENAME TO rooms_pk_migration_old;
ALTER TABLE users RENAME TO users_pk_migration_old;
`
	if _, err := tx.Exec(migrationSQL); err != nil {
		return fmt.Errorf("prepare primary key migration tables: %w", err)
	}
	if _, err := tx.Exec(sqliteSchema); err != nil {
		return fmt.Errorf("create migrated primary key schema: %w", err)
	}

	copySQL := `
INSERT INTO users (user_id, username, public_key, public_key_updated_at, username_ciphertext, directory_updated_at, updated_at)
SELECT user_id, username, public_key, public_key_updated_at, username_ciphertext, directory_updated_at, updated_at
FROM users_pk_migration_old;

INSERT INTO rooms (room_id, room_key, room_name_hash, room_name_ciphertext, directory_updated_at, room_order, updated_at)
SELECT room_id, room_key, room_name_hash, room_name_ciphertext, directory_updated_at, room_order, updated_at
FROM rooms_pk_migration_old;

INSERT INTO messages (
	message_id,
	room_id,
	user_id,
	created_at,
	content,
	key_transfer_encrypted_package,
	key_transfer_from_user_id,
	encrypted_message,
	encrypted_for_json,
	versions_json,
	current_version,
	visible_to_json,
	reply_to,
	vote_total,
	user_votes_json,
	edited,
	deleted,
	updated_at
)
SELECT
	message_id,
	room_id,
	user_id,
	created_at,
	content,
	key_transfer_encrypted_package,
	key_transfer_from_user_id,
	encrypted_message,
	encrypted_for_json,
	versions_json,
	current_version,
	visible_to_json,
	reply_to,
	vote_total,
	user_votes_json,
	edited,
	deleted,
	updated_at
FROM messages_pk_migration_old;

INSERT INTO message_history (
	history_id,
	message_id,
	room_id,
	user_id,
	created_at,
	content,
	key_transfer_encrypted_package,
	key_transfer_from_user_id,
	encrypted_message,
	encrypted_for_json,
	versions_json,
	current_version,
	visible_to_json,
	reply_to,
	vote_total,
	user_votes_json,
	edited,
	deleted,
	updated_at
)
SELECT
	history_id,
	message_id,
	room_id,
	user_id,
	created_at,
	content,
	key_transfer_encrypted_package,
	key_transfer_from_user_id,
	encrypted_message,
	encrypted_for_json,
	versions_json,
	current_version,
	visible_to_json,
	reply_to,
	vote_total,
	user_votes_json,
	edited,
	deleted,
	updated_at
FROM message_history_pk_migration_old;

DROP TABLE users_pk_migration_old;
DROP TABLE rooms_pk_migration_old;
DROP TABLE messages_pk_migration_old;
DROP TABLE message_history_pk_migration_old;
`
	if _, err := tx.Exec(copySQL); err != nil {
		return fmt.Errorf("copy primary key migration data: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit primary key migration: %w", err)
	}
	tx = nil

	log.Printf("[SQLiteStore] migrated text primary keys to explicit NOT NULL constraints")
	return nil
}

func (s *SQLiteStore) needsTextPrimaryKeyMigration() (bool, error) {
	checks := map[string]string{
		"users":    "user_id",
		"rooms":    "room_id",
		"messages": "message_id",
	}
	for table, column := range checks {
		isNotNull, err := s.columnIsNotNull(table, column)
		if err != nil {
			return false, err
		}
		if !isNotNull {
			return true, nil
		}
	}
	return false, nil
}

func (s *SQLiteStore) columnIsNotNull(table, column string) (bool, error) {
	rows, err := s.db.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return false, fmt.Errorf("inspect %s table info: %w", table, err)
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name string
		var columnType string
		var notNull int
		var defaultValue sql.NullString
		var primaryKeyPosition int
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKeyPosition); err != nil {
			return false, fmt.Errorf("scan %s table info: %w", table, err)
		}
		if name == column {
			return notNull != 0, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("iterate %s table info: %w", table, err)
	}
	return false, fmt.Errorf("column %s.%s not found", table, column)
}

func (s *SQLiteStore) countNullPrimaryKeys(table, column string) (int, error) {
	var count int
	query := fmt.Sprintf(`SELECT COUNT(1) FROM %s WHERE %s IS NULL`, table, column)
	if err := s.db.QueryRow(query).Scan(&count); err != nil {
		return 0, fmt.Errorf("count null primary keys in %s.%s: %w", table, column, err)
	}
	return count, nil
}

func nullableText(value string) interface{} {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	return value
}

func boolToInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

func marshalJSON(value interface{}) (string, error) {
	if value == nil {
		return "", nil
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	if string(raw) == "null" {
		return "", nil
	}
	return string(raw), nil
}

func unmarshalJSON(raw string, out interface{}) error {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return nil
	}
	return json.Unmarshal([]byte(raw), out)
}
