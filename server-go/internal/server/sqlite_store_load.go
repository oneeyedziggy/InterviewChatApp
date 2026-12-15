package server

import (
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"
)

func (s *SQLiteStore) Load() (Messages, []string, map[string]string, map[string]string, map[string]int64, map[string]string, map[string]string, map[string]string, map[string]string, map[string]string, map[string]int64, map[string]int64, error) {
	start := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()

	messages := make(Messages)
	rooms := make([]string, 0)
	users := make(map[string]string)
	userPubKeys := make(map[string]string)
	userPubKeysUpdatedAt := make(map[string]int64)
	userIDs := make(map[string]string)
	roomIDs := make(map[string]string)
	roomNameHashes := make(map[string]string)
	roomNameCiphertexts := make(map[string]string)
	usernameCiphertexts := make(map[string]string)
	userDirectoryUpdatedAt := make(map[string]int64)
	roomDirectoryUpdatedAt := make(map[string]int64)

	roomRows, err := s.db.Query(`
		SELECT room_id, room_key, room_name_hash, room_name_ciphertext, directory_updated_at
		FROM rooms
		ORDER BY room_order ASC, updated_at ASC, room_key ASC
	`)
	if err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("query rooms: %w", err)
	}
	defer roomRows.Close()
	for roomRows.Next() {
		var roomID string
		var roomKey string
		var roomHash sql.NullString
		var roomCipher sql.NullString
		var roomDirUpdatedAt int64
		if err := roomRows.Scan(&roomID, &roomKey, &roomHash, &roomCipher, &roomDirUpdatedAt); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("scan room row: %w", err)
		}
		trimmedRoomKey := strings.TrimSpace(roomKey)
		if trimmedRoomKey == "" {
			continue
		}
		rooms = append(rooms, trimmedRoomKey)
		roomIDs[trimmedRoomKey] = roomID
		if roomHash.Valid && strings.TrimSpace(roomHash.String) != "" {
			roomNameHashes[roomHash.String] = roomID
		}
		if roomCipher.Valid && strings.TrimSpace(roomCipher.String) != "" {
			roomNameCiphertexts[roomID] = roomCipher.String
		}
		if roomDirUpdatedAt > 0 {
			roomDirectoryUpdatedAt[roomID] = roomDirUpdatedAt
		}
		messages[trimmedRoomKey] = make([]Message, 0)
	}
	if err := roomRows.Err(); err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("iterate rooms: %w", err)
	}

	userRows, err := s.db.Query(`
		SELECT user_id, username, public_key, public_key_updated_at, username_ciphertext, directory_updated_at
		FROM users
	`)
	if err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("query users: %w", err)
	}
	defer userRows.Close()
	for userRows.Next() {
		var userID string
		var username string
		var publicKey sql.NullString
		var publicKeyUpdatedAt int64
		var usernameCipher sql.NullString
		var userDirUpdatedAt int64
		if err := userRows.Scan(&userID, &username, &publicKey, &publicKeyUpdatedAt, &usernameCipher, &userDirUpdatedAt); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("scan user row: %w", err)
		}
		trimmedUsername := strings.TrimSpace(username)
		users[userID] = trimmedUsername
		if trimmedUsername != "" {
			userIDs[trimmedUsername] = userID
		}
		if publicKey.Valid && strings.TrimSpace(publicKey.String) != "" {
			userPubKeys[userID] = publicKey.String
		}
		if publicKeyUpdatedAt > 0 {
			userPubKeysUpdatedAt[userID] = publicKeyUpdatedAt
		}
		if usernameCipher.Valid && strings.TrimSpace(usernameCipher.String) != "" {
			usernameCiphertexts[userID] = usernameCipher.String
		}
		if userDirUpdatedAt > 0 {
			userDirectoryUpdatedAt[userID] = userDirUpdatedAt
		}
	}
	if err := userRows.Err(); err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("iterate users: %w", err)
	}

	messageRows, err := s.db.Query(`
		SELECT
			m.message_id,
			m.created_at,
			m.user_id,
			m.room_id,
			m.content,
			m.key_transfer_encrypted_package,
			m.key_transfer_from_user_id,
			m.encrypted_message,
			m.encrypted_for_json,
			m.versions_json,
			m.current_version,
			m.visible_to_json,
			m.reply_to,
			m.vote_total,
			m.user_votes_json,
			m.edited,
			m.deleted,
			r.room_key,
			u.user_id
		FROM messages m
		JOIN rooms r ON r.room_id = m.room_id
		JOIN users u ON u.user_id = m.user_id
		ORDER BY m.created_at ASC, m.message_id ASC
	`)
	if err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("query joined messages: %w", err)
	}
	defer messageRows.Close()
	for messageRows.Next() {
		var msg Message
		var roomKey string
		var joinedUserID string
		var content sql.NullString
		var keyTransferEncryptedPackage sql.NullString
		var keyTransferFromUserID sql.NullString
		var encryptedMessage sql.NullString
		var encryptedForJSON sql.NullString
		var versionsJSON sql.NullString
		var currentVersion sql.NullInt64
		var visibleToJSON sql.NullString
		var replyTo sql.NullInt64
		var voteTotal sql.NullInt64
		var userVotesJSON sql.NullString
		var edited int
		var deleted int
		if err := messageRows.Scan(
			&msg.ID,
			&msg.Timestamp,
			&msg.UserID,
			&msg.RoomID,
			&content,
			&keyTransferEncryptedPackage,
			&keyTransferFromUserID,
			&encryptedMessage,
			&encryptedForJSON,
			&versionsJSON,
			&currentVersion,
			&visibleToJSON,
			&replyTo,
			&voteTotal,
			&userVotesJSON,
			&edited,
			&deleted,
			&roomKey,
			&joinedUserID,
		); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("scan joined message row: %w", err)
		}

		if content.Valid {
			msg.Content = content.String
		}
		if keyTransferEncryptedPackage.Valid {
			msg.KeyTransferEncryptedPackage = keyTransferEncryptedPackage.String
		}
		if keyTransferFromUserID.Valid {
			msg.KeyTransferFromUserID = keyTransferFromUserID.String
		}
		if encryptedMessage.Valid {
			msg.EncryptedMessage = encryptedMessage.String
		}
		if encryptedForJSON.Valid {
			if err := unmarshalJSON(encryptedForJSON.String, &msg.EncryptedFor); err != nil {
				return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("decode encrypted_for for message %s: %w", msg.ID, err)
			}
		}
		if versionsJSON.Valid {
			if err := unmarshalJSON(versionsJSON.String, &msg.Versions); err != nil {
				return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("decode versions for message %s: %w", msg.ID, err)
			}
		}
		if currentVersion.Valid {
			v := int(currentVersion.Int64)
			msg.CurrentVersion = &v
		}
		if visibleToJSON.Valid {
			if err := unmarshalJSON(visibleToJSON.String, &msg.VisibleTo); err != nil {
				return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("decode visible_to for message %s: %w", msg.ID, err)
			}
		}
		if replyTo.Valid {
			v := replyTo.Int64
			msg.ReplyTo = &v
		}
		if voteTotal.Valid {
			v := int(voteTotal.Int64)
			msg.VoteTotal = &v
		}
		if userVotesJSON.Valid {
			if err := unmarshalJSON(userVotesJSON.String, &msg.UserVotes); err != nil {
				return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("decode user_votes for message %s: %w", msg.ID, err)
			}
		}
		msg.Edited = edited != 0
		msg.Deleted = deleted != 0
		msg.Username = users[msg.UserID]

		roomKey = strings.TrimSpace(roomKey)
		if roomKey == "" {
			roomKey = msg.RoomID
		}
		messages[roomKey] = append(messages[roomKey], msg)
	}
	if err := messageRows.Err(); err != nil {
		return nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, fmt.Errorf("iterate joined messages: %w", err)
	}

	filteredRooms := make([]string, 0, len(rooms))
	seenRooms := make(map[string]struct{}, len(rooms))
	for _, room := range rooms {
		if strings.EqualFold(strings.TrimSpace(room), "#cats") {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(room), "#general") {
			room = "general"
		}
		if _, exists := seenRooms[room]; exists {
			continue
		}
		seenRooms[room] = struct{}{}
		filteredRooms = append(filteredRooms, room)
	}
	rooms = filteredRooms

	if generalMessages, ok := messages["#general"]; ok {
		messages["general"] = append(messages["general"], generalMessages...)
		delete(messages, "#general")
	}
	delete(messages, "#cats")

	if roomID, ok := roomIDs["#general"]; ok {
		roomIDs["general"] = roomID
		delete(roomIDs, "#general")
	}
	delete(roomIDs, "#cats")

	if roomID, ok := roomIDs["general"]; ok && roomID != "" {
		for hash, candidateRoomID := range roomNameHashes {
			if candidateRoomID == roomID {
				delete(roomNameHashes, hash)
			}
		}
		if generalHash := roomNameHashForMigration("general"); generalHash != "" {
			roomNameHashes[generalHash] = roomID
		}
	}

	for room, roomMessages := range messages {
		changed := false
		roomID, hasRoomID := roomIDs[room]
		if !hasRoomID || roomID == "" {
			if strings.HasPrefix(room, "@dmid:") {
				roomID = room
			} else {
				roomID = uuid.NewString()
			}
			roomIDs[room] = roomID
		}
		for i := range roomMessages {
			if roomMessages[i].ID == "" {
				roomMessages[i].ID = uuid.NewString()
				changed = true
			}
			if roomMessages[i].RoomID == "" {
				roomMessages[i].RoomID = roomID
				changed = true
			}
			if roomMessages[i].UserID == "" {
				roomMessages[i].UserID = SystemUserID
				changed = true
			}
		}
		if changed {
			messages[room] = roomMessages
		}
	}

	log.Printf("[SQLiteStore] ✓ State loaded from %s - rooms: %d, users: %d, message rooms: %d, pub keys: %d",
		s.filepath, len(rooms), len(users), len(messages), len(userPubKeys))
	elapsed := time.Since(start)
	log.Printf("[metrics][SQLiteStore] op=load path=%s elapsed_us=%d elapsed_ms=%.3f rooms=%d users=%d message_rooms=%d",
		s.filepath, elapsed.Microseconds(), float64(elapsed.Microseconds())/1000.0, len(rooms), len(users), len(messages))

	return messages, rooms, users, userPubKeys, userPubKeysUpdatedAt, userIDs, roomIDs, roomNameHashes, roomNameCiphertexts, usernameCiphertexts, userDirectoryUpdatedAt, roomDirectoryUpdatedAt, nil
}

