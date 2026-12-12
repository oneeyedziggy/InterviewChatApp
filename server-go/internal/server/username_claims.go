package server

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/ProtonMail/gopenpgp/v2/crypto"
)

type usernameRequest struct {
	UsernameClaim
	UsernameLength int64 `json:"usernameLength"`
	SessionID string `json:"sessionId"`
	InviteCode string `json:"inviteCode"`
	PublicKey string `json:"publicKey"`
	Signature string `json:"signature"`
	Timestamp int64 `json:"timestamp"`
	Nonce string `json:"nonce"`
}

func validUsernameClaim(hash, ciphertext string, version int, requireCiphertext bool) bool {
	decoded,err := hex.DecodeString(hash)
	return err == nil && len(decoded)==32 && hash==strings.ToLower(hash) && (version==0 || version==1) && (!requireCiphertext || strings.TrimSpace(ciphertext)!="") && len(ciphertext)<=maxIdentityCiphertextBytes
}

func usernameError(w http.ResponseWriter, err error) {
	code,status,message := "persistence_failed",http.StatusInternalServerError,"Failed to persist username claim"
	switch {
	case errors.Is(err,ErrUsernameTaken): code,status,message="username_taken",http.StatusConflict,"Username already exists. Please use a different username."
	case errors.Is(err,ErrIdentityConflict): code,status,message="identity_conflict",http.StatusConflict,"Account already exists. Please sign in with the original keypair."
	case errors.Is(err,ErrInvalidInvite): code,status,message="invalid_invite",http.StatusForbidden,"This invite has expired, or this was never a valid server."
	}
	writeUsernameError(w,status,code,message)
}

func writeUsernameError(w http.ResponseWriter,status int,code,message string) {
	w.Header().Set("Content-Type","application/json")
	w.Header().Set("Cache-Control","no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"code":code,"error":message})
}

func (cs *ChatServer) allowUsernameRequest(r *http.Request) bool {
	host,_,err := net.SplitHostPort(r.RemoteAddr)
	if err != nil { host=r.RemoteAddr }
	now := time.Now()
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if cs.usernameRequests==nil { cs.usernameRequests=make(map[string]usernameRateWindow) }
	for key,window := range cs.usernameRequests { if now.Sub(window.Started)>=time.Minute { delete(cs.usernameRequests,key) } }
	window := cs.usernameRequests[host]
	if window.Started.IsZero() { window.Started=now }
	if window.Count>=60 || (len(cs.usernameRequests)>=4096 && window.Count==0) { return false }
	window.Count++
	cs.usernameRequests[host]=window
	return true
}

func (cs *ChatServer) verifyUsernameProof(key string, parts []any, timestamp int64, nonce, signature string) bool {
	now := time.Now()
	if timestamp<now.Add(-5*time.Minute).UnixMilli() || timestamp>now.Add(5*time.Minute).UnixMilli() || len(nonce)<1 || len(nonce)>128 || len(signature)>32*1024 { return false }
	publicKey,err := crypto.NewKeyFromArmored(key)
	if err != nil { return false }
	ring,err := crypto.NewKeyRing(publicKey)
	if err != nil { return false }
	sig,err := crypto.NewPGPSignatureFromArmored(signature)
	if err != nil { return false }
	encoded,err := json.Marshal(parts)
	if err != nil { return false }
	if ring.VerifyDetached(crypto.NewPlainMessage(encoded),sig,now.Unix())!=nil { return false }
	proofID := key+"\x00"+nonce
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if cs.usernameProofs==nil { cs.usernameProofs=make(map[string]time.Time) }
	for id,expires := range cs.usernameProofs { if !expires.After(now) { delete(cs.usernameProofs,id) } }
	if _,exists := cs.usernameProofs[proofID]; exists { return false }
	if len(cs.usernameProofs)>=10000 { return false }
	cs.usernameProofs[proofID]=now.Add(10*time.Minute)
	return true
}

func (cs *ChatServer) handleUsernameAvailability(w http.ResponseWriter,r *http.Request) {
	cs.handleUsernameRequest(w,r,false)
}

func (cs *ChatServer) handleUsernameClaim(w http.ResponseWriter,r *http.Request) {
	cs.handleUsernameRequest(w,r,true)
}

func (cs *ChatServer) handleUsernameRequest(w http.ResponseWriter,r *http.Request, replace bool) {
	w.Header().Set("Content-Type","application/json")
	w.Header().Set("Cache-Control","no-store")
	w.Header().Set("Access-Control-Allow-Origin","*")
	w.Header().Set("Access-Control-Allow-Headers","Content-Type")
	w.Header().Set("Access-Control-Allow-Methods","POST, OPTIONS")
	if r.Method==http.MethodOptions { return }
	if r.Method!=http.MethodPost { writeUsernameError(w,405,"invalid_request","Method not allowed"); return }
	if !cs.allowUsernameRequest(r) { writeUsernameError(w,429,"rate_limited","Too many requests"); return }
	var req usernameRequest
	r.Body=http.MaxBytesReader(w,r.Body,512*1024)
	if json.NewDecoder(r.Body).Decode(&req)!=nil || !validUsernameClaim(req.UsernameHash,req.UsernameCiphertext,req.UsernamePolicyVersion,replace) {
		writeUsernameError(w,400,"invalid_username_claim","Invalid username claim"); return
	}
	if !validNameLength(req.UsernameLength) {
		writeUsernameError(w,400,"invalid_name_length","Username must be between 1 and 100 characters"); return
	}
	cs.registrationMu.Lock()
	defer cs.registrationMu.Unlock()
	self := ""
	if req.UserID!="" && cs.isSessionAuthorizedForUser(req.SessionID,req.UserID) { self=req.UserID }
	if !replace && self=="" && req.Signature!="" {
		cs.mu.RLock()
		key := cs.userPubKeys[req.UserID]
		cs.mu.RUnlock()
		if key=="" || !cs.verifyUsernameProof(key,[]any{"username-availability:v2",cs.serverID,req.UserID,req.UsernameHash,req.Timestamp,req.Nonce,req.UsernameLength},req.Timestamp,req.Nonce,req.Signature) {
			writeUsernameError(w,401,"unauthorized","Invalid account proof"); return
		}
		self=req.UserID
	}
	if replace {
		if self=="" { writeUsernameError(w,401,"unauthorized","Invalid session"); return }
		req.UsernamePolicyVersion=1
		claim,err := cs.store.ReplaceUsername(req.UsernameClaim)
		if err != nil { usernameError(w,err); return }
		cs.publishUsernameClaim(claim,"")
		_ = json.NewEncoder(w).Encode(claim)
		return
	}
	if self=="" {
		hasUsers,err := cs.store.HasAnyUsers()
		if err != nil { usernameError(w,err); return }
		if hasUsers {
			valid,err := cs.store.ValidUsernameInvite(req.InviteCode)
			if err != nil { usernameError(w,err); return }
			if !valid { usernameError(w,ErrInvalidInvite); return }
		}
	}
	available,err := cs.store.UsernameAvailable(req.UsernameHash,self)
	if err != nil { usernameError(w,err); return }
	_ = json.NewEncoder(w).Encode(map[string]bool{"available":available})
}

func (cs *ChatServer) publishUsernameClaim(claim UsernameClaim, publicKey string) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if cs.usernameClaims==nil { cs.usernameClaims=make(map[string]UsernameClaim) }
	if old,ok := cs.usernameClaims[claim.UserID]; ok { delete(cs.usernameHashes,old.UsernameHash) }
	cs.usernameClaims[claim.UserID]=claim
	cs.usernameHashes[claim.UsernameHash]=claim.UserID
	cs.usernameCiphertexts[claim.UserID]=claim.UsernameCiphertext
	cs.userDirectoryUpdatedAt[claim.UserID]=claim.Revision
	if publicKey!="" {
		cs.userPubKeys[claim.UserID]=publicKey
		cs.userPubKeysUpdatedAt[claim.UserID]=claim.Revision
		cs.userJoinedAt[claim.UserID]=time.Now().Unix()
	}
}

