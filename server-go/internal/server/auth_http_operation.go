package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

type authResponseRecorder struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (recorder *authResponseRecorder) Header() http.Header { return recorder.header }
func (recorder *authResponseRecorder) WriteHeader(status int) {
	if recorder.status == 0 {
		recorder.status = status
	}
}
func (recorder *authResponseRecorder) Write(body []byte) (int, error) {
	if recorder.status == 0 {
		recorder.status = http.StatusOK
	}
	return recorder.body.Write(body)
}

func (cs *ChatServer) serveAuthenticatedHTTP(w http.ResponseWriter, r *http.Request, handler func(*ChatServer, http.ResponseWriter, *http.Request)) {
	request, signed := r.Context().Value(authHTTPRequestKey{}).(signedAuthRequest)
	if !signed || r.Method == http.MethodGet || strings.HasSuffix(r.URL.Path, "/api/auth") || strings.HasSuffix(r.URL.Path, "/api/username-availability") {
		handler(cs, w, r)
		return
	}
	prior, err := cs.auth.beginOperation(request)
	if err != nil {
		writeUsernameError(w, 409, "outcome_unknown", err.Error())
		return
	}
	if prior != nil {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Chat-Retryable", strconv.FormatBool(prior.Retryable))
		w.WriteHeader(prior.Status)
		_, _ = w.Write(prior.Body)
		return
	}
	recorder := &authResponseRecorder{header: make(http.Header)}
	handler(cs, recorder, r)
	if recorder.status == 0 {
		recorder.status = http.StatusOK
	}
	var payload struct {
		Error string `json:"error"`
		Code  string `json:"code"`
	}
	_ = json.Unmarshal(recorder.body.Bytes(), &payload)
	result := authOperationResult{Success: recorder.status < 400 && payload.Error == "", Retryable: recorder.status == 429, Status: recorder.status, Body: recorder.body.Bytes(), Code: payload.Code, Message: payload.Error}
	if recorder.status >= 500 || cs.auth.finishOperation(request, result) != nil {
		writeUsernameError(w, 503, "outcome_unknown", "Operation outcome could not be confirmed. Check server state before retrying.")
		return
	}
	for key, values := range recorder.header {
		w.Header()[key] = values
	}
	w.Header().Set("X-Chat-Retryable", strconv.FormatBool(result.Retryable))
	w.WriteHeader(result.Status)
	_, _ = w.Write(result.Body)
}
