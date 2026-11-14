package signedauth

import (
	"strings"
	"sync"
	"testing"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
	"github.com/ProtonMail/gopenpgp/v2/helper"
)

func TestCanonicalInputMatchesClientVector(t *testing.T) {
	signer := &Signer{}
	input := signer.CanonicalInput("ws:clientMessage", "tenant", "user", "token", 1000, 2000, 7, "operation-123456", "{}")
	want := "auth-request:v2|d3M6Y2xpZW50TWVzc2FnZQ|dGVuYW50|dXNlcg|dG9rZW4|1000|2000|7|b3BlcmF0aW9uLTEyMzQ1Ng|44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"
	if input != want {
		t.Fatalf("canonical input = %q, want %q", input, want)
	}
}

func TestSignProducesVerifiableDetachedSignature(t *testing.T) {
	privateArmored, err := helper.GenerateKey("performance", "performance@invalid", []byte(""), "rsa", 2048)
	if err != nil {
		t.Fatalf("GenerateKey failed: %v", err)
	}
	signer := &Signer{}
	auth, err := signer.Sign(privateArmored, "ws:clientMessage", "tenant", "user-a", "session-a", `{"roomId":"room-a"}`, "")
	if err != nil {
		t.Fatalf("Sign failed: %v", err)
	}
	if auth["version"] != "auth-request:v2" || auth["operationId"] == "" || auth["sequence"] != uint64(1) {
		t.Fatalf("incomplete auth envelope: %+v", auth)
	}

	input := buildSigningInput("ws:clientMessage", "tenant", "user-a", "session-a", auth["createdAt"].(int64), auth["expiresAt"].(int64), auth["sequence"].(uint64), auth["operationId"].(string), auth["payload"].(string))
	privateKey, err := crypto.NewKeyFromArmored(privateArmored)
	if err != nil {
		t.Fatalf("parse key: %v", err)
	}
	publicKey, err := privateKey.ToPublic()
	if err != nil {
		t.Fatalf("public key: %v", err)
	}
	keyRing, err := crypto.NewKeyRing(publicKey)
	if err != nil {
		t.Fatalf("public key ring: %v", err)
	}
	signature, err := crypto.NewPGPSignatureFromArmored(auth["signature"].(string))
	if err != nil {
		t.Fatalf("parse signature: %v", err)
	}
	if err := keyRing.VerifyDetached(crypto.NewPlainMessageFromString(input), signature, 0); err != nil {
		t.Fatalf("verify signature: %v", err)
	}
	if !strings.Contains(auth["signature"].(string), "BEGIN PGP SIGNATURE") {
		t.Fatal("expected armored detached signature")
	}
	retry, err := signer.Sign(privateArmored, "ws:clientMessage", "tenant", "user-a", "session-a", auth["payload"].(string), auth["operationId"].(string))
	if err != nil || retry["sequence"] != uint64(2) || retry["operationId"] != auth["operationId"] {
		t.Fatalf("retry identity: %+v %v", retry, err)
	}
	if err := keyRing.VerifyDetached(crypto.NewPlainMessageFromString(input+"tampered"), signature, 0); err == nil {
		t.Fatal("tampered signing input accepted")
	}
}

func TestSignRejectsMissingIdentity(t *testing.T) {
	if _, err := new(Signer).Sign("key", "", "tenant", "user", "session", "{}", ""); err == nil {
		t.Fatal("expected missing event to fail")
	}
}

func TestConcurrentSequencesAndDetachedChallengeProof(t *testing.T) {
	privateKey, err := helper.GenerateKey("performance", "performance@invalid", []byte(""), "rsa", 2048)
	if err != nil {
		t.Fatal(err)
	}
	signer := new(Signer)
	sequences := make(chan uint64, 32)
	errors := make(chan error, 32)
	var workers sync.WaitGroup
	for range 32 {
		workers.Go(func() {
			auth, err := signer.Sign(privateKey, "ws:clientMessage", "tenant", "user", "token", "{}", "")
			if err != nil {
				errors <- err
				return
			}
			sequences <- auth["sequence"].(uint64)
		})
	}
	workers.Wait()
	close(sequences)
	close(errors)
	for err := range errors {
		t.Fatal(err)
	}
	seen := make(map[uint64]bool)
	for sequence := range sequences {
		if seen[sequence] {
			t.Fatal("duplicate concurrent sequence")
		}
		seen[sequence] = true
	}
	if len(seen) != 32 {
		t.Fatal("missing concurrent sequences")
	}
	auth, err := signer.Sign(privateKey, "ws:clientMessage", "tenant", "user", "other-token", "{}", "")
	if err != nil || auth["sequence"] != uint64(1) {
		t.Fatalf("session scope: %+v %v", auth, err)
	}
	proof, err := signer.SignText(privateKey, "auth-login:v2|public-challenge")
	if err != nil || !strings.Contains(proof, "BEGIN PGP SIGNATURE") {
		t.Fatalf("challenge proof: %v", err)
	}
}