func (cs *ChatServer) registerUsernameLogin(w http.ResponseWriter,r *http.Request,req LoginRequest) {
	if !validNameLength(req.UsernameLength) {
		writeUsernameError(w,400,"invalid_name_length","Username must be between 1 and 100 characters"); return
	}
	if !validUsernameClaim(req.UsernameHash,req.UsernameCiphertext,req.UsernamePolicyVersion,true) {
		writeUsernameError(w,400,"invalid_username_claim","Invalid username claim"); return
	}
	if _,err := crypto.NewKeyFromArmored(req.PublicKey); err != nil {
		writeUsernameError(w,400,"invalid_username_claim","Invalid public key"); return
	}
	if !cs.allowUsernameRequest(r) { writeUsernameError(w,429,"rate_limited","Too many requests"); return }
	if !cs.verifyUsernameProof(req.PublicKey,[]any{"username-register:v2",cs.usernameNamespace,req.UserID,req.UsernameHash,req.UsernameCiphertext,req.Timestamp,req.Nonce,req.UsernameLength},req.Timestamp,req.Nonce,req.Signature) {
		writeUsernameError(w,401,"unauthorized","Invalid registration proof"); return
	}
	claim,existing,err := cs.store.RegisterUsername(Registration{UsernameClaim:UsernameClaim{UserID:req.UserID,UsernameHash:req.UsernameHash,UsernameCiphertext:req.UsernameCiphertext,UsernamePolicyVersion:1},PublicKey:req.PublicKey,InviteCode:req.InviteCode})
	if err != nil { usernameError(w,err); return }
	if existing { writeUsernameError(w,409,"identity_conflict","Account already exists. Sign in first."); return }
	cs.publishUsernameClaim(claim,req.PublicKey)
	sessionID, err := cs.issueAuthSession(req.UserID)
	if err != nil { writeUsernameError(w,500,"session_unavailable","Unable to issue session"); return }
	cs.setUser(req.UserID,sessionID)
	_ = json.NewEncoder(w).Encode(LoginResponse{SessionID:sessionID,UserID:req.UserID,ServerPublicKey:cs.serverPublicKey})
}