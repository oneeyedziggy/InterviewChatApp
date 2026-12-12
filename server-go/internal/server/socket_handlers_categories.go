package server

import (
	"errors"
	"log"
	"math"
	"strconv"

	wsrt "chat-server-go/websocket"
)

func categoryInteger(raw interface{}) (int64, bool) {
	switch value := raw.(type) {
	case int:
		return int64(value), value >= 0
	case int64:
		return value, value >= 0
	case float64:
		if value < 0 || value > 9007199254740991 || math.Trunc(value) != value {
			return 0, false
		}
		return int64(value), true
	case string:
		parsed, err := strconv.ParseInt(value, 10, 64)
		return parsed, err == nil && parsed >= 0
	default:
		return 0, false
	}
}

func (cs *ChatServer) emitRoomOrganization(socket wsrt.ServerSocket, nsp *wsrt.Namespace, organization RoomOrganization) {
	payload := map[string]interface{}{"organization": organization}
	cs.emitNamespaceSigned(nsp, EventServerRoomOrganization, payload)
	cs.emitSocketSigned(socket, EventServerRoomOrganization, payload)
}

func categoryActionResult(socket wsrt.ServerSocket, action string, success bool, code, message string, categoryID string) {
	result := map[string]interface{}{"action": action, "success": success, "code": code, "message": message}
	if categoryID != "" {
		result["categoryId"] = categoryID
	}
	socket.Emit(EventServerActionResult, result)
}

func (cs *ChatServer) categoryMutationError(socket wsrt.ServerSocket, action string, err error) {
	switch {
	case errors.Is(err, errStaleOrganization):
		organization, loadErr := cs.store.LoadRoomOrganization()
		if loadErr == nil {
			cs.emitSocketSigned(socket, EventServerRoomOrganization, map[string]interface{}{"organization": organization})
		} else {
			log.Printf("[category] failed to load organization after stale request: %v", loadErr)
		}
		categoryActionResult(socket, action, false, "stale_revision", "Room organization changed; refresh and retry", "")
	case errors.Is(err, errInvalidCategory), errors.Is(err, errInvalidRoom):
		categoryActionResult(socket, action, false, "invalid_request", "Invalid category or regular room", "")
	default:
		log.Printf("[category] %s persistence failed: %v", action, err)
		categoryActionResult(socket, action, false, "persistence_failed", "Unable to confirm category persistence", "")
	}
}

