package server

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

const mlsSchema = `
CREATE TABLE IF NOT EXISTS mls_groups (
	group_id TEXT PRIMARY KEY NOT NULL,
	server_room_id TEXT NOT NULL UNIQUE,
	current_epoch INTEGER NOT NULL CHECK (current_epoch >= 0),
	last_seq INTEGER NOT NULL DEFAULT 0,
	created_by TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mls_log (
	group_id TEXT NOT NULL REFERENCES mls_groups(group_id) ON DELETE CASCADE,
	server_seq INTEGER NOT NULL,
	epoch INTEGER NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('commit', 'app')),
	sender_user_id TEXT NOT NULL,
	sender_device_id TEXT NOT NULL,
	payload BLOB NOT NULL,
	received_at INTEGER NOT NULL,
	PRIMARY KEY (group_id, server_seq)
);
CREATE TABLE IF NOT EXISTS mls_message_refs (
	group_id TEXT NOT NULL REFERENCES mls_groups(group_id) ON DELETE CASCADE,
	sender_user_id TEXT NOT NULL,
	sender_device_id TEXT NOT NULL,
	payload_hash BLOB NOT NULL,
	server_seq INTEGER NOT NULL,
	epoch INTEGER NOT NULL,
	received_at INTEGER NOT NULL,
	PRIMARY KEY (group_id, sender_user_id, sender_device_id, payload_hash),
	UNIQUE (group_id, server_seq)
);
CREATE TABLE IF NOT EXISTS mls_commit_refs (
	group_id TEXT NOT NULL REFERENCES mls_groups(group_id) ON DELETE CASCADE,
	sender_user_id TEXT NOT NULL,
	sender_device_id TEXT NOT NULL,
	payload_hash BLOB NOT NULL,
	details_hash BLOB NOT NULL,
	server_seq INTEGER NOT NULL,
	epoch INTEGER NOT NULL,
	received_at INTEGER NOT NULL,
	PRIMARY KEY (group_id, sender_user_id, sender_device_id, payload_hash),
	UNIQUE (group_id, server_seq)
);
CREATE TABLE IF NOT EXISTS mls_manifests (
	user_id TEXT NOT NULL,
	sequence INTEGER NOT NULL,
	signed_manifest TEXT NOT NULL,
	published_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, sequence)
);
CREATE TABLE IF NOT EXISTS mls_devices (
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	active INTEGER NOT NULL,
	lease INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, device_id)
);
CREATE TABLE IF NOT EXISTS mls_keypackages (
	kp_ref TEXT PRIMARY KEY NOT NULL,
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	payload BLOB NOT NULL,
	uploaded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mls_keypackages_device ON mls_keypackages(user_id, device_id, uploaded_at);
CREATE TABLE IF NOT EXISTS mls_keypackage_capabilities (
	kp_ref TEXT PRIMARY KEY NOT NULL REFERENCES mls_keypackages(kp_ref) ON DELETE CASCADE,
	capability_version INTEGER NOT NULL CHECK (capability_version >= 1)
);
CREATE TABLE IF NOT EXISTS mls_keypackage_refs (
	kp_ref TEXT PRIMARY KEY NOT NULL
);
INSERT OR IGNORE INTO mls_keypackage_refs(kp_ref)
	SELECT kp_ref FROM mls_keypackages;
CREATE TABLE IF NOT EXISTS mls_cursors (
	group_id TEXT NOT NULL REFERENCES mls_groups(group_id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	delivered_seq INTEGER NOT NULL,
	PRIMARY KEY (group_id, user_id, device_id)
);
CREATE TABLE IF NOT EXISTS mls_welcomes (
	group_id TEXT NOT NULL REFERENCES mls_groups(group_id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	server_seq INTEGER NOT NULL,
	payload BLOB NOT NULL,
	PRIMARY KEY (group_id, user_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_mls_welcomes_device ON mls_welcomes(user_id, device_id);
`

const (
	mlsKindCommit = "commit"
	mlsKindApp    = "app"
)

