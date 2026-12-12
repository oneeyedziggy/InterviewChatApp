package server

import (
	"encoding/json"
	"strings"
	"sync"

	wsrt "chat-server-go/websocket"
)

type verifiedSocketAuth struct {
	auth socketMutationAuth
}

type authenticatedSocket struct {
	wsrt.ServerSocket
	server      *ChatServer
	executionMu sync.Mutex
	captureMu   sync.Mutex
	result      *authOperationResult
	operationID string
}

const authOperationResultEvent = "authOperationResult"

type socketDeliveryIdentity struct {
	userID  string
	session string
}

func (cs *ChatServer) authorizeSocketBroadcast(socketID wsrt.SocketID) bool {
	cs.mu.RLock()
	identity, ok := cs.deliverySockets[string(socketID)]
	cs.mu.RUnlock()
	if !ok {
		return false
	}
	userID, _, valid := cs.lookupAuthSession(identity.session, false)
	return valid && userID == identity.userID
}

func (socket *authenticatedSocket) Emit(event string, values ...any) {
	socket.captureMu.Lock()
	if socket.result != nil && len(values) == 1 && event == EventServerActionResult {
		// Tag results with the request's operation so clients can match them
		// without relying on result order.
		if payload, ok := values[0].(map[string]interface{}); ok {
			if _, exists := payload["operationId"]; !exists {
				tagged := make(map[string]interface{}, len(payload)+1)
				for key, value := range payload {
					tagged[key] = value
				}
				tagged["operationId"] = socket.operationID
				values = []any{tagged}
			}
		}
	}
	if socket.result != nil && len(values) == 1 {
		if encoded, err := json.Marshal(values[0]); err == nil {
			socket.result.Events = append(socket.result.Events, authStoredEvent{Event: event, Payload: encoded})
		}
		if event == EventServerActionResult {
			if payload, ok := values[0].(map[string]interface{}); ok {
				if success, ok := payload["success"].(bool); ok && !success {
					socket.result.Success = false
					socket.result.Code, _ = payload["code"].(string)
					socket.result.Message, _ = payload["message"].(string)
					socket.result.Retryable = socket.result.Code == "rate_limited"
				}
			}
		}
	}
	socket.captureMu.Unlock()
	// Sign these action result fields as well as the separate operation outcome.
	if event == EventServerActionResult && len(values) == 1 {
		if payload, ok := values[0].(map[string]interface{}); ok {
			if action, ok := payload["action"].(string); ok && (action == "newRoom" || strings.HasPrefix(action, "clientMls") || strings.HasPrefix(action, "clientCategory")) {
				socket.server.emitSocketSigned(socket.ServerSocket, event, payload)
				return
			}
		}
	}
	socket.ServerSocket.Emit(event, values...)
}

func (socket *authenticatedSocket) operationResult(request signedAuthRequest, result authOperationResult) {
	socket.server.emitSocketSigned(socket.ServerSocket, authOperationResultEvent, map[string]interface{}{"operationId": request.OperationID, "sequence": request.Sequence, "success": result.Success, "retryable": result.Retryable, "code": result.Code, "message": result.Message})
}

func (socket *authenticatedSocket) OnEvent(event string, handler any) {
	callback, ok := handler.(func(interface{}))
	if !ok {
		return
	}
	socket.ServerSocket.OnEvent(event, func(data interface{}) {
		socket.executionMu.Lock()
		defer socket.executionMu.Unlock()
		raw, ok := data.(map[string]interface{})
		if !ok {
			socket.server.emitSocketSigned(socket.ServerSocket, EventServerActionResult, map[string]interface{}{"action": event, "success": false, "code": "invalid_request", "message": "Missing signed request"})
			return
		}
		encoded, err := json.Marshal(raw["auth"])
		var request signedAuthRequest
		if err != nil || json.Unmarshal(encoded, &request) != nil {
			socket.server.emitSocketSigned(socket.ServerSocket, EventServerActionResult, map[string]interface{}{"action": event, "success": false, "code": "invalid_request", "message": "Invalid signed request"})
			return
		}
		socket.server.mu.RLock()
		publicKey := socket.server.userPubKeys[request.UserID]
		socket.server.mu.RUnlock()
		claims, err := socket.server.auth.verifyRequest(request, socket.server.serverID, "ws:"+event, publicKey)
		if err != nil {
			socket.server.emitSocketSigned(socket.ServerSocket, EventServerActionResult, map[string]interface{}{"action": event, "operationId": request.OperationID, "success": false, "code": "unauthorized", "message": "Invalid, expired, or replayed signed request"})
			socket.operationResult(request, authOperationResult{Code: "unauthorized", Message: "Invalid, expired, or replayed signed request"})
			return
		}
		socket.server.mu.Lock()
		if socket.server.deliverySockets == nil {
			socket.server.deliverySockets = make(map[string]socketDeliveryIdentity)
		}
		socket.server.deliverySockets[string(socket.ID())] = socketDeliveryIdentity{userID: claims.UserID, session: request.Session}
		socket.server.mu.Unlock()
		var payload map[string]interface{}
		if json.Unmarshal([]byte(request.Payload), &payload) != nil || payload == nil {
			return
		}
		payload["userId"] = claims.UserID
		payload["sessionId"] = request.Session
		payload["auth"] = verifiedSocketAuth{auth: socketMutationAuth{Version: "v2", Event: event, UserID: claims.UserID, SessionID: request.Session, Timestamp: request.CreatedAt, Nonce: request.OperationID}}
		prior, err := socket.server.auth.beginOperation(request)
		if err != nil {
			socket.operationResult(request, authOperationResult{Code: "outcome_unknown", Message: err.Error()})
			return
		}
		if prior != nil {
			for _, stored := range prior.Events {
				var data interface{}
				if json.Unmarshal(stored.Payload, &data) == nil {
					if payload, ok := data.(map[string]interface{}); ok {
						delete(payload, "serverAuth")
					}
					socket.server.emitSocketSigned(socket.ServerSocket, stored.Event, data)
				}
			}
			socket.operationResult(request, *prior)
			return
		}
		result := authOperationResult{Success: true}
		socket.captureMu.Lock()
		socket.result = &result
		socket.operationID = request.OperationID
		socket.captureMu.Unlock()
		defer func() {
			socket.captureMu.Lock()
			socket.result = nil
			socket.captureMu.Unlock()
			if recover() != nil {
				socket.operationResult(request, authOperationResult{Code: "outcome_unknown", Message: "Operation interrupted. Check server state before retrying."})
			}
		}()
		callback(payload)
		socket.captureMu.Lock()
		socket.result = nil
		socket.captureMu.Unlock()
		if result.Code == "persistence_failed" || socket.server.auth.finishOperation(request, result) != nil {
			socket.operationResult(request, authOperationResult{Code: "outcome_unknown", Message: "Operation outcome could not be confirmed. Check server state before retrying."})
			return
		}
		socket.operationResult(request, result)
	})
}
