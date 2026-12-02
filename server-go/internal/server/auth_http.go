package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

type authHTTPRequestKey struct{}

func (cs *ChatServer) authenticateHTTP(w http.ResponseWriter, r *http.Request) bool {
	if cs.auth == nil || r.Method == http.MethodOptions {
		return true
	}
	route := r.URL.Path
	if index := strings.Index(route, "/api/"); index >= 0 {
		route = route[index:]
	}
	moduleRoute := route == "/api/modules" || strings.HasPrefix(route, "/api/modules/")
	required := moduleRoute || route == "/api/auth" || route == "/api/invites" || route == "/api/invites/revoke" || route == "/api/username-claim" || route == "/api/delete-user" || route == "/api/leave-server"
	if !required && route != "/api/username-availability" {
		return true
	}
	var request signedAuthRequest
	if r.Method == http.MethodGet {
		if json.Unmarshal([]byte(r.Header.Get("X-Chat-Auth")), &request) != nil {
			writeUsernameError(w, 401, "reauthentication_required", "Signed request required")
			return false
		}
	} else {
		maxBytes := int64(600 * 1024)
		if moduleRoute { maxBytes = 2 * 1024 * 1024 }
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBytes))
		if err != nil {
			writeUsernameError(w, 400, "invalid_request", "Invalid authenticated request")
			return false
		}
		var envelope struct {
			Auth      signedAuthRequest `json:"auth"`
			SessionID string            `json:"sessionId"`
		}
		if json.Unmarshal(body, &envelope) != nil {
			writeUsernameError(w, 400, "invalid_request", "Invalid authenticated request")
			return false
		}
		if envelope.Auth.Version == "" && envelope.SessionID == "" && (route == "/api/auth" || !required) {
			r.Body = io.NopCloser(strings.NewReader(string(body)))
			return true
		}
		request = envelope.Auth
	}
	cs.mu.RLock()
	publicKey := cs.userPubKeys[request.UserID]
	cs.mu.RUnlock()
	claims, err := cs.auth.verifyRequest(request, cs.serverID, "http:"+r.Method+":"+r.URL.RequestURI(), publicKey)
	if err != nil {
		writeUsernameError(w, 401, "reauthentication_required", "Invalid, expired, or replayed signed request")
		return false
	}
	var payload map[string]interface{}
	if json.Unmarshal([]byte(request.Payload), &payload) != nil || payload == nil {
		writeUsernameError(w, 400, "invalid_request", "Invalid signed payload")
		return false
	}
	payload["userId"] = claims.UserID
	payload["sessionId"] = request.Session
	encoded, err := json.Marshal(payload)
	if err != nil {
		writeUsernameError(w, 400, "invalid_request", "Invalid signed payload")
		return false
	}
	r.Body = io.NopCloser(strings.NewReader(string(encoded)))
	*r = *r.WithContext(context.WithValue(r.Context(), authHTTPRequestKey{}, request))
	return true
}
