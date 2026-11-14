package server

import (
	"bytes"
	"path/filepath"
	"testing"
)

func TestAuthOperationDeduplicationAndRetryLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "auth.db")
	store, err := NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	request := signedAuthRequest{Tenant: "tenant", UserID: "user", Purpose: "ws:clientMessage", OperationID: "operation-123456", Payload: `{"roomId":"room"}`}
	prior, err := auth.beginOperation(request)
	if err != nil || prior != nil {
		t.Fatalf("start: %v", err)
	}
	if _, err := auth.beginOperation(request); err != errAuthOutcomeUnknown {
		t.Fatalf("concurrent operation: %v", err)
	}
	if err := auth.finishOperation(request, authOperationResult{Success: true, Body: []byte("original-result")}); err != nil {
		t.Fatal(err)
	}
	var storedResult []byte
	if err := store.db.QueryRow(`SELECT result FROM auth_operations WHERE operation_id = ?`, request.OperationID).Scan(&storedResult); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(storedResult, []byte("original-result")) {
		t.Fatal("operation result stored in plaintext")
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewSQLiteStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err = newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	prior, err = auth.beginOperation(request)
	if err != nil || prior == nil || string(prior.Body) != "original-result" {
		t.Fatalf("persisted outcome: %+v, %v", prior, err)
	}
	conflict := request
	conflict.Payload = `{}`
	if _, err := auth.beginOperation(conflict); err != errAuthOperationConflict {
		t.Fatalf("changed content: %v", err)
	}
	request.OperationID = "operation-retry-1"
	for range authMaxOperationAttempts {
		prior, err := auth.beginOperation(request)
		if err != nil || prior != nil {
			t.Fatalf("retry: %+v, %v", prior, err)
		}
		if err := auth.finishOperation(request, authOperationResult{Retryable: true, Code: "rate_limited"}); err != nil {
			t.Fatal(err)
		}
	}
	prior, err = auth.beginOperation(request)
	if err != nil || prior == nil || prior.Success || prior.Retryable {
		t.Fatalf("retry limit: %+v, %v", prior, err)
	}
	request.OperationID = "new-user-retry-1"
	if prior, err := auth.beginOperation(request); err != nil || prior != nil {
		t.Fatalf("new operation: %+v, %v", prior, err)
	}
}