var (
	errMLSUnknownGroup    = errors.New("unknown MLS group")
	errMLSGroupExists     = errors.New("room already has an MLS group")
	errMLSGroupIDInUse    = errors.New("MLS group ID belongs to another room")
	errMLSMessageConflict = errors.New("MLS message ciphertext reused with a different epoch")
	errMLSCommitConflict  = errors.New("MLS commit reused with different delivery metadata")
)

type mlsStaleEpochError struct {
	CurrentEpoch int64
}

type mlsStaleSequenceError struct {
	CurrentSeq int64
}

func (e mlsStaleSequenceError) Error() string {
	return fmt.Sprintf("stale MLS sequence; current sequence is %d", e.CurrentSeq)
}

func (e mlsStaleEpochError) Error() string {
	return fmt.Sprintf("stale MLS epoch; current epoch is %d", e.CurrentEpoch)
}

type mlsGroup struct {
	GroupID      string
	ServerRoomID string
	CurrentEpoch int64
}

type mlsLogEntry struct {
	GroupID    string
	ServerSeq  int64
	Epoch      int64
	Kind       string
	SenderID   string
	DeviceID   string
	Payload    []byte
	ReceivedAt int64
	Replayed   bool
}

// mlsStore is the delivery-service log. All epoch checks and sequence
// assignments happen inside one SQLite transaction under the store lock, so the
// first commit at an epoch wins even when handlers run concurrently.
type mlsStore struct {
	store *SQLiteStore
}

func newMLSStore(store *SQLiteStore) (*mlsStore, error) {
	if _, err := store.db.Exec(mlsSchema); err != nil {
		return nil, err
	}
	if err := backfillMLSMessageRefs(store.db); err != nil {
		return nil, err
	}
	return &mlsStore{store: store}, nil
}

func backfillMLSMessageRefs(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	type ref struct {
		entry mlsLogEntry
		hash  [32]byte
	}
	lastGroup, lastSeq := "", int64(-1)
	for {
		rows, err := tx.Query(`SELECT l.group_id, l.server_seq, l.epoch, l.sender_user_id,
			l.sender_device_id, l.payload, l.received_at FROM mls_log l
			LEFT JOIN mls_message_refs r ON r.group_id = l.group_id AND r.server_seq = l.server_seq
			WHERE l.kind = 'app' AND r.server_seq IS NULL
			AND (l.group_id > ? OR (l.group_id = ? AND l.server_seq > ?))
			ORDER BY l.group_id, l.server_seq LIMIT 256`, lastGroup, lastGroup, lastSeq)
		if err != nil {
			return err
		}
		missing := make([]ref, 0, 256)
		for rows.Next() {
			var entry mlsLogEntry
			if err := rows.Scan(&entry.GroupID, &entry.ServerSeq, &entry.Epoch, &entry.SenderID,
				&entry.DeviceID, &entry.Payload, &entry.ReceivedAt); err != nil {
				rows.Close()
				return err
			}
			digest := sha256.Sum256(entry.Payload)
			entry.Payload = nil
			missing = append(missing, ref{entry: entry, hash: digest})
			lastGroup, lastSeq = entry.GroupID, entry.ServerSeq
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		if err := rows.Close(); err != nil {
			return err
		}
		for _, item := range missing {
			entry := item.entry
			if _, err := tx.Exec(`INSERT OR IGNORE INTO mls_message_refs
				(group_id, sender_user_id, sender_device_id, payload_hash, server_seq, epoch, received_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)`, entry.GroupID, entry.SenderID, entry.DeviceID,
				item.hash[:], entry.ServerSeq, entry.Epoch, entry.ReceivedAt); err != nil {
				return err
			}
		}
		if len(missing) < 256 {
			break
		}
	}
	return tx.Commit()
}

func (m *mlsStore) createGroup(groupID, serverRoomID string, creator mlsDeviceLease, now int64) (mlsGroup, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return mlsGroup{}, err
	}
	defer tx.Rollback()
	if err := checkMLSLeaseTx(tx, creator); err != nil {
		return mlsGroup{}, err
	}

	var existing mlsGroup
	err = tx.QueryRow(`SELECT group_id, server_room_id, current_epoch FROM mls_groups WHERE server_room_id = ? OR group_id = ?`, serverRoomID, groupID).
		Scan(&existing.GroupID, &existing.ServerRoomID, &existing.CurrentEpoch)
	switch {
	case err == nil:
		if existing.GroupID == groupID && existing.ServerRoomID == serverRoomID {
			return existing, nil
		}
		if existing.ServerRoomID == serverRoomID {
			return existing, errMLSGroupExists
		}
		return mlsGroup{}, errMLSGroupIDInUse
	case !errors.Is(err, sql.ErrNoRows):
		return mlsGroup{}, err
	}

	if _, err := tx.Exec(`INSERT INTO mls_groups(group_id, server_room_id, current_epoch, created_by, created_at) VALUES (?, ?, 0, ?, ?)`,
		groupID, serverRoomID, creator.UserID, now); err != nil {
		return mlsGroup{}, err
	}
	if _, err := tx.Exec(`INSERT INTO mls_cursors(group_id, user_id, device_id, delivered_seq) VALUES (?, ?, ?, 0)`,
		groupID, creator.UserID, creator.DeviceID); err != nil {
		return mlsGroup{}, err
	}
	if err := tx.Commit(); err != nil {
		return mlsGroup{}, err
	}
	return mlsGroup{GroupID: groupID, ServerRoomID: serverRoomID}, nil
}

