package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
)

type moduleEventRateWindow struct { started int64; count int }

func (cs *ChatServer) acceptModuleEventRate(userID string) bool {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	now := time.Now().UnixMilli()
	if cs.moduleEventRates == nil { cs.moduleEventRates = map[string]moduleEventRateWindow{} }
	if len(cs.moduleEventRates) >= 4096 {
		for id, window := range cs.moduleEventRates { if now-window.started >= 60000 { delete(cs.moduleEventRates,id) } }
		if _,known := cs.moduleEventRates[userID]; !known && len(cs.moduleEventRates) >= 4096 { return false }
	}
	window := cs.moduleEventRates[userID]
	if now-window.started >= 1000 { window = moduleEventRateWindow{started:now} }
	window.count++
	cs.moduleEventRates[userID] = window
	return window.count <= 30
}

func (cs *ChatServer) handleModuleEvents(w http.ResponseWriter, r *http.Request, request signedAuthRequest) {
	store, ok := cs.store.(interface {
		RoomDisplay(string) (*RoomDisplay,error)
		AppendModuleEvent(string,ModuleEvent) (ModuleEvent,error)
		ModuleEvents(string,int64) ([]ModuleEvent,error)
	})
	if !ok { writeUsernameError(w,503,"store_unavailable","Module event storage unavailable"); return }
	var event ModuleEvent
	roomID := r.URL.Query().Get("roomId")
	if r.Method == http.MethodPost {
		if json.NewDecoder(r.Body).Decode(&event) != nil { writeUsernameError(w,400,"invalid_request","Invalid module event"); return }
		roomID = event.RoomID
	} else if r.Method != http.MethodGet {
		w.Header().Set("Allow","GET, POST")
		http.Error(w,"method not allowed",http.StatusMethodNotAllowed)
		return
	}
	cs.mu.RLock()
	room, exists := cs.roomsByID[roomID]
	visible := exists && isRoomVisibleToUser(cs.messages,room,request.UserID)
	recipients := []string{}
	if visible {
		for userID := range cs.userPubKeys {
			if isRoomVisibleToUser(cs.messages,room,userID) { recipients = append(recipients,userID) }
		}
	}
	cs.mu.RUnlock()
	if !visible { http.NotFound(w,r); return }
	if r.Method == http.MethodGet {
		after := int64(0)
		if cursor := r.URL.Query().Get("after"); cursor != "" {
			var err error
			after,err = strconv.ParseInt(cursor,10,64)
			if err != nil || after < 0 { writeUsernameError(w,400,"invalid_cursor","Invalid module cursor"); return }
		}
		events,err := store.ModuleEvents(roomID,after)
		if err != nil { writeUsernameError(w,503,"store_unavailable","Module history unavailable"); return }
		w.Header().Set("Content-Type","application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"events":events,"hasMore":len(events)==200})
		return
	}
	if !cs.acceptModuleEventRate(request.UserID) { writeUsernameError(w,429,"rate_limited","Module event rate exceeded"); return }
	display,err := store.RoomDisplay(roomID)
	if err != nil || display == nil || display.ModuleID != event.ModuleID || display.Digest != event.Digest {
		writeUsernameError(w,403,"display_mismatch","Module event does not match the room display"); return
	}
	event.ID = uuid.NewString()
	event.SenderUserID = request.UserID
	operationKey,_ := json.Marshal([]string{request.UserID,request.OperationID})
	event,err = store.AppendModuleEvent(string(operationKey),event)
	if err != nil { writeUsernameError(w,400,"invalid_event","Module event failed validation or quota checks"); return }
	if cs.defaultNsp != nil { cs.sendToUserIDs(cs.defaultNsp,recipients,EventServerModuleEvent,map[string]interface{}{"moduleEvent":event}) }
	w.Header().Set("Content-Type","application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"eventId":event.ID,"sequence":event.Sequence,"createdAt":event.CreatedAt})
}