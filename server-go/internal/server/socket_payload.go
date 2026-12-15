package server

import (
	"strconv"
	"strings"
)

const (
	maxMessageTextBytes             = 1000
	messageCiphertextExpansionRatio = 3.3
	maxMessageCiphertextBytes       = int(float64(maxMessageTextBytes) * messageCiphertextExpansionRatio)
	maxIdentityCiphertextBytes      = 16384
)

func exceedsMessageTextLimit(value string) bool {
	return len([]byte(value)) > maxMessageTextBytes
}

func exceedsMessageCiphertextLimit(value string) bool {
	return len([]byte(value)) > maxMessageCiphertextBytes
}

func parseMessageReference(raw map[string]interface{}) (string, int64, bool, bool) {
	messageID := ""
	if rawID, ok := raw["messageId"]; ok {
		if id, ok := rawID.(string); ok {
			messageID = strings.TrimSpace(id)
		}
	}

	var messageTimestamp int64
	hasTimestamp := false
	if rawTimestamp, ok := raw["messageTimestamp"]; ok {
		switch value := rawTimestamp.(type) {
		case float64:
			messageTimestamp = int64(value)
			hasTimestamp = true
		case int64:
			messageTimestamp = value
			hasTimestamp = true
		case int:
			messageTimestamp = int64(value)
			hasTimestamp = true
		}
	}

	return messageID, messageTimestamp, messageID != "", hasTimestamp
}

func findMessageIndex(messages []Message, messageID string, messageTimestamp int64) int {
	if messageID != "" {
		for i := range messages {
			if messages[i].ID == messageID {
				return i
			}
		}
	}

	for i := range messages {
		if messages[i].Timestamp == messageTimestamp {
			return i
		}
	}

	return -1
}

func parseStringList(raw interface{}) []string {
	items, ok := raw.([]interface{})
	if !ok {
		return nil
	}

	result := make([]string, 0, len(items))
	seen := make(map[string]struct{})
	for _, item := range items {
		value, ok := item.(string)
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}

	return result
}

func parseCiphertextMap(raw interface{}, maxValueBytes int) map[string]string {
	source, ok := raw.(map[string]interface{})
	if !ok {
		return nil
	}

	result := make(map[string]string, len(source))
	for key, value := range source {
		normalizedKey := strings.TrimSpace(key)
		if normalizedKey == "" {
			continue
		}
		text, ok := value.(string)
		if !ok {
			continue
		}
		normalizedValue := strings.TrimSpace(text)
		if normalizedValue == "" {
			continue
		}
		if maxValueBytes > 0 && len([]byte(normalizedValue)) > maxValueBytes {
			continue
		}
		result[normalizedKey] = normalizedValue
	}

	if len(result) == 0 {
		return nil
	}

	return result
}

func parseTimestampMap(raw interface{}) map[string]int64 {
	source, ok := raw.(map[string]interface{})
	if !ok {
		return nil
	}

	result := make(map[string]int64, len(source))
	for key, value := range source {
		normalizedKey := strings.TrimSpace(key)
		if normalizedKey == "" {
			continue
		}

		var ts int64
		switch typed := value.(type) {
		case float64:
			ts = int64(typed)
		case int64:
			ts = typed
		case int:
			ts = int64(typed)
		case string:
			parsed, err := strconv.ParseInt(strings.TrimSpace(typed), 10, 64)
			if err != nil {
				continue
			}
			ts = parsed
		default:
			continue
		}

		if ts > 0 {
			result[normalizedKey] = ts
		}
	}

	if len(result) == 0 {
		return nil
	}

	return result
}

func parseStringField(raw map[string]interface{}, key string) string {
	value, _ := raw[key].(string)
	return strings.TrimSpace(value)
}
