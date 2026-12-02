package server

import (
	"database/sql"
	"errors"
	"regexp"
	"time"
)

var moduleEventKindPattern = regexp.MustCompile(`^[a-z][a-z0-9:-]{0,63}$`)

type ModuleEvent struct {
	ID string `json:"id"`
	RoomID string `json:"roomId"`
	ModuleID string `json:"moduleId"`
	Digest string `json:"digest"`
	Kind string `json:"kind"`
	SenderUserID string `json:"senderUserId"`
	Ciphertext string `json:"ciphertext"`
	Sequence int64 `json:"sequence"`
	CreatedAt int64 `json:"createdAt"`
	Ephemeral bool `json:"ephemeral"`
}

const moduleEventSchema = `CREATE TABLE IF NOT EXISTS plugin_events (
 event_id TEXT PRIMARY KEY NOT NULL, operation_key TEXT UNIQUE NOT NULL,
 room_id TEXT NOT NULL, module_id TEXT NOT NULL, digest TEXT NOT NULL,
 kind TEXT NOT NULL, sender_user_id TEXT NOT NULL, ciphertext TEXT NOT NULL,
 room_sequence INTEGER NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(room_id,room_sequence)
);
CREATE INDEX IF NOT EXISTS plugin_events_room_sequence ON plugin_events(room_id,room_sequence);`

func (store *SQLiteStore) AppendModuleEvent(operationKey string, event ModuleEvent) (ModuleEvent, error) {
	if operationKey == "" || event.ID == "" || event.RoomID == "" || event.SenderUserID == "" ||
		!pluginIDPattern.MatchString(event.ModuleID) || !pluginDigestPattern.MatchString(event.Digest) ||
		!moduleEventKindPattern.MatchString(event.Kind) || event.Ciphertext == "" || len(event.Ciphertext) > 256*1024 {
		return ModuleEvent{}, errors.New("invalid module event")
	}
	event.CreatedAt = time.Now().UnixMilli()
	if event.Ephemeral { event.Sequence = 0; return event, nil }
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(moduleEventSchema); err != nil { return ModuleEvent{}, err }
	transaction, err := store.db.Begin()
	if err != nil { return ModuleEvent{}, err }
	defer transaction.Rollback()
	var prior ModuleEvent
	err = transaction.QueryRow(`SELECT event_id,room_id,module_id,digest,kind,sender_user_id,ciphertext,room_sequence,created_at
FROM plugin_events WHERE operation_key = ?`, operationKey).Scan(&prior.ID,&prior.RoomID,&prior.ModuleID,&prior.Digest,&prior.Kind,&prior.SenderUserID,&prior.Ciphertext,&prior.Sequence,&prior.CreatedAt)
	if err == nil {
		if prior.RoomID != event.RoomID || prior.ModuleID != event.ModuleID || prior.Digest != event.Digest ||
			prior.Kind != event.Kind || prior.SenderUserID != event.SenderUserID || prior.Ciphertext != event.Ciphertext {
			return ModuleEvent{}, errors.New("module operation identity conflict")
		}
		return prior, transaction.Commit()
	}
	if err != sql.ErrNoRows { return ModuleEvent{}, err }
	var count, size int
	if err := transaction.QueryRow("SELECT COUNT(*), COALESCE(SUM(length(ciphertext)),0), COALESCE(MAX(room_sequence),0)+1 FROM plugin_events WHERE room_id = ?",event.RoomID).
		Scan(&count,&size,&event.Sequence); err != nil { return ModuleEvent{}, err }
	if count >= 20000 || size+len(event.Ciphertext) > 64*1024*1024 { return ModuleEvent{}, errors.New("room module event quota exceeded") }
	_, err = transaction.Exec(`INSERT INTO plugin_events(event_id,operation_key,room_id,module_id,digest,kind,sender_user_id,ciphertext,room_sequence,created_at)
VALUES(?,?,?,?,?,?,?,?,?,?)`,event.ID,operationKey,event.RoomID,event.ModuleID,event.Digest,event.Kind,event.SenderUserID,event.Ciphertext,event.Sequence,event.CreatedAt)
	if err != nil { return ModuleEvent{}, err }
	return event, transaction.Commit()
}

func (store *SQLiteStore) ModuleEvents(roomID string, after int64) ([]ModuleEvent, error) {
	if after < 0 { return nil, errors.New("invalid module event cursor") }
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, err := store.db.Exec(moduleEventSchema); err != nil { return nil, err }
	rows, err := store.db.Query(`SELECT event_id,room_id,module_id,digest,kind,sender_user_id,ciphertext,room_sequence,created_at
FROM plugin_events WHERE room_id = ? AND room_sequence > ? ORDER BY room_sequence LIMIT 200`,roomID,after)
	if err != nil { return nil, err }
	defer rows.Close()
	result := []ModuleEvent{}
	for rows.Next() {
		var event ModuleEvent
		if err := rows.Scan(&event.ID,&event.RoomID,&event.ModuleID,&event.Digest,&event.Kind,&event.SenderUserID,&event.Ciphertext,&event.Sequence,&event.CreatedAt); err != nil { return nil, err }
		result = append(result,event)
	}
	return result, rows.Err()
}