func (m *mlsStore) group(groupID string) (mlsGroup, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	var group mlsGroup
	err := m.store.db.QueryRow(`SELECT group_id, server_room_id, current_epoch FROM mls_groups WHERE group_id = ?`, groupID).
		Scan(&group.GroupID, &group.ServerRoomID, &group.CurrentEpoch)
	if errors.Is(err, sql.ErrNoRows) {
		return mlsGroup{}, errMLSUnknownGroup
	}
	return group, err
}

// appendEntry accepts a commit or application message only at the group's
// current epoch. An accepted commit advances the epoch by one. A commit's
// Welcome is stored for each recipient device, and each recipient is tracked
// from the commit onward because it cannot read anything earlier.
func (m *mlsStore) appendEntry(groupID string, epoch int64, kind string, sender mlsDeviceLease, payload []byte, welcome *mlsWelcome, expectedLastSeq *int64, now int64) (mlsLogEntry, error) {
	if kind != mlsKindCommit && kind != mlsKindApp {
		return mlsLogEntry{}, fmt.Errorf("invalid MLS log kind %q", kind)
	}
	if welcome != nil && kind != mlsKindCommit {
		return mlsLogEntry{}, errors.New("only commits can carry a Welcome")
	}
	if expectedLastSeq != nil && kind != mlsKindCommit {
		return mlsLogEntry{}, errors.New("only commits can require a previous sequence")
	}
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return mlsLogEntry{}, err
	}
	defer tx.Rollback()
	if err := checkMLSLeaseTx(tx, sender); err != nil {
		return mlsLogEntry{}, err
	}

	var currentEpoch, lastSeq int64
	err = tx.QueryRow(`SELECT current_epoch, last_seq FROM mls_groups WHERE group_id = ?`, groupID).Scan(&currentEpoch, &lastSeq)
	if errors.Is(err, sql.ErrNoRows) {
		return mlsLogEntry{}, errMLSUnknownGroup
	}
	if err != nil {
		return mlsLogEntry{}, err
	}
	var digest [32]byte
	var detailsDigest [32]byte
	if kind == mlsKindApp {
		digest = sha256.Sum256(payload)
		var previous mlsLogEntry
		err = tx.QueryRow(`SELECT server_seq, epoch, received_at FROM mls_message_refs
			WHERE group_id = ? AND sender_user_id = ? AND sender_device_id = ? AND payload_hash = ?`,
			groupID, sender.UserID, sender.DeviceID, digest[:]).Scan(
			&previous.ServerSeq, &previous.Epoch, &previous.ReceivedAt)
		if err == nil {
			if previous.Epoch != epoch {
				return mlsLogEntry{}, errMLSMessageConflict
			}
			previous.GroupID, previous.Kind = groupID, kind
			previous.SenderID, previous.DeviceID = sender.UserID, sender.DeviceID
			previous.Payload, previous.Replayed = payload, true
			return previous, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return mlsLogEntry{}, err
		}
	}
	if kind == mlsKindCommit && expectedLastSeq != nil {
		digest = sha256.Sum256(payload)
		details, err := json.Marshal(struct {
			Epoch           int64
			ExpectedLastSeq int64
			Welcome         *mlsWelcome
		}{epoch, *expectedLastSeq, welcome})
		if err != nil {
			return mlsLogEntry{}, err
		}
		detailsDigest = sha256.Sum256(details)
		var previous mlsLogEntry
		var priorDetails []byte
		err = tx.QueryRow(`SELECT server_seq, epoch, received_at, details_hash FROM mls_commit_refs
			WHERE group_id = ? AND sender_user_id = ? AND sender_device_id = ? AND payload_hash = ?`,
			groupID, sender.UserID, sender.DeviceID, digest[:]).Scan(
			&previous.ServerSeq, &previous.Epoch, &previous.ReceivedAt, &priorDetails)
		if err == nil {
			if !bytes.Equal(priorDetails, detailsDigest[:]) {
				return mlsLogEntry{}, errMLSCommitConflict
			}
			previous.GroupID, previous.Kind = groupID, kind
			previous.SenderID, previous.DeviceID = sender.UserID, sender.DeviceID
			previous.Payload, previous.Replayed = payload, true
			return previous, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return mlsLogEntry{}, err
		}
	}
	if epoch != currentEpoch {
		return mlsLogEntry{}, mlsStaleEpochError{CurrentEpoch: currentEpoch}
	}
	if expectedLastSeq != nil && *expectedLastSeq != lastSeq {
		return mlsLogEntry{}, mlsStaleSequenceError{CurrentSeq: lastSeq}
	}

	entry := mlsLogEntry{GroupID: groupID, ServerSeq: lastSeq + 1, Epoch: epoch, Kind: kind, SenderID: sender.UserID, DeviceID: sender.DeviceID, Payload: payload, ReceivedAt: now}
	nextEpoch := currentEpoch
	if kind == mlsKindCommit {
		nextEpoch++
	}
	if _, err := tx.Exec(`UPDATE mls_groups SET current_epoch = ?, last_seq = ? WHERE group_id = ?`, nextEpoch, entry.ServerSeq, groupID); err != nil {
		return mlsLogEntry{}, err
	}
	if _, err := tx.Exec(`INSERT INTO mls_log(group_id, server_seq, epoch, kind, sender_user_id, sender_device_id, payload, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		entry.GroupID, entry.ServerSeq, entry.Epoch, entry.Kind, entry.SenderID, entry.DeviceID, entry.Payload, entry.ReceivedAt); err != nil {
		return mlsLogEntry{}, err
	}
	if kind == mlsKindApp {
		if _, err := tx.Exec(`INSERT INTO mls_message_refs
			(group_id, sender_user_id, sender_device_id, payload_hash, server_seq, epoch, received_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, groupID, sender.UserID, sender.DeviceID,
			digest[:], entry.ServerSeq, epoch, now); err != nil {
			return mlsLogEntry{}, err
		}
	}
	if kind == mlsKindCommit && expectedLastSeq != nil {
		if _, err := tx.Exec(`INSERT INTO mls_commit_refs
			(group_id, sender_user_id, sender_device_id, payload_hash, details_hash, server_seq, epoch, received_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, groupID, sender.UserID, sender.DeviceID,
			digest[:], detailsDigest[:], entry.ServerSeq, epoch, now); err != nil {
			return mlsLogEntry{}, err
		}
	}
	if welcome != nil {
		if err := storeMLSWelcomeTx(tx, groupID, entry.ServerSeq, welcome); err != nil {
			return mlsLogEntry{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return mlsLogEntry{}, err
	}
	return entry, nil
}
