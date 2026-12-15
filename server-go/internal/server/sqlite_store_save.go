package server

import (
	"fmt"
	"log"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

func (s *SQLiteStore) Save(messages Messages, rooms []string, users map[string]string, userPubKeys map[string]string) error {
	return s.SaveWithIdentity(messages, rooms, users, userPubKeys, nil, nil, nil, nil, nil, nil, nil, nil)
}

func (s *SQLiteStore) SaveMessage(message Message, metadata MessagePersistenceMetadata) (returnErr error) {
	started := time.Now()
	s.metrics.saveCalls.Add(1)
	s.metrics.savesInFlight.Add(1)
	s.metrics.messagesExamined.Add(1)
	var transactionStarted time.Time
	defer func() {
		s.metrics.savesInFlight.Add(-1)
		if returnErr != nil {
			s.metrics.saveFailures.Add(1)
		}
		s.metrics.recordDuration(&s.metrics.saveDurationTotalNS, &s.metrics.saveDurationLastNS, &s.metrics.saveDurationMaxNS, time.Since(started))
		if !transactionStarted.IsZero() {
			s.metrics.recordDuration(&s.metrics.transactionTotalNS, &s.metrics.transactionLastNS, &s.metrics.transactionMaxNS, time.Since(transactionStarted))
		}
	}()

	lockStarted := time.Now()
	s.mu.Lock()
	s.metrics.recordDuration(&s.metrics.lockWaitTotalNS, &s.metrics.lockWaitLastNS, &s.metrics.lockWaitMaxNS, time.Since(lockStarted))
	defer s.mu.Unlock()

	if strings.TrimSpace(message.ID) == "" || strings.TrimSpace(message.RoomID) == "" || strings.TrimSpace(message.UserID) == "" {
		return fmt.Errorf("persist message: missing message, room, or user identity")
	}
	roomKey := strings.TrimSpace(metadata.RoomKey)
	if roomKey == "" {
		roomKey = message.RoomID
	}
	nowUnix := time.Now().Unix()
	transactionStarted = time.Now()
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin incremental message transaction: %w", err)
	}
	defer func() {
		if tx != nil {
			_ = tx.Rollback()
		}
	}()

	if _, err := tx.Exec(`
		INSERT INTO users (user_id, username, public_key, public_key_updated_at, username_ciphertext, directory_updated_at, joined_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET
			username = excluded.username,
			public_key = COALESCE(excluded.public_key, users.public_key),
			public_key_updated_at = MAX(users.public_key_updated_at, excluded.public_key_updated_at),
			username_ciphertext = COALESCE(excluded.username_ciphertext, users.username_ciphertext),
			directory_updated_at = MAX(users.directory_updated_at, excluded.directory_updated_at),
			updated_at = excluded.updated_at
		WHERE NOT EXISTS (SELECT 1 FROM username_claims WHERE user_id=excluded.user_id)
	`, message.UserID, message.Username, nullableText(metadata.UserPublicKey), metadata.UserPublicKeyUpdatedAt, nullableText(metadata.UsernameCiphertext), metadata.UserDirectoryUpdatedAt, nowUnix, nowUnix); err != nil {
		return fmt.Errorf("ensure incremental message user: %w", err)
	}
	existingRoom, err := roomExistsForCategory(tx, message.RoomID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`
		INSERT INTO rooms (room_id, room_key, room_name_hash, room_name_ciphertext, directory_updated_at, room_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, 0, ?, ?)
		ON CONFLICT(room_id) DO UPDATE SET
			room_key = excluded.room_key,
			room_name_hash = CASE WHEN excluded.directory_updated_at >= rooms.directory_updated_at THEN COALESCE(excluded.room_name_hash, rooms.room_name_hash) ELSE rooms.room_name_hash END,
			room_name_ciphertext = CASE WHEN excluded.directory_updated_at >= rooms.directory_updated_at THEN COALESCE(excluded.room_name_ciphertext, rooms.room_name_ciphertext) ELSE rooms.room_name_ciphertext END,
			directory_updated_at = MAX(rooms.directory_updated_at, excluded.directory_updated_at),
			updated_at = excluded.updated_at
	`, message.RoomID, roomKey, nullableText(metadata.RoomNameHash), nullableText(metadata.RoomNameCiphertext), metadata.RoomDirectoryUpdatedAt, nowUnix, nowUnix); err != nil {
		return fmt.Errorf("ensure incremental message room: %w", err)
	}
	if err := assignDefaultCategory(tx, message.RoomID, roomKey, !existingRoom); err != nil {
		return err
	}

	encryptedForJSON, err := marshalJSON(message.EncryptedFor)
	if err != nil {
		return fmt.Errorf("marshal encryptedFor for message %s: %w", message.ID, err)
	}
	versionsJSON, err := marshalJSON(message.Versions)
	if err != nil {
		return fmt.Errorf("marshal versions for message %s: %w", message.ID, err)
	}
	visibleToJSON, err := marshalJSON(message.VisibleTo)
	if err != nil {
		return fmt.Errorf("marshal visibleTo for message %s: %w", message.ID, err)
	}
	userVotesJSON, err := marshalJSON(message.UserVotes)
	if err != nil {
		return fmt.Errorf("marshal userVotes for message %s: %w", message.ID, err)
	}
	var currentVersion interface{}
	if message.CurrentVersion != nil {
		currentVersion = *message.CurrentVersion
	}
	var replyTo interface{}
	if message.ReplyTo != nil {
		replyTo = *message.ReplyTo
	}
	var voteTotal interface{}
	if message.VoteTotal != nil {
		voteTotal = *message.VoteTotal
	}
	if _, err := tx.Exec(`
		INSERT INTO messages (
			message_id, room_id, user_id, created_at, content,
			key_transfer_encrypted_package, key_transfer_from_user_id,
			encrypted_message, encrypted_for_json, versions_json, current_version,
			visible_to_json, reply_to, vote_total, user_votes_json, edited, deleted, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, message.ID, message.RoomID, message.UserID, message.Timestamp, nullableText(message.Content),
		nullableText(message.KeyTransferEncryptedPackage), nullableText(message.KeyTransferFromUserID),
		nullableText(message.EncryptedMessage), nullableText(encryptedForJSON), nullableText(versionsJSON), currentVersion,
		nullableText(visibleToJSON), replyTo, voteTotal, nullableText(userVotesJSON), boolToInt(message.Edited), boolToInt(message.Deleted), nowUnix); err != nil {
		return fmt.Errorf("insert incremental message %s: %w", message.ID, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit incremental message transaction: %w", err)
	}
	tx = nil
	return nil
}

func (s *SQLiteStore) SaveWithIdentity(
	messages Messages,
	rooms []string,
	users map[string]string,
	userPubKeys map[string]string,
	userPubKeysUpdatedAt map[string]int64,
	userIDs map[string]string,
	roomIDs map[string]string,
	roomNameHashes map[string]string,
	roomNameCiphertexts map[string]string,
	usernameCiphertexts map[string]string,
	userDirectoryUpdatedAt map[string]int64,
	roomDirectoryUpdatedAt map[string]int64,
) error {
	return s.saveWithIdentity(messages, rooms, users, userPubKeys, userPubKeysUpdatedAt, userIDs, roomIDs, roomNameHashes, roomNameCiphertexts, usernameCiphertexts, userDirectoryUpdatedAt, roomDirectoryUpdatedAt, "")
}

func (s *SQLiteStore) SaveWithIdentityAfterRoomRemoval(
	messages Messages,
	rooms []string,
	users map[string]string,
	userPubKeys map[string]string,
	userPubKeysUpdatedAt map[string]int64,
	userIDs map[string]string,
	roomIDs map[string]string,
	roomNameHashes map[string]string,
	roomNameCiphertexts map[string]string,
	usernameCiphertexts map[string]string,
	userDirectoryUpdatedAt map[string]int64,
	roomDirectoryUpdatedAt map[string]int64,
	removedRoomID string,
) error {
	if strings.TrimSpace(removedRoomID) == "" {
		return fmt.Errorf("save after room removal: missing room identity")
	}
	return s.saveWithIdentity(messages, rooms, users, userPubKeys, userPubKeysUpdatedAt, userIDs, roomIDs, roomNameHashes, roomNameCiphertexts, usernameCiphertexts, userDirectoryUpdatedAt, roomDirectoryUpdatedAt, removedRoomID)
}

func (s *SQLiteStore) saveWithIdentity(
	messages Messages,
	rooms []string,
	users map[string]string,
	userPubKeys map[string]string,
	userPubKeysUpdatedAt map[string]int64,
	userIDs map[string]string,
	roomIDs map[string]string,
	roomNameHashes map[string]string,
	roomNameCiphertexts map[string]string,
	usernameCiphertexts map[string]string,
	userDirectoryUpdatedAt map[string]int64,
	roomDirectoryUpdatedAt map[string]int64,
	removedRoomID string,
) (returnErr error) {
	start := time.Now()
	s.metrics.saveCalls.Add(1)
	s.metrics.savesInFlight.Add(1)
	messageCount := countMessages(messages)
	s.metrics.messagesExamined.Add(int64(messageCount))
	var transactionStarted time.Time
	defer func() {
		s.metrics.savesInFlight.Add(-1)
		if returnErr != nil {
			s.metrics.saveFailures.Add(1)
		}
		s.metrics.recordDuration(&s.metrics.saveDurationTotalNS, &s.metrics.saveDurationLastNS, &s.metrics.saveDurationMaxNS, time.Since(start))
		if !transactionStarted.IsZero() {
			s.metrics.recordDuration(&s.metrics.transactionTotalNS, &s.metrics.transactionLastNS, &s.metrics.transactionMaxNS, time.Since(transactionStarted))
		}
	}()
	lockStarted := time.Now()
	s.mu.Lock()
	s.metrics.recordDuration(&s.metrics.lockWaitTotalNS, &s.metrics.lockWaitLastNS, &s.metrics.lockWaitMaxNS, time.Since(lockStarted))
	defer s.mu.Unlock()

	if messages == nil {
		messages = make(Messages)
	}
	if rooms == nil {
		rooms = []string{}
	}
	if users == nil {
		users = make(map[string]string)
	}
	if userPubKeys == nil {
		userPubKeys = make(map[string]string)
	}
	if userPubKeysUpdatedAt == nil {
		userPubKeysUpdatedAt = make(map[string]int64)
	}
	if userIDs == nil {
		userIDs = make(map[string]string)
	}
	if roomIDs == nil {
		roomIDs = make(map[string]string)
	}
	if roomNameHashes == nil {
		roomNameHashes = make(map[string]string)
	}
	if roomNameCiphertexts == nil {
		roomNameCiphertexts = make(map[string]string)
	}
	if usernameCiphertexts == nil {
		usernameCiphertexts = make(map[string]string)
	}
	if userDirectoryUpdatedAt == nil {
		userDirectoryUpdatedAt = make(map[string]int64)
	}
	if roomDirectoryUpdatedAt == nil {
		roomDirectoryUpdatedAt = make(map[string]int64)
	}

	nowUnix := time.Now().Unix()

	transactionStarted = time.Now()
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin sqlite transaction: %w", err)
	}
	defer func() {
		if tx != nil {
			_ = tx.Rollback()
		}
	}()

	if _, err := tx.Exec(`CREATE TEMP TABLE IF NOT EXISTS current_message_ids (id TEXT PRIMARY KEY)`); err != nil {
		return fmt.Errorf("create temp message id table: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM current_message_ids`); err != nil {
		return fmt.Errorf("clear temp message id table: %w", err)
	}
	if _, err := tx.Exec(`CREATE TEMP TABLE IF NOT EXISTS current_room_ids (id TEXT PRIMARY KEY)`); err != nil {
		return fmt.Errorf("create temp room id table: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM current_room_ids`); err != nil {
		return fmt.Errorf("clear temp room id table: %w", err)
	}
	if _, err := tx.Exec(`CREATE TEMP TABLE IF NOT EXISTS current_user_ids (id TEXT PRIMARY KEY)`); err != nil {
		return fmt.Errorf("create temp user id table: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM current_user_ids`); err != nil {
		return fmt.Errorf("clear temp user id table: %w", err)
	}

	roomNameByID := make(map[string]string, len(roomIDs))
	for roomName, roomID := range roomIDs {
		roomName = strings.TrimSpace(roomName)
		roomID = strings.TrimSpace(roomID)
		if roomName != "" && roomID != "" {
			roomNameByID[roomID] = roomName
		}
	}

	roomOrder := make(map[string]int, len(rooms)+len(messages))
	nextOrder := 0
	for _, roomName := range rooms {
		trimmed := strings.TrimSpace(roomName)
		if trimmed == "" {
			continue
		}
		if _, seen := roomOrder[trimmed]; !seen {
			roomOrder[trimmed] = nextOrder
			nextOrder++
		}
	}
	for roomName := range messages {
		trimmed := strings.TrimSpace(roomName)
		if trimmed == "" {
			continue
		}
		if _, seen := roomOrder[trimmed]; !seen {
			roomOrder[trimmed] = nextOrder
			nextOrder++
		}
	}

	roomNames := make([]string, 0, len(roomOrder))
	for roomName := range roomOrder {
		roomNames = append(roomNames, roomName)
	}
	sort.Slice(roomNames, func(i, j int) bool {
		return roomOrder[roomNames[i]] < roomOrder[roomNames[j]]
	})

	for _, roomName := range roomNames {
		roomID := strings.TrimSpace(roomIDs[roomName])
		if roomID == "" {
			if strings.HasPrefix(roomName, "@dmid:") {
				roomID = roomName
			} else {
				roomID = uuid.NewString()
			}
			roomIDs[roomName] = roomID
		}
		roomNameByID[roomID] = roomName

		roomHash := roomNameHashForMigration(roomName)
		for hash, hashRoomID := range roomNameHashes {
			if hashRoomID == roomID {
				roomHash = hash
				break
			}
		}

		existingRoom, err := roomExistsForCategory(tx, roomID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`
			INSERT INTO rooms (
				room_id,
				room_key,
				room_name_hash,
				room_name_ciphertext,
				directory_updated_at,
				room_order,
				created_at,
				updated_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(room_id) DO UPDATE SET
				room_key = excluded.room_key,
				room_name_hash = CASE WHEN excluded.directory_updated_at >= rooms.directory_updated_at THEN excluded.room_name_hash ELSE rooms.room_name_hash END,
				room_name_ciphertext = CASE WHEN excluded.directory_updated_at >= rooms.directory_updated_at THEN excluded.room_name_ciphertext ELSE rooms.room_name_ciphertext END,
				directory_updated_at = MAX(rooms.directory_updated_at, excluded.directory_updated_at),
				room_order = excluded.room_order,
				updated_at = excluded.updated_at
		`, roomID, roomName, nullableText(roomHash), nullableText(roomNameCiphertexts[roomID]), roomDirectoryUpdatedAt[roomID], roomOrder[roomName], nowUnix, nowUnix); err != nil {
			return fmt.Errorf("upsert room %s: %w", roomName, err)
		}
		if err := assignDefaultCategory(tx, roomID, roomName, !existingRoom); err != nil {
			return err
		}

		if _, err := tx.Exec(`INSERT OR IGNORE INTO current_room_ids (id) VALUES (?)`, roomID); err != nil {
			return fmt.Errorf("track current room id %s: %w", roomID, err)
		}
	}

	derivedUsernameByID := make(map[string]string, len(userIDs))
	for alias, aliasUserID := range userIDs {
		alias = strings.TrimSpace(alias)
		aliasUserID = strings.TrimSpace(aliasUserID)
		if alias != "" && aliasUserID != "" {
			if _, exists := derivedUsernameByID[aliasUserID]; !exists {
				derivedUsernameByID[aliasUserID] = alias
			}
		}
	}

	currentUserIDs := make(map[string]struct{})
	for userID := range users {
		if trimmed := strings.TrimSpace(userID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}
	for userID := range userPubKeys {
		if trimmed := strings.TrimSpace(userID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}
	for userID := range userPubKeysUpdatedAt {
		if trimmed := strings.TrimSpace(userID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}
	for userID := range usernameCiphertexts {
		if trimmed := strings.TrimSpace(userID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}
	for userID := range userDirectoryUpdatedAt {
		if trimmed := strings.TrimSpace(userID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}
	for _, roomMessages := range messages {
		for _, msg := range roomMessages {
			if trimmed := strings.TrimSpace(msg.UserID); trimmed != "" {
				currentUserIDs[trimmed] = struct{}{}
			}
		}
	}
	for _, aliasUserID := range userIDs {
		if trimmed := strings.TrimSpace(aliasUserID); trimmed != "" {
			currentUserIDs[trimmed] = struct{}{}
		}
	}

	for userID := range currentUserIDs {
		username := strings.TrimSpace(users[userID])
		if username == "" {
			username = strings.TrimSpace(derivedUsernameByID[userID])
		}

		if _, err := tx.Exec(`
			INSERT INTO users (
				user_id,
				username,
				public_key,
				public_key_updated_at,
				username_ciphertext,
				directory_updated_at,
				joined_at,
				updated_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id) DO UPDATE SET
				username = excluded.username,
				public_key = excluded.public_key,
				public_key_updated_at = excluded.public_key_updated_at,
				username_ciphertext = excluded.username_ciphertext,
				directory_updated_at = excluded.directory_updated_at,
				updated_at = excluded.updated_at
			WHERE NOT EXISTS (SELECT 1 FROM username_claims WHERE user_id=excluded.user_id)
		`, userID, username, nullableText(userPubKeys[userID]), userPubKeysUpdatedAt[userID], nullableText(usernameCiphertexts[userID]), userDirectoryUpdatedAt[userID], nowUnix, nowUnix); err != nil {
			return fmt.Errorf("upsert user %s: %w", userID, err)
		}

		if _, err := tx.Exec(`INSERT OR IGNORE INTO current_user_ids (id) VALUES (?)`, userID); err != nil {
			return fmt.Errorf("track current user id %s: %w", userID, err)
		}
	}

	for roomKey, roomMessages := range messages {
		roomKey = strings.TrimSpace(roomKey)
		if roomKey == "" {
			continue
		}

		roomID := strings.TrimSpace(roomIDs[roomKey])
		if roomID == "" {
			if strings.HasPrefix(roomKey, "@dmid:") {
				roomID = roomKey
			} else {
				roomID = uuid.NewString()
			}
			roomIDs[roomKey] = roomID
			roomNameByID[roomID] = roomKey
		}

		if _, err := tx.Exec(`INSERT OR IGNORE INTO current_room_ids (id) VALUES (?)`, roomID); err != nil {
			return fmt.Errorf("track message room id %s: %w", roomID, err)
		}

		for i := range roomMessages {
			msg := roomMessages[i]
			if strings.TrimSpace(msg.ID) == "" {
				msg.ID = uuid.NewString()
			}
			if strings.TrimSpace(msg.RoomID) == "" {
				msg.RoomID = roomID
			}
			if strings.TrimSpace(msg.UserID) == "" {
				msg.UserID = SystemUserID
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO current_user_ids (id) VALUES (?)`, msg.UserID); err != nil {
				return fmt.Errorf("track message user id %s: %w", msg.UserID, err)
			}

			if _, err := tx.Exec(`
				INSERT INTO users (user_id, username, public_key, public_key_updated_at, username_ciphertext, directory_updated_at, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(user_id) DO NOTHING
			`, msg.UserID, "", nil, 0, nil, 0, nowUnix); err != nil {
				return fmt.Errorf("ensure message user %s exists: %w", msg.UserID, err)
			}

			if _, err := tx.Exec(`INSERT OR IGNORE INTO current_message_ids (id) VALUES (?)`, msg.ID); err != nil {
				return fmt.Errorf("track current message id %s: %w", msg.ID, err)
			}

			edited := 0
			if msg.Edited {
				edited = 1
			}
			deleted := 0
			if msg.Deleted {
				deleted = 1
			}

			encryptedForJSON, err := marshalJSON(msg.EncryptedFor)
			if err != nil {
				return fmt.Errorf("marshal encryptedFor for message %s: %w", msg.ID, err)
			}
			versionsJSON, err := marshalJSON(msg.Versions)
			if err != nil {
				return fmt.Errorf("marshal versions for message %s: %w", msg.ID, err)
			}
			visibleToJSON, err := marshalJSON(msg.VisibleTo)
			if err != nil {
				return fmt.Errorf("marshal visibleTo for message %s: %w", msg.ID, err)
			}
			userVotesJSON, err := marshalJSON(msg.UserVotes)
			if err != nil {
				return fmt.Errorf("marshal userVotes for message %s: %w", msg.ID, err)
			}

			var currentVersion interface{}
			if msg.CurrentVersion != nil {
				currentVersion = *msg.CurrentVersion
			}
			var replyTo interface{}
			if msg.ReplyTo != nil {
				replyTo = *msg.ReplyTo
			}
			var voteTotal interface{}
			if msg.VoteTotal != nil {
				voteTotal = *msg.VoteTotal
			}

			if _, err := tx.Exec(`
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
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(message_id) DO UPDATE SET
					room_id = excluded.room_id,
					user_id = excluded.user_id,
					created_at = excluded.created_at,
					content = excluded.content,
					key_transfer_encrypted_package = excluded.key_transfer_encrypted_package,
					key_transfer_from_user_id = excluded.key_transfer_from_user_id,
					encrypted_message = excluded.encrypted_message,
					encrypted_for_json = excluded.encrypted_for_json,
					versions_json = excluded.versions_json,
					current_version = excluded.current_version,
					visible_to_json = excluded.visible_to_json,
					reply_to = excluded.reply_to,
					vote_total = excluded.vote_total,
					user_votes_json = excluded.user_votes_json,
					edited = excluded.edited,
					deleted = excluded.deleted,
					updated_at = excluded.updated_at
				WHERE
					COALESCE(messages.room_id, '') <> COALESCE(excluded.room_id, '')
					OR COALESCE(messages.user_id, '') <> COALESCE(excluded.user_id, '')
					OR messages.created_at <> excluded.created_at
					OR COALESCE(messages.content, '') <> COALESCE(excluded.content, '')
					OR COALESCE(messages.key_transfer_encrypted_package, '') <> COALESCE(excluded.key_transfer_encrypted_package, '')
					OR COALESCE(messages.key_transfer_from_user_id, '') <> COALESCE(excluded.key_transfer_from_user_id, '')
					OR COALESCE(messages.encrypted_message, '') <> COALESCE(excluded.encrypted_message, '')
					OR COALESCE(messages.encrypted_for_json, '') <> COALESCE(excluded.encrypted_for_json, '')
					OR COALESCE(messages.versions_json, '') <> COALESCE(excluded.versions_json, '')
					OR COALESCE(messages.current_version, -1) <> COALESCE(excluded.current_version, -1)
					OR COALESCE(messages.visible_to_json, '') <> COALESCE(excluded.visible_to_json, '')
					OR COALESCE(messages.reply_to, -1) <> COALESCE(excluded.reply_to, -1)
					OR COALESCE(messages.vote_total, -1) <> COALESCE(excluded.vote_total, -1)
					OR COALESCE(messages.user_votes_json, '') <> COALESCE(excluded.user_votes_json, '')
					OR messages.edited <> excluded.edited
					OR messages.deleted <> excluded.deleted
			`,
				msg.ID,
				msg.RoomID,
				msg.UserID,
				msg.Timestamp,
				nullableText(msg.Content),
				nullableText(msg.KeyTransferEncryptedPackage),
				nullableText(msg.KeyTransferFromUserID),
				msg.EncryptedMessage,
				nullableText(encryptedForJSON),
				nullableText(versionsJSON),
				currentVersion,
				nullableText(visibleToJSON),
				replyTo,
				voteTotal,
				nullableText(userVotesJSON),
				edited,
				deleted,
				nowUnix,
			); err != nil {
				return fmt.Errorf("upsert message row %s: %w", msg.ID, err)
			}
		}
	}

	var omittedRooms int
	if err := tx.QueryRow(`
		SELECT COUNT(*) FROM room_category_assignments
		WHERE room_id NOT IN (SELECT id FROM current_room_ids) AND room_id <> ?
	`, removedRoomID).Scan(&omittedRooms); err != nil {
		return fmt.Errorf("check omitted category rooms: %w", err)
	}
	if omittedRooms != 0 {
		return fmt.Errorf("refusing stale room snapshot: %d categorized rooms are missing", omittedRooms)
	}
	if removedRoomID != "" {
		var stillPresent bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM current_room_ids WHERE id = ?)`, removedRoomID).Scan(&stillPresent); err != nil {
			return fmt.Errorf("check removed room identity: %w", err)
		}
		if stillPresent {
			return fmt.Errorf("removed room %q is still present in snapshot", removedRoomID)
		}
	}
	if _, err := tx.Exec(`DELETE FROM messages WHERE message_id NOT IN (SELECT id FROM current_message_ids)`); err != nil {
		return fmt.Errorf("prune stale message rows: %w", err)
	}
	removedAssignments, err := tx.Exec(`DELETE FROM room_category_assignments WHERE room_id NOT IN (SELECT id FROM current_room_ids)`)
	if err != nil {
		return fmt.Errorf("prune stale category assignments: %w", err)
	}
	removedCount, err := removedAssignments.RowsAffected()
	if err != nil {
		return fmt.Errorf("count pruned category assignments: %w", err)
	}
	if removedCount > 0 {
		if _, err := tx.Exec(`UPDATE room_organization SET revision = revision + 1 WHERE id = 1`); err != nil {
			return fmt.Errorf("advance room organization revision: %w", err)
		}
	}
	if _, err := tx.Exec(`DELETE FROM rooms WHERE room_id NOT IN (SELECT id FROM current_room_ids)`); err != nil {
		return fmt.Errorf("prune stale room rows: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM users WHERE user_id NOT IN (SELECT id FROM current_user_ids) AND user_id NOT IN (SELECT user_id FROM username_claims)`); err != nil {
		return fmt.Errorf("prune stale user rows: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit sqlite transaction: %w", err)
	}
	tx = nil

	log.Printf("[SQLiteStore] ✓ State saved to %s", s.filepath)
	elapsed := time.Since(start)
	log.Printf("[metrics][SQLiteStore] op=save path=%s elapsed_us=%d elapsed_ms=%.3f rooms=%d users=%d message_rooms=%d", s.filepath, elapsed.Microseconds(), float64(elapsed.Microseconds())/1000.0, len(roomNames), len(currentUserIDs), len(messages))
	return nil
}