// RoomCreatedAt returns each room's persisted creation timestamp, keyed by
// room ID, used to reliably determine the oldest room across restarts.
func (s *SQLiteStore) RoomCreatedAt() (map[string]int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	rows, err := s.db.Query(`SELECT room_id, created_at FROM rooms`)
	if err != nil {
		return nil, fmt.Errorf("query room created_at: %w", err)
	}
	defer rows.Close()

	result := make(map[string]int64)
	for rows.Next() {
		var roomID string
		var createdAt int64
		if err := rows.Scan(&roomID, &createdAt); err != nil {
			return nil, fmt.Errorf("scan room created_at: %w", err)
		}
		result[roomID] = createdAt
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate room created_at: %w", err)
	}
	return result, nil
}

func (s *SQLiteStore) UserJoinedAt() (map[string]int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT user_id, joined_at FROM users`)
	if err != nil {
		return nil, fmt.Errorf("query user joined_at: %w", err)
	}
	defer rows.Close()
	result := make(map[string]int64)
	for rows.Next() {
		var userID string
		var joinedAt int64
		if err := rows.Scan(&userID, &joinedAt); err != nil {
			return nil, fmt.Errorf("scan user joined_at: %w", err)
		}
		result[userID] = joinedAt
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user joined_at: %w", err)
	}
	return result, nil
}

// SetInvitedBy records which user invited a newly-registered account. It is
// called once at registration time and never overwritten by SaveWithIdentity.
func (s *SQLiteStore) SetInvitedBy(userID, invitedByUserID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	userID = strings.TrimSpace(userID)
	if userID == "" {
		return fmt.Errorf("SetInvitedBy: empty userID")
	}
	if _, err := s.db.Exec(
		`UPDATE users SET invited_by_user_id = ? WHERE user_id = ?`,
		nullableText(invitedByUserID), userID,
	); err != nil {
		return fmt.Errorf("set invited_by_user_id for %s: %w", userID, err)
	}
	return nil
}

// HasAnyUsers reports whether this server already has at least one
// registered user — new-server bootstrap (first user) skips invite gating,
// everyone after that requires a valid invite.
func (s *SQLiteStore) HasAnyUsers() (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var count int
	if err := s.db.QueryRow(`SELECT COUNT(1) FROM users`).Scan(&count); err != nil {
		return false, fmt.Errorf("count users: %w", err)
	}
	return count > 0, nil
}
