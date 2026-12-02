package server

import (
	"database/sql"
	"errors"
)

const maxMLSFetchEntries = 100

var (
	errMLSWelcomeRecipient = errors.New("MLS Welcome recipient is not an active device")
	errMLSWelcomePending   = errors.New("MLS Welcome recipient has pending delivery")
	errMLSNotTracked       = errors.New("device is not tracked for this MLS group")
	errMLSAckAhead         = errors.New("acknowledged sequence is beyond the log")
)

type mlsDeviceRef struct {
	UserID   string
	DeviceID string
}

type mlsWelcome struct {
	Payload    []byte
	Recipients []mlsDeviceRef
}

type mlsPendingWelcome struct {
	GroupID      string
	ServerRoomID string
	ServerSeq    int64
	Payload      []byte
}

type mlsFetchResult struct {
	Entries      []mlsLogEntry
	HasMore      bool
	CurrentEpoch int64
	LastSeq      int64
	// FirstSeq is the oldest retained sequence, or LastSeq+1 when the log is
	// empty. A client whose cursor is below FirstSeq-1 has lost entries.
	FirstSeq int64
}

func storeMLSWelcomeTx(tx *sql.Tx, groupID string, serverSeq int64, welcome *mlsWelcome) error {
	for _, recipient := range welcome.Recipients {
		var active bool
		err := tx.QueryRow(`SELECT active FROM mls_devices WHERE user_id = ? AND device_id = ?`, recipient.UserID, recipient.DeviceID).Scan(&active)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && !active) {
			return errMLSWelcomeRecipient
		}
		if err != nil {
			return err
		}
		var pending int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM mls_welcomes
			WHERE group_id = ? AND user_id = ? AND device_id = ?`,
			groupID, recipient.UserID, recipient.DeviceID).Scan(&pending); err != nil {
			return err
		}
		var delivered int64
		err = tx.QueryRow(`SELECT delivered_seq FROM mls_cursors
			WHERE group_id = ? AND user_id = ? AND device_id = ?`,
			groupID, recipient.UserID, recipient.DeviceID).Scan(&delivered)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if pending != 0 || (err == nil && delivered < serverSeq-1) {
			return errMLSWelcomePending
		}
		if _, err := tx.Exec(`INSERT INTO mls_welcomes(group_id, user_id, device_id, server_seq, payload) VALUES (?, ?, ?, ?, ?)`,
			groupID, recipient.UserID, recipient.DeviceID, serverSeq, welcome.Payload); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO mls_cursors(group_id, user_id, device_id, delivered_seq) VALUES (?, ?, ?, ?)
			ON CONFLICT(group_id, user_id, device_id) DO UPDATE SET delivered_seq = excluded.delivered_seq`,
			groupID, recipient.UserID, recipient.DeviceID, serverSeq); err != nil {
			return err
		}
	}
	return nil
}

func (m *mlsStore) fetchEntries(groupID string, afterSeq int64) (mlsFetchResult, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	var result mlsFetchResult
	err := m.store.db.QueryRow(`SELECT current_epoch, last_seq FROM mls_groups WHERE group_id = ?`, groupID).Scan(&result.CurrentEpoch, &result.LastSeq)
	if errors.Is(err, sql.ErrNoRows) {
		return mlsFetchResult{}, errMLSUnknownGroup
	}
	if err != nil {
		return mlsFetchResult{}, err
	}
	var firstSeq sql.NullInt64
	if err := m.store.db.QueryRow(`SELECT MIN(server_seq) FROM mls_log WHERE group_id = ?`, groupID).Scan(&firstSeq); err != nil {
		return mlsFetchResult{}, err
	}
	result.FirstSeq = result.LastSeq + 1
	if firstSeq.Valid {
		result.FirstSeq = firstSeq.Int64
	}

	rows, err := m.store.db.Query(`SELECT server_seq, epoch, kind, sender_user_id, sender_device_id, payload, received_at FROM mls_log
		WHERE group_id = ? AND server_seq > ? ORDER BY server_seq LIMIT ?`, groupID, afterSeq, maxMLSFetchEntries+1)
	if err != nil {
		return mlsFetchResult{}, err
	}
	defer rows.Close()
	for rows.Next() {
		entry := mlsLogEntry{GroupID: groupID}
		if err := rows.Scan(&entry.ServerSeq, &entry.Epoch, &entry.Kind, &entry.SenderID, &entry.DeviceID, &entry.Payload, &entry.ReceivedAt); err != nil {
			return mlsFetchResult{}, err
		}
		result.Entries = append(result.Entries, entry)
	}
	if err := rows.Err(); err != nil {
		return mlsFetchResult{}, err
	}
	if len(result.Entries) > maxMLSFetchEntries {
		result.Entries = result.Entries[:maxMLSFetchEntries]
		result.HasMore = true
	}
	return result, nil
}

