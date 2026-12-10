package main

import (
	"strings"
	"sync"
)

const (
	runtimeStoragePrefix        = "runtime/"
	chatUpdatedNoticeRuntimeKey = "ui/notice/chat-updated"
)

type runtimeStore struct {
	mu     sync.RWMutex
	values map[string]any
}

func newRuntimeStore() *runtimeStore {
	return &runtimeStore{values: map[string]any{}}
}

// runtimeLogicalKey marks the boundary between durable business writes and
// runtime-only coordination data. Values under runtime/ are locks, notices, and
// other UI/backend handshake facts; they must stay in the backend runtime root
// instead of being projected into e-b business storage. Keeping this boundary
// explicit prevents temporary UI coordination from silently becoming durable
// domain state.
func runtimeLogicalKey(storageKey string) (string, bool) {
	key := strings.TrimSpace(storageKey)
	if !strings.HasPrefix(key, runtimeStoragePrefix) {
		return "", false
	}
	logicalKey := strings.TrimPrefix(key, runtimeStoragePrefix)
	if strings.TrimSpace(logicalKey) == "" {
		return "", false
	}
	return logicalKey, true
}

func (s *runtimeStore) get(key string) (any, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	value, ok := s.values[key]
	return value, ok
}

func (s *runtimeStore) set(key string, value any) {
	s.mu.Lock()
	s.values[key] = value
	s.mu.Unlock()
}

func (s *runtimeStore) remove(key string) {
	s.mu.Lock()
	delete(s.values, key)
	s.mu.Unlock()
}
