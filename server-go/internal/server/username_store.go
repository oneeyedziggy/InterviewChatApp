package server

import (
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"
)

var (
	ErrUsernameTaken    = errors.New("username_taken")
	ErrIdentityConflict = errors.New("identity_conflict")
	ErrInvalidInvite    = errors.New("invalid_invite")
)

type usernameRateWindow struct {
	Started time.Time
	Count   int
}

type UsernameClaim struct {
	UserID                string `json:"userId"`
	UsernameHash          string `json:"usernameHash"`
	UsernameCiphertext    string `json:"usernameCiphertext"`
	UsernamePolicyVersion int    `json:"usernamePolicyVersion"`
	Revision              int64  `json:"revision"`
}

type Registration struct {
	UsernameClaim
	PublicKey  string
	InviteCode string
	ServerID   string
}

const usernameSchema = `
CREATE TABLE IF NOT EXISTS username_context (id INTEGER PRIMARY KEY CHECK(id=1), namespace TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS username_claims (
 user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
 username_hash TEXT NOT NULL UNIQUE,
 username_ciphertext TEXT NOT NULL,
 policy_version INTEGER NOT NULL,
 revision INTEGER NOT NULL
);`

func (s *SQLiteStore) RemoveUsername(userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM users WHERE user_id=?`, userID)
	return err
}

func (s *SQLiteStore) UsernameNamespace(proposed string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if proposed == "" {
		proposed = uuid.NewString()
	}
	if _, err := s.db.Exec(usernameSchema); err != nil {
		return "", err
	}
	if _, err := s.db.Exec(`INSERT OR IGNORE INTO username_context VALUES(1,?)`, proposed); err != nil {
		return "", err
	}
	var namespace string
	err := s.db.QueryRow(`SELECT namespace FROM username_context WHERE id=1`).Scan(&namespace)
	return namespace, err
}

func (s *SQLiteStore) UsernameClaims() (map[string]UsernameClaim, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT user_id,username_hash,username_ciphertext,policy_version,revision FROM username_claims`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	claims := make(map[string]UsernameClaim)
	for rows.Next() {
		var claim UsernameClaim
		if err := rows.Scan(&claim.UserID, &claim.UsernameHash, &claim.UsernameCiphertext, &claim.UsernamePolicyVersion, &claim.Revision); err != nil {
			return nil, err
		}
		claims[claim.UserID] = claim
	}
	return claims, rows.Err()
}

