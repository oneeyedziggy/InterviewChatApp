package server

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

func NewStateStore(path string) (StateStore, error) {
	return NewSQLiteStore(path)
}

type StateStore interface {
	UsernameNamespace(proposed string) (string, error)
	UsernameClaims() (map[string]UsernameClaim, error)
	RegisterUsername(Registration) (UsernameClaim, bool, error)
	ReplaceUsername(UsernameClaim) (UsernameClaim, error)
	UsernameAvailable(hash, self string) (bool, error)
	ValidUsernameInvite(code string) (bool, error)
	RemoveUsername(userID string) error
	Save(messages Messages, rooms []string, users map[string]string, userPubKeys map[string]string) error
	SaveMessage(message Message, metadata MessagePersistenceMetadata) error
	SaveWithIdentity(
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
	) error
	SaveWithIdentityAfterRoomRemoval(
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
	) error
	Load() (Messages, []string, map[string]string, map[string]string, map[string]int64, map[string]string, map[string]string, map[string]string, map[string]string, map[string]string, map[string]int64, map[string]int64, error)
	LoadRoomOrganization() (RoomOrganization, error)
	CreateRoomCategory(ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, string, error)
	MoveRoomCategory(roomID, categoryID string, expectedRevision int64) (RoomOrganization, error)
	RefreshCategoryCiphertext(categoryID, ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, error)
	RenameRoomCategory(categoryID, ciphertext string, updatedAt, expectedRevision int64) (RoomOrganization, error)
	DeleteRoomCategory(categoryID, destinationID string, expectedRevision int64) (RoomOrganization, error)
	ReorderRoomCategory(categoryID, beforeID string, expectedRevision int64) (RoomOrganization, error)
	ReorderCategoryRoom(categoryID, roomID, beforeID string, expectedRevision int64) (RoomOrganization, error)
	CreateRegularRoom(room RegularRoomCreation) (RoomOrganization, error)
	RenameRegularRoom(roomID, ciphertext, nameHash string, expectedUpdatedAt, updatedAt int64) error
	DeleteRegularRoom(roomID string, expectedRevision int64) (RoomOrganization, error)
	RoomCreatedAt() (map[string]int64, error)
	UserJoinedAt() (map[string]int64, error)
	SetInvitedBy(userID, invitedByUserID string) error
	HasAnyUsers() (bool, error)
	CreateInvite(codeHash, createdByUserID string, createdAt, expiresAt int64) (string, error)
	ListInvites() ([]InviteSummary, error)
	RevokeInvite(inviteID string) error
	ActiveInvitesByUser(userID string) (int, error)
	ConsumeInvite(codeHash string, now int64) (createdByUserID string, ok bool, err error)
	QueueAccessGrantRequest(requestingUserID, originalSenderID, originalRoomID string, messageTimestamp, createdAt int64) error
	PendingAccessGrantRequestsForUser(userID string) ([]AccessGrantRequest, error)
	CompleteAccessGrantRequest(requestID string) error
}

type MessagePersistenceMetadata struct {
	RoomKey                string
	RoomNameHash           string
	RoomNameCiphertext     string
	RoomDirectoryUpdatedAt int64
	UserPublicKey          string
	UserPublicKeyUpdatedAt int64
	UsernameCiphertext     string
	UserDirectoryUpdatedAt int64
}

func roomNameHashForMigration(roomName string) string {
	normalized := strings.TrimSpace(strings.ToLower(roomName))
	if normalized == "" {
		return ""
	}
	hash := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(hash[:])
}