func (cs *ChatServer) handleCategoryCreate(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryCreate, false, "invalid_request", "Invalid category request", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryCreate, []string{"labelCiphertext", "directoryUpdatedAt", "revision", "nameLength"}); !ok {
		return
	}
	if !validPayloadNameLength(payload) {
		categoryActionResult(socket, EventClientCategoryCreate, false, "invalid_name_length", "Category name must be between 1 and 100 characters", "")
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	updatedAt, timeOK := categoryInteger(payload["directoryUpdatedAt"])
	if !ok || !timeOK || updatedAt == 0 {
		categoryActionResult(socket, EventClientCategoryCreate, false, "invalid_request", "Invalid category revision or timestamp", "")
		return
	}
	organization, id, err := cs.store.CreateRoomCategory(parseStringField(payload, "labelCiphertext"), updatedAt, revision)
	if err != nil {
		cs.categoryMutationError(socket, EventClientCategoryCreate, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, EventClientCategoryCreate, true, "ok", "Category created", id)
}

func (cs *ChatServer) handleCategoryMoveRoom(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryMoveRoom, false, "invalid_request", "Invalid room move request", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryMoveRoom, []string{"roomId", "categoryId", "revision"}); !ok {
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	roomID, categoryID := parseStringField(payload, "roomId"), parseStringField(payload, "categoryId")
	if !ok || roomID == "" || categoryID == "" {
		categoryActionResult(socket, EventClientCategoryMoveRoom, false, "invalid_request", "Invalid room, category, or revision", "")
		return
	}
	organization, err := cs.store.MoveRoomCategory(roomID, categoryID, revision)
	if err != nil {
		cs.categoryMutationError(socket, EventClientCategoryMoveRoom, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, EventClientCategoryMoveRoom, true, "ok", "Room moved", "")
}

func (cs *ChatServer) handleCategoryRefresh(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryRefresh, false, "invalid_request", "Invalid category refresh", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryRefresh, []string{"categoryId", "labelCiphertext", "directoryUpdatedAt", "revision"}); !ok {
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	updatedAt, timeOK := categoryInteger(payload["directoryUpdatedAt"])
	categoryID := parseStringField(payload, "categoryId")
	if !ok || !timeOK || updatedAt == 0 || categoryID == "" {
		categoryActionResult(socket, EventClientCategoryRefresh, false, "invalid_request", "Invalid category refresh fields", "")
		return
	}
	organization, err := cs.store.RefreshCategoryCiphertext(categoryID, parseStringField(payload, "labelCiphertext"), updatedAt, revision)
	if err != nil {
		cs.categoryMutationError(socket, EventClientCategoryRefresh, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, EventClientCategoryRefresh, true, "ok", "Category directory refreshed", "")
}

func (cs *ChatServer) handleCategoryRename(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryRename, false, "invalid_request", "Invalid category rename", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryRename, []string{"categoryId", "labelCiphertext", "directoryUpdatedAt", "revision", "nameLength"}); !ok {
		return
	}
	if !validPayloadNameLength(payload) {
		categoryActionResult(socket, EventClientCategoryRename, false, "invalid_name_length", "Category name must be between 1 and 100 characters", "")
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	updatedAt, timeOK := categoryInteger(payload["directoryUpdatedAt"])
	if !ok || !timeOK || updatedAt == 0 {
		categoryActionResult(socket, EventClientCategoryRename, false, "invalid_request", "Invalid category rename fields", "")
		return
	}
	organization, err := cs.store.RenameRoomCategory(parseStringField(payload, "categoryId"), parseStringField(payload, "labelCiphertext"), updatedAt, revision)
	if err != nil {
		cs.categoryMutationError(socket, EventClientCategoryRename, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, EventClientCategoryRename, true, "ok", "Category renamed", "")
}

func (cs *ChatServer) handleCategoryDelete(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace) {
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, EventClientCategoryDelete, false, "invalid_request", "Invalid category deletion", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, EventClientCategoryDelete, []string{"categoryId", "destinationId", "revision"}); !ok {
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	if !ok {
		categoryActionResult(socket, EventClientCategoryDelete, false, "invalid_request", "Invalid category revision", "")
		return
	}
	organization, err := cs.store.DeleteRoomCategory(parseStringField(payload, "categoryId"), parseStringField(payload, "destinationId"), revision)
	if err != nil {
		cs.categoryMutationError(socket, EventClientCategoryDelete, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, EventClientCategoryDelete, true, "ok", "Category deleted", "")
}

func (cs *ChatServer) handleCategoryReorder(socket wsrt.ServerSocket, data interface{}, nsp *wsrt.Namespace, room bool) {
	action := EventClientCategoryReorder
	claims := []string{"categoryId", "beforeId", "revision"}
	if room {
		action = EventClientCategoryReorderRoom
		claims = []string{"categoryId", "roomId", "beforeId", "revision"}
	}
	payload, ok := data.(map[string]interface{})
	if !ok {
		categoryActionResult(socket, action, false, "invalid_request", "Invalid reorder request", "")
		return
	}
	if _, ok := cs.verifySignedMutation(socket, payload, action, claims); !ok {
		return
	}
	revision, ok := categoryInteger(payload["revision"])
	beforeID := parseStringField(payload, "beforeId")
	if !ok || beforeID == "" {
		categoryActionResult(socket, action, false, "invalid_request", "Invalid reorder fields", "")
		return
	}
	if beforeID == "@end" {
		beforeID = ""
	}
	var organization RoomOrganization
	var err error
	if room {
		organization, err = cs.store.ReorderCategoryRoom(parseStringField(payload, "categoryId"), parseStringField(payload, "roomId"), beforeID, revision)
	} else {
		organization, err = cs.store.ReorderRoomCategory(parseStringField(payload, "categoryId"), beforeID, revision)
	}
	if err != nil {
		cs.categoryMutationError(socket, action, err)
		return
	}
	cs.emitRoomOrganization(socket, nsp, organization)
	categoryActionResult(socket, action, true, "ok", "Shared order updated", "")
}