func (s *SQLiteStore) RegisterUsername(reg Registration) (UsernameClaim, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return UsernameClaim{}, false, err
	}
	defer tx.Rollback()
	var key string
	err = tx.QueryRow(`SELECT COALESCE(public_key,'') FROM users WHERE user_id=?`, reg.UserID).Scan(&key)
	if err == nil {
		if key == reg.PublicKey && key != "" {
			return UsernameClaim{}, true, nil
		}
		return UsernameClaim{}, false, ErrIdentityConflict
	}
	if err != nil && err != sql.ErrNoRows {
		return UsernameClaim{}, false, err
	}
	var owner string
	err = tx.QueryRow(`SELECT user_id FROM username_claims WHERE username_hash=?`, reg.UsernameHash).Scan(&owner)
	if err == nil {
		return UsernameClaim{}, false, ErrUsernameTaken
	}
	if err != sql.ErrNoRows {
		return UsernameClaim{}, false, err
	}
	var count int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM users WHERE COALESCE(public_key,'')<>''`).Scan(&count); err != nil {
		return UsernameClaim{}, false, err
	}
	inviter := ""
	now := time.Now().Unix()
	if count > 0 {
		err := tx.QueryRow(`SELECT created_by_user_id FROM invites WHERE code_hash=? AND status='active' AND expires_at>? AND (max_uses IS NULL OR used_count<max_uses)`, hashInviteCode(reg.InviteCode), now).Scan(&inviter)
		if err == sql.ErrNoRows {
			return UsernameClaim{}, false, ErrInvalidInvite
		}
		if err != nil {
			return UsernameClaim{}, false, err
		}
		if _, err := tx.Exec(`UPDATE invites SET used_count=used_count+1 WHERE code_hash=?`, hashInviteCode(reg.InviteCode)); err != nil {
			return UsernameClaim{}, false, err
		}
	}
	reg.Revision = time.Now().UnixMilli()
	if _, err := tx.Exec(`INSERT INTO users(user_id,public_key,public_key_updated_at,username_ciphertext,directory_updated_at,invited_by_user_id,joined_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET public_key=excluded.public_key, public_key_updated_at=excluded.public_key_updated_at,username_ciphertext=excluded.username_ciphertext,directory_updated_at=excluded.directory_updated_at,invited_by_user_id=excluded.invited_by_user_id,joined_at=excluded.joined_at`, reg.UserID, reg.PublicKey, reg.Revision, reg.UsernameCiphertext, reg.Revision, nullableText(inviter), now, now); err != nil {
		return UsernameClaim{}, false, err
	}
	if _, err := tx.Exec(`INSERT INTO username_claims VALUES(?,?,?,?,?)`, reg.UserID, reg.UsernameHash, reg.UsernameCiphertext, reg.UsernamePolicyVersion, reg.Revision); err != nil {
		return UsernameClaim{}, false, err
	}
	if count == 0 {
		serverID := reg.ServerID
		if serverID == "" {
			serverID = "default"
		}
		if _, err := tx.Exec(`INSERT INTO server_owners(server_id,user_id,granted_at) VALUES(?,?,?)`, serverID, reg.UserID, now); err != nil {
			return UsernameClaim{}, false, err
		}
		eventID := uuid.NewString()
		previousJSON, _ := ownersJSON(nil)
		newJSON, _ := ownersJSON([]string{reg.UserID})
		if _, err := tx.Exec(`INSERT INTO ownership_events(event_id,action,scope,server_id,actor_id,previous_owners_json,new_owners_json,timestamp)
			VALUES(?,?,?,?,?,?,?,?)`, eventID, "bootstrap", "server", serverID, reg.UserID, previousJSON, newJSON, time.Now().UnixMilli()); err != nil {
			return UsernameClaim{}, false, err
		}
	}
	if err := tx.Commit(); err != nil {
		return UsernameClaim{}, false, err
	}
	return reg.UsernameClaim, false, nil
}

func (s *SQLiteStore) ReplaceUsername(claim UsernameClaim) (UsernameClaim, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return claim, err
	}
	defer tx.Rollback()
	var old UsernameClaim
	if err := tx.QueryRow(`SELECT username_hash,username_ciphertext,revision FROM username_claims WHERE user_id=?`, claim.UserID).Scan(&old.UsernameHash, &old.UsernameCiphertext, &old.Revision); err != nil {
		return claim, err
	}
	var owner string
	err = tx.QueryRow(`SELECT user_id FROM username_claims WHERE username_hash=? AND user_id<>?`, claim.UsernameHash, claim.UserID).Scan(&owner)
	if err == nil {
		return claim, ErrUsernameTaken
	}
	if err != sql.ErrNoRows {
		return claim, err
	}
	claim.Revision = old.Revision
	if old.UsernameHash != claim.UsernameHash || old.UsernameCiphertext != claim.UsernameCiphertext {
		claim.Revision++
		if now := time.Now().UnixMilli(); now > claim.Revision {
			claim.Revision = now
		}
	}
	if _, err := tx.Exec(`UPDATE username_claims SET username_hash=?,username_ciphertext=?,policy_version=?,revision=? WHERE user_id=?`, claim.UsernameHash, claim.UsernameCiphertext, claim.UsernamePolicyVersion, claim.Revision, claim.UserID); err != nil {
		return claim, err
	}
	if _, err := tx.Exec(`UPDATE users SET username_ciphertext=?,directory_updated_at=? WHERE user_id=?`, claim.UsernameCiphertext, claim.Revision, claim.UserID); err != nil {
		return claim, err
	}
	return claim, tx.Commit()
}

func (s *SQLiteStore) UsernameAvailable(hash, self string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var count int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM username_claims WHERE username_hash=? AND user_id<>?`, hash, self).Scan(&count)
	return count == 0, err
}

func (s *SQLiteStore) ValidUsernameInvite(code string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var count int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM invites WHERE code_hash=? AND status='active' AND expires_at>? AND (max_uses IS NULL OR used_count<max_uses)`, hashInviteCode(code), time.Now().Unix()).Scan(&count)
	return count > 0, err
}
