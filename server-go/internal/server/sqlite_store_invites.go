package server

import (
	"database/sql"
	"fmt"

	"github.com/google/uuid"
)

// CreateInvite persists only a hash of the invite code (never the plaintext)
// alongside its expiry and creator, mirroring the existing username-hash
// pattern used elsewhere in this file.
func (s *SQLiteStore) CreateInvite(codeHash, createdByUserID string, createdAt, expiresAt int64) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var activeCount int
	if err := s.db.QueryRow(`SELECT COUNT(1) FROM invites WHERE created_by_user_id = ? AND status = 'active'`, createdByUserID).Scan(&activeCount); err != nil {
		return "", fmt.Errorf("count active invites before create: %w", err)
	}
	if activeCount >= 20 {
		return "", fmt.Errorf("active invite limit reached")
	}

	inviteID := uuid.NewString()
	if _, err := s.db.Exec(
		`INSERT INTO invites (invite_id, code_hash, created_by_user_id, created_at, expires_at, status, max_uses, used_count)
		 VALUES (?, ?, ?, ?, ?, 'active', 1, 0)`,
		inviteID, codeHash, createdByUserID, createdAt, expiresAt,
	); err != nil {
		return "", fmt.Errorf("create invite: %w", err)
	}
	return inviteID, nil
}

func (s *SQLiteStore) ListInvites() ([]InviteSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT invite_id, created_by_user_id, created_at, expires_at, status, used_count, max_uses FROM invites ORDER BY created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("list invites: %w", err)
	}
	defer rows.Close()
	result := []InviteSummary{}
	for rows.Next() {
		var invite InviteSummary
		var maxUses sql.NullInt64
		if err := rows.Scan(&invite.InviteID, &invite.CreatedByUserID, &invite.CreatedAt, &invite.ExpiresAt, &invite.Status, &invite.UsedCount, &maxUses); err != nil {
			return nil, fmt.Errorf("scan invite summary: %w", err)
		}
		if maxUses.Valid {
			invite.MaxUses = &maxUses.Int64
		}
		result = append(result, invite)
	}
	return result, rows.Err()
}

func (s *SQLiteStore) RevokeInvite(inviteID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec(`UPDATE invites SET status = 'revoked' WHERE invite_id = ? AND status = 'active'`, inviteID); err != nil {
		return fmt.Errorf("revoke invite: %w", err)
	}
	return nil
}

func (s *SQLiteStore) ActiveInvitesByUser(userID string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(1) FROM invites WHERE created_by_user_id = ? AND status = 'active'`, userID).Scan(&count); err != nil {
		return 0, fmt.Errorf("count active invites: %w", err)
	}
	return count, nil
}

// ConsumeInvite validates an invite by its code hash (active, unexpired, and
// with remaining uses) and atomically marks it consumed. It returns ok=false
// (with no error) for any invalid/expired/already-used code — callers must
// not distinguish these cases to avoid leaking invite existence.
func (s *SQLiteStore) ConsumeInvite(codeHash string, now int64) (createdByUserID string, ok bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return "", false, fmt.Errorf("begin consume invite transaction: %w", err)
	}
	defer func() {
		if tx != nil {
			_ = tx.Rollback()
		}
	}()

	var (
		inviteID  string
		status    string
		expiresAt int64
		maxUses   sql.NullInt64
		usedCount int
		createdBy string
	)
	row := tx.QueryRow(
		`SELECT invite_id, status, expires_at, max_uses, used_count, created_by_user_id
		 FROM invites WHERE code_hash = ?`, codeHash,
	)
	if err := row.Scan(&inviteID, &status, &expiresAt, &maxUses, &usedCount, &createdBy); err != nil {
		if err == sql.ErrNoRows {
			return "", false, nil
		}
		return "", false, fmt.Errorf("lookup invite: %w", err)
	}

	if status != "active" || expiresAt <= now || (maxUses.Valid && int64(usedCount) >= maxUses.Int64) {
		return "", false, nil
	}

	newUsedCount := usedCount + 1
	newStatus := "active"
	if maxUses.Valid && int64(newUsedCount) >= maxUses.Int64 {
		newStatus = "used"
	}
	if _, err := tx.Exec(
		`UPDATE invites SET used_count = ?, status = ? WHERE invite_id = ?`,
		newUsedCount, newStatus, inviteID,
	); err != nil {
		return "", false, fmt.Errorf("mark invite consumed: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return "", false, fmt.Errorf("commit consume invite: %w", err)
	}
	tx = nil

	return createdBy, true, nil
}

func (s *SQLiteStore) QueueAccessGrantRequest(requestingUserID, originalSenderID, originalRoomID string, messageTimestamp, createdAt int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT OR IGNORE INTO access_grant_requests
		(request_id, requesting_user_id, original_sender_id, original_room_id, message_timestamp, created_at, status)
		VALUES (?, ?, ?, ?, ?, ?, 'pending')`, uuid.NewString(), requestingUserID, originalSenderID, originalRoomID, messageTimestamp, createdAt)
	if err != nil {
		return fmt.Errorf("queue access grant request: %w", err)
	}
	return nil
}

type AccessGrantRequest struct {
	RequestID        string
	RequestingUserID string
	OriginalSenderID string
	OriginalRoomID   string
	MessageTimestamp int64
	CreatedAt        int64
}

func (s *SQLiteStore) PendingAccessGrantRequestsForUser(userID string) ([]AccessGrantRequest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT request_id, requesting_user_id, original_sender_id, original_room_id, message_timestamp, created_at
		FROM access_grant_requests WHERE original_sender_id = ? AND status = 'pending' ORDER BY created_at ASC`, userID)
	if err != nil {
		return nil, fmt.Errorf("query pending access grant requests: %w", err)
	}
	defer rows.Close()
	requests := []AccessGrantRequest{}
	for rows.Next() {
		var request AccessGrantRequest
		if err := rows.Scan(&request.RequestID, &request.RequestingUserID, &request.OriginalSenderID, &request.OriginalRoomID, &request.MessageTimestamp, &request.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan pending access grant request: %w", err)
		}
		requests = append(requests, request)
	}
	return requests, rows.Err()
}

func (s *SQLiteStore) CompleteAccessGrantRequest(requestID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec(`UPDATE access_grant_requests SET status = 'completed' WHERE request_id = ?`, requestID); err != nil {
		return fmt.Errorf("complete access grant request: %w", err)
	}
	return nil
}
