package server

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

func TestAuthRequestCanonicalVector(t *testing.T) {
	request := signedAuthRequest{
		Version: "auth-request:v2", Purpose: "ws:clientMessage", Tenant: "tenant", UserID: "user", Session: "token",
		CreatedAt: 1000, ExpiresAt: 2000, Sequence: 7, OperationID: "operation-123456", Payload: `{}`,
	}
	want := "auth-request:v2|d3M6Y2xpZW50TWVzc2FnZQ|dGVuYW50|dXNlcg|dG9rZW4|1000|2000|7|b3BlcmF0aW9uLTEyMzQ1Ng|44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"
	if got := request.signingInput(); got != want {
		t.Fatalf("canonical signing input: %s", got)
	}
}

func TestAuthSignedRequestBindingAndReplay(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	auth, err := newAuthStore(store)
	if err != nil {
		t.Fatal(err)
	}
	key, err := crypto.GenerateKey("account", "", "x25519", 0)
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := key.GetArmoredPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	keyRing, err := crypto.NewKeyRing(key)
	if err != nil {
		t.Fatal(err)
	}
	token, err := auth.issueSession("tenant", "user")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	request := signedAuthRequest{
		Version: "auth-request:v2", Purpose: "ws:clientMessage", Tenant: "tenant", UserID: "user", Session: token,
		CreatedAt: now.UnixMilli(), ExpiresAt: now.Add(time.Minute).UnixMilli(), Sequence: 10,
		OperationID: "unique-operation-1", Payload: `{"roomId":"room","encryptedMessage":"ciphertext"}`,
	}
	sign := func(request signedAuthRequest) signedAuthRequest {
		t.Helper()
		detached, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(request.signingInput()))
		if err != nil {
			t.Fatal(err)
		}
		request.Signature, err = detached.GetArmored()
		if err != nil {
			t.Fatal(err)
		}
		return request
	}
	request = sign(request)
	for _, mutate := range []func(*signedAuthRequest){
		func(request *signedAuthRequest) { request.Purpose = "http:POST:/api/delete-user" },
		func(request *signedAuthRequest) { request.Tenant = "other" },
		func(request *signedAuthRequest) { request.UserID = "other" },
		func(request *signedAuthRequest) { request.OperationID = "unique-operation-2" },
		func(request *signedAuthRequest) { request.Payload = `{}` },
		func(request *signedAuthRequest) { request.Sequence++ },
		func(request *signedAuthRequest) { request.ExpiresAt++ },
		func(request *signedAuthRequest) { request.CreatedAt++ },
		func(request *signedAuthRequest) { request.Session += "x" },
	} {
		invalid := request
		mutate(&invalid)
		if _, err := auth.verifyRequest(invalid, "tenant", "ws:clientMessage", publicKey); err == nil {
			t.Fatal("tampered request accepted")
		}
	}
	if _, err := auth.verifyRequest(request, "tenant", "ws:clientMessage", publicKey); err != nil {
		t.Fatalf("valid sequence consumed by tampering: %v", err)
	}
	if _, err := auth.verifyRequest(request, "tenant", "ws:clientMessage", publicKey); err != errAuthReplay {
		t.Fatalf("replay: %v", err)
	}
	request.Sequence = 9
	request = sign(request)
	if _, err := auth.verifyRequest(request, "tenant", "ws:clientMessage", publicKey); err != nil {
		t.Fatalf("out-of-order request: %v", err)
	}
	if err := auth.revokeUser("tenant", "user"); err != nil {
		t.Fatal(err)
	}
	request.Sequence = 11
	request = sign(request)
	if _, err := auth.verifyRequest(request, "tenant", "ws:clientMessage", publicKey); err == nil {
		t.Fatal("signed request with revoked session accepted")
	}
}
