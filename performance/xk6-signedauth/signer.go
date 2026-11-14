package signedauth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
	"go.k6.io/k6/v2/js/modules"
)

func init() {
	modules.Register("k6/x/signedauth", new(Signer))
}

type Signer struct {
	keyRings  sync.Map
	sequences sync.Map
}

func (signer *Signer) Sign(privateKey, purpose, tenant, userID, sessionID, payload, operationID string) (map[string]interface{}, error) {
	if strings.TrimSpace(purpose) == "" || tenant == "" || userID == "" || sessionID == "" {
		return nil, fmt.Errorf("purpose, tenant, userId, and session are required")
	}
	var object map[string]interface{}
	if len(payload) > 512*1024 || json.Unmarshal([]byte(payload), &object) != nil || object == nil {
		return nil, fmt.Errorf("payload must be a JSON object no larger than 512 KiB")
	}
	if operationID == "" {
		var err error
		operationID, err = secureNonce()
		if err != nil {
			return nil, err
		}
	}
	if len(operationID) < 16 || len(operationID) > 128 {
		return nil, fmt.Errorf("invalid operation ID")
	}
	scope, err := json.Marshal([]string{tenant, userID, sessionID})
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(scope)
	stored, _ := signer.sequences.LoadOrStore(digest, new(atomic.Uint64))
	sequence := stored.(*atomic.Uint64).Add(1)
	if sequence > 1<<53-1 {
		return nil, fmt.Errorf("session sequence exhausted")
	}
	createdAt := time.Now().UnixMilli()
	expiresAt := createdAt + 120000
	signingInput := buildSigningInput(purpose, tenant, userID, sessionID, createdAt, expiresAt, sequence, operationID, payload)
	keyRing, err := signer.keyRing(privateKey)
	if err != nil {
		return nil, err
	}
	signature, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(signingInput))
	if err != nil {
		return nil, fmt.Errorf("sign mutation: %w", err)
	}
	armoredSignature, err := signature.GetArmored()
	if err != nil {
		return nil, fmt.Errorf("armor signature: %w", err)
	}
	return map[string]interface{}{
		"version":     "auth-request:v2",
		"purpose":     purpose,
		"tenant":      tenant,
		"userId":      userID,
		"session":     sessionID,
		"createdAt":   createdAt,
		"expiresAt":   expiresAt,
		"sequence":    sequence,
		"operationId": operationID,
		"payload":     payload,
		"signature":   armoredSignature,
	}, nil
}

func (signer *Signer) CanonicalInput(purpose, tenant, userID, sessionID string, createdAt, expiresAt int64, sequence uint64, operationID, payload string) string {
	return buildSigningInput(purpose, tenant, userID, sessionID, createdAt, expiresAt, sequence, operationID, payload)
}

func (signer *Signer) SignText(privateKey, input string) (string, error) {
	if input == "" || len(input) > 16384 {
		return "", fmt.Errorf("invalid signing input")
	}
	keyRing, err := signer.keyRing(privateKey)
	if err != nil {
		return "", err
	}
	signature, err := keyRing.SignDetached(crypto.NewPlainMessageFromString(input))
	if err != nil {
		return "", err
	}
	return signature.GetArmored()
}

func (signer *Signer) keyRing(armoredPrivateKey string) (*crypto.KeyRing, error) {
	if strings.TrimSpace(armoredPrivateKey) == "" {
		return nil, fmt.Errorf("private key is required")
	}
	digest := sha256.Sum256([]byte(armoredPrivateKey))
	cacheKey := hex.EncodeToString(digest[:])
	if cached, ok := signer.keyRings.Load(cacheKey); ok {
		return cached.(*crypto.KeyRing), nil
	}
	privateKey, err := crypto.NewKeyFromArmored(armoredPrivateKey)
	if err != nil {
		return nil, fmt.Errorf("parse private key: %w", err)
	}
	unlocked, err := privateKey.Unlock([]byte(""))
	if err != nil {
		return nil, fmt.Errorf("unlock private key: %w", err)
	}
	keyRing, err := crypto.NewKeyRing(unlocked)
	if err != nil {
		return nil, fmt.Errorf("create private key ring: %w", err)
	}
	actual, _ := signer.keyRings.LoadOrStore(cacheKey, keyRing)
	return actual.(*crypto.KeyRing), nil
}

func buildSigningInput(purpose, tenant, userID, sessionID string, createdAt, expiresAt int64, sequence uint64, operationID, payload string) string {
	encode := func(value string) string { return base64.RawURLEncoding.EncodeToString([]byte(value)) }
	digest := sha256.Sum256([]byte(payload))
	return strings.Join([]string{
		"auth-request:v2",
		encode(purpose),
		encode(tenant),
		encode(userID),
		encode(sessionID),
		strconv.FormatInt(createdAt, 10),
		strconv.FormatInt(expiresAt, 10),
		strconv.FormatUint(sequence, 10),
		encode(operationID),
		hex.EncodeToString(digest[:]),
	}, "|")
}

func secureNonce() (string, error) {
	bytes := make([]byte, 16)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}
