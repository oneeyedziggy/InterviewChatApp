package server

import (
	"reflect"
	"testing"
)

func TestMessageReferencePrefersIDWhenTimestampsCollide(t *testing.T) {
	messages := []Message{
		{ID: "first", Timestamp: 42},
		{ID: "second", Timestamp: 42},
	}
	id, timestamp, hasID, hasTimestamp := parseMessageReference(map[string]interface{}{
		"messageId":        " second ",
		"messageTimestamp": float64(42),
	})
	if !hasID || !hasTimestamp || findMessageIndex(messages, id, timestamp) != 1 {
		t.Fatalf("unexpected reference: id=%q timestamp=%d hasID=%v hasTimestamp=%v", id, timestamp, hasID, hasTimestamp)
	}
	id, timestamp, hasID, hasTimestamp = parseMessageReference(map[string]interface{}{
		"messageTimestamp": int64(42),
	})
	if hasID || !hasTimestamp || findMessageIndex(messages, id, timestamp) != 0 {
		t.Fatalf("unexpected timestamp-only reference: id=%q timestamp=%d hasID=%v hasTimestamp=%v", id, timestamp, hasID, hasTimestamp)
	}
}

func TestPayloadMapsDiscardInvalidEntries(t *testing.T) {
	ciphertexts := parseCiphertextMap(map[string]interface{}{
		" user ": " cipher ",
		"empty":  " ",
		"large":  "too-long",
		"wrong":  1,
	}, 6)
	if !reflect.DeepEqual(ciphertexts, map[string]string{"user": "cipher"}) {
		t.Fatalf("unexpected ciphertext map: %#v", ciphertexts)
	}
	timestamps := parseTimestampMap(map[string]interface{}{
		" user ": " 42 ",
		"zero":   0,
		"bad":    "no",
	})
	if !reflect.DeepEqual(timestamps, map[string]int64{"user": 42}) {
		t.Fatalf("unexpected timestamp map: %#v", timestamps)
	}
}
