package server

import "time"

func (cs *ChatServer) issueAuthSession(userID string) (string, error) {
	if cs.auth != nil {
		return cs.auth.issueSession(cs.serverID, userID)
	}
	sessionID := generateSalt()
	cs.sessionCache.Set(sessionID, userID)
	return sessionID, nil
}

func (cs *ChatServer) lookupAuthSession(token string, touch bool) (string, time.Time, bool) {
	if cs.auth != nil {
		claims, expiresAt, err := cs.auth.validateSession(token, cs.serverID, touch)
		return claims.UserID, time.UnixMilli(expiresAt), err == nil
	}
	if touch {
		return cs.sessionCache.Touch(token)
	}
	userID, valid := cs.sessionCache.Get(token)
	return userID, time.Time{}, valid
}