func (m *mlsStore) pendingWelcomes(userID, deviceID string) ([]mlsPendingWelcome, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	rows, err := m.store.db.Query(`SELECT w.group_id, g.server_room_id, w.server_seq, w.payload FROM mls_welcomes w
		JOIN mls_groups g ON g.group_id = w.group_id WHERE w.user_id = ? AND w.device_id = ? ORDER BY w.server_seq`, userID, deviceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	welcomes := []mlsPendingWelcome{}
	for rows.Next() {
		var welcome mlsPendingWelcome
		if err := rows.Scan(&welcome.GroupID, &welcome.ServerRoomID, &welcome.ServerSeq, &welcome.Payload); err != nil {
			return nil, err
		}
		welcomes = append(welcomes, welcome)
	}
	return welcomes, rows.Err()
}

// ack advances a device's cursor, drops its pending Welcome for the group and
// deletes log entries every tracked active device has received. Revoked
// devices no longer hold entries back; with no tracked active device nothing
// is deleted.
func (m *mlsStore) ack(device mlsDeviceLease, groupID string, seq int64) (int64, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := checkMLSLeaseTx(tx, device); err != nil {
		return 0, err
	}
	var lastSeq int64
	err = tx.QueryRow(`SELECT last_seq FROM mls_groups WHERE group_id = ?`, groupID).Scan(&lastSeq)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errMLSUnknownGroup
	}
	if err != nil {
		return 0, err
	}
	if seq > lastSeq {
		return 0, errMLSAckAhead
	}
	var delivered int64
	err = tx.QueryRow(`SELECT delivered_seq FROM mls_cursors WHERE group_id = ? AND user_id = ? AND device_id = ?`, groupID, device.UserID, device.DeviceID).Scan(&delivered)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errMLSNotTracked
	}
	if err != nil {
		return 0, err
	}
	if seq > delivered {
		delivered = seq
		if _, err := tx.Exec(`UPDATE mls_cursors SET delivered_seq = ? WHERE group_id = ? AND user_id = ? AND device_id = ?`, delivered, groupID, device.UserID, device.DeviceID); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(`DELETE FROM mls_welcomes
		WHERE group_id = ? AND user_id = ? AND device_id = ? AND server_seq <= ?`,
		groupID, device.UserID, device.DeviceID, seq); err != nil {
		return 0, err
	}
	var retainAfter sql.NullInt64
	if err := tx.QueryRow(`SELECT MIN(c.delivered_seq) FROM mls_cursors c
		JOIN mls_devices d ON d.user_id = c.user_id AND d.device_id = c.device_id AND d.active = 1
		WHERE c.group_id = ?`, groupID).Scan(&retainAfter); err != nil {
		return 0, err
	}
	if retainAfter.Valid {
		if _, err := tx.Exec(`DELETE FROM mls_log WHERE group_id = ? AND server_seq <= ?`, groupID, retainAfter.Int64); err != nil {
			return 0, err
		}
	}
	return delivered, tx.Commit()
}
