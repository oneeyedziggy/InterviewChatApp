package server

const maxNameLength = 100

func validNameLength(length int64) bool {
	return length > 0 && length <= maxNameLength
}

func validPayloadNameLength(payload map[string]interface{}) bool {
	length, ok := categoryInteger(payload["nameLength"])
	return ok && validNameLength(length)
}
