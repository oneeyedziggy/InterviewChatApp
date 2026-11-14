package server

import (
	"database/sql"
	"encoding/binary"
	"errors"
)

const authReplayWindowSize = 64
const maxAuthSequence = uint64(1<<53 - 1)

var errAuthReplay = errors.New("request sequence already used or outside replay window")

type authReplayWindow struct {
	Highest uint64
	Seen    uint64
}

func (w authReplayWindow) accept(sequence uint64) (authReplayWindow, error) {
	if sequence == 0 || sequence > maxAuthSequence {
		return w, errAuthReplay
	}
	if sequence > w.Highest {
		distance := sequence - w.Highest
		if distance >= authReplayWindowSize {
			w.Seen = 0
		} else {
			w.Seen <<= distance
		}
		w.Highest = sequence
		w.Seen |= 1
		return w, nil
	}
	distance := w.Highest - sequence
	if distance >= authReplayWindowSize || w.Seen&(uint64(1)<<distance) != 0 {
		return w, errAuthReplay
	}
	w.Seen |= uint64(1) << distance
	return w, nil
}

const authReplaySchema = `CREATE TABLE IF NOT EXISTS auth_replay_windows (
	scope TEXT PRIMARY KEY NOT NULL,
	highest INTEGER NOT NULL,
	seen BLOB NOT NULL,
	expires_at INTEGER NOT NULL
);`

func acceptAuthSequence(tx *sql.Tx, scope string, sequence uint64, expiresAt int64) error {
	if scope == "" {
		return errAuthReplay
	}
	if _, err := tx.Exec(`INSERT INTO auth_replay_windows(scope, highest, seen, expires_at)
		VALUES (?, 0, ?, ?) ON CONFLICT(scope) DO NOTHING`, scope, make([]byte, 8), expiresAt); err != nil {
		return err
	}
	var window authReplayWindow
	var seen []byte
	if err := tx.QueryRow(`SELECT highest, seen FROM auth_replay_windows WHERE scope = ?`, scope).Scan(&window.Highest, &seen); err != nil {
		return err
	}
	if len(seen) != 8 {
		return errors.New("invalid persisted replay window")
	}
	window.Seen = binary.BigEndian.Uint64(seen)
	next, err := window.accept(sequence)
	if err != nil {
		return err
	}
	binary.BigEndian.PutUint64(seen, next.Seen)
	_, err = tx.Exec(`UPDATE auth_replay_windows SET highest = ?, seen = ?, expires_at = MAX(expires_at, ?) WHERE scope = ?`, next.Highest, seen, expiresAt, scope)
	return err
}
