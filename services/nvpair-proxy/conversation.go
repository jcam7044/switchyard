// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/binary"
	"encoding/json"
	"hash/maphash"
	"slices"
	"sync"
	"time"
)

const (
	// minConversationBytes is how much history makes a return to the same node
	// worthwhile, about 1,000 tokens. Less is reread in a moment.
	minConversationBytes = 4 << 10

	// conversationTTL is how long an engine is assumed to keep a conversation in
	// its prompt cache.
	conversationTTL = 30 * time.Minute

	// maxConversations bounds the memory. Each answered request adds one entry.
	maxConversations = 4096

	// ownPressureFades is how long a node's GPU pressure may still come from
	// answering this conversation's previous request.
	ownPressureFades = 15 * time.Second
)

// conversation identifies one request's history by the hash of each prefix that
// ends at a message, shortest first. A client resends the whole history, so a
// follow-up has the previous request as one of its prefixes.
type conversation []uint64

// conversationKey includes the model because each model has its own cache.
type conversationKey struct {
	model  string
	prefix uint64
}

// lastAnswer is the node that last answered a conversation, and when.
type lastAnswer struct {
	nodeID string
	at     time.Time
}

// conversationMemory recalls which node probably still has a conversation in its
// prompt cache. It holds hashes only, seeded per process, never any text.
type conversationMemory struct {
	seed maphash.Seed

	mu      sync.Mutex
	answers map[conversationKey]lastAnswer
}

func newConversationMemory() *conversationMemory {
	return &conversationMemory{seed: maphash.MakeSeed(), answers: make(map[conversationKey]lastAnswer)}
}

// read returns the conversation in an OpenAI-style request body, or nil when it
// is too short to matter or has no messages.
func (m *conversationMemory) read(body []byte) conversation {
	if len(body) < minConversationBytes {
		return nil
	}
	var request struct {
		Tools        json.RawMessage `json:"tools"`
		Instructions json.RawMessage `json:"instructions"`
		Messages     json.RawMessage `json:"messages"`
		Input        json.RawMessage `json:"input"`
	}
	if json.Unmarshal(body, &request) != nil {
		return nil
	}
	history := request.Messages
	if history == nil {
		history = request.Input
	}
	// The Responses API also accepts a plain string, which has no earlier turns.
	var messages []json.RawMessage
	if json.Unmarshal(history, &messages) != nil {
		return nil
	}

	var hash maphash.Hash
	hash.SetSeed(m.seed)
	size := 0
	add := func(part []byte) {
		// The length keeps two parts from hashing like one longer part.
		_ = binary.Write(&hash, binary.LittleEndian, uint64(len(part)))
		_, _ = hash.Write(part)
		size += len(part)
	}
	// Both come before the messages in the prompt, so a change empties the cache.
	add(request.Tools)
	add(request.Instructions)
	var prefixes conversation
	for _, message := range messages {
		add(message)
		if size >= minConversationBytes {
			prefixes = append(prefixes, hash.Sum64())
		}
	}
	return prefixes
}

// remember records that nodeID answered the conversation with model.
func (m *conversationMemory) remember(c conversation, model, nodeID string, now time.Time) {
	if len(c) == 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.answers[conversationKey{model, c[len(c)-1]}] = lastAnswer{nodeID, now}
	if len(m.answers) <= maxConversations {
		return
	}
	var oldest conversationKey
	oldestAt := now
	for key, answer := range m.answers {
		if now.Sub(answer.at) > conversationTTL {
			delete(m.answers, key)
		} else if !answer.at.After(oldestAt) {
			oldest, oldestAt = key, answer.at
		}
	}
	if len(m.answers) > maxConversations {
		delete(m.answers, oldest)
	}
}

// recall returns who answered the longest remembered part of the conversation.
// The zero value means nobody did recently.
func (m *conversationMemory) recall(c conversation, model string, now time.Time) lastAnswer {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, prefix := range slices.Backward(c) {
		if answer, ok := m.answers[conversationKey{model, prefix}]; ok && now.Sub(answer.at) <= conversationTTL {
			return answer
		}
	}
	return lastAnswer{}
}

// keepsConversation reports whether a conversation should stay on the node that
// last answered it rather than move to the least loaded one. It moves when its
// node has more jobs, since waiting behind one usually costs more than rereading
// the history, or when something else is keeping that node's GPU busy.
//
// The caller holds priorityMu.
func (p *Proxy) keepsConversation(last lastAnswer, leastLoaded string, now time.Time) bool {
	if !slices.Contains(p.priority, last.nodeID) {
		return false
	}
	jobs := func(id string) int { return p.priorityPending[id] + p.priorityReservations[id] }
	if jobs(last.nodeID) > jobs(leastLoaded) {
		return false
	}
	// Right after an answer the pressure is mostly the conversation's own.
	return now.Sub(last.at) < ownPressureFades ||
		p.priorityGPUPressure[last.nodeID] <= p.priorityGPUPressure[leastLoaded]+1
}
