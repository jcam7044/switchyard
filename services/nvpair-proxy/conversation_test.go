// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/schedulerwire"
)

var longText = strings.Repeat("The junction has eight tracks. ", 200)

// chatBody is a request whose messages alternate between user and assistant.
func chatBody(t *testing.T, messages ...string) []byte {
	t.Helper()
	request := map[string]any{"model": "m"}
	turns := make([]map[string]string, 0, len(messages))
	for i, content := range messages {
		turns = append(turns, map[string]string{"role": []string{"user", "assistant"}[i%2], "content": content})
	}
	request["messages"] = turns
	body, err := json.Marshal(request)
	require.NoError(t, err)
	return body
}

func TestConversationMemory_RecallsOnlyARequestThatContinuesAnotherOne(t *testing.T) {
	first := chatBody(t, longText)
	tests := []struct {
		name, model string
		next        []byte
		after       time.Duration
		want        string
	}{
		{"next turn", "m", chatBody(t, longText, "answer", "more"), time.Minute, "node-a"},
		{"same request again", "m", first, time.Minute, "node-a"},
		{"different opening", "m", chatBody(t, "Hi. "+longText, "answer", "more"), time.Minute, ""},
		{"another model", "other", chatBody(t, longText, "answer", "more"), time.Minute, ""},
		{"long after", "m", chatBody(t, longText, "answer", "more"), conversationTTL + time.Second, ""},
		{"changed tools", "m", []byte(strings.Replace(string(first), "{", `{"tools":[{"type":"function"}],`, 1)), time.Minute, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			memory, now := newConversationMemory(), time.Now()
			memory.remember(memory.read(first), "m", "node-a", now)

			assert.Equal(t, tt.want, memory.recall(memory.read(tt.next), tt.model, now.Add(tt.after)).nodeID)
		})
	}
}

func TestConversationMemory_PrefersTheLongestRememberedPart(t *testing.T) {
	memory, now := newConversationMemory(), time.Now()
	memory.remember(memory.read(chatBody(t, longText)), "m", "node-a", now)
	memory.remember(memory.read(chatBody(t, longText, "answer", "more")), "m", "node-b", now)

	next := memory.read(chatBody(t, longText, "answer", "more", "answer", "again"))

	assert.Equal(t, "node-b", memory.recall(next, "m", now).nodeID)
}

func TestConversationMemory_ReadsResponsesInput(t *testing.T) {
	memory, now := newConversationMemory(), time.Now()
	message := fmt.Sprintf(`{"role":"user","content":%q}`, longText)
	memory.remember(memory.read([]byte(`{"model":"m","input":[`+message+`]}`)), "m", "node-a", now)

	next := memory.read([]byte(`{"model":"m","input":[` + message + `,{"role":"user","content":"more"}]}`))

	assert.Equal(t, "node-a", memory.recall(next, "m", now).nodeID)
}

func TestConversationMemory_IgnoresRequestsWithoutALongHistory(t *testing.T) {
	memory := newConversationMemory()
	for name, body := range map[string][]byte{
		"short":       chatBody(t, "hello"),
		"text prompt": []byte(`{"model":"m","prompt":"` + longText + `"}`),
		"text input":  []byte(`{"model":"m","input":"` + longText + `"}`),
		"not JSON":    []byte(longText),
	} {
		assert.Empty(t, memory.read(body), name)
	}
}

func TestConversationMemory_DropsTheOldestWhenFull(t *testing.T) {
	memory, now := newConversationMemory(), time.Now()
	for i := range maxConversations + 1 {
		memory.remember(conversation{uint64(i)}, "m", "node-a", now.Add(time.Duration(i)*time.Millisecond))
	}

	assert.Len(t, memory.answers, maxConversations)
	assert.Empty(t, memory.recall(conversation{0}, "m", now).nodeID)
	assert.NotEmpty(t, memory.recall(conversation{maxConversations}, "m", now).nodeID)
}

func TestReserveCandidate_KeepsAConversationUnlessItsNodeIsBusier(t *testing.T) {
	tests := []struct {
		name                string
		lastJobs, otherJobs int
		lastPressure        int
		ago                 time.Duration
		want                string
	}{
		{"equal load", 0, 0, 0, time.Minute, "last"},
		{"GPU still busy from its own answer", 0, 0, 3, time.Second, "last"},
		{"GPU busy with something else", 0, 0, 3, time.Minute, "other"},
		{"more jobs", 1, 0, 0, time.Second, "other"},
		{"as many jobs", 2, 2, 3, time.Second, "last"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := prProxy(t)
			applySnapshot(p, schedulerwire.Priority{
				Nodes: []string{"other", "last"},
				Ranks: []schedulerwire.NodeRank{
					{ID: "other", Pending: tt.otherJobs},
					{ID: "last", Pending: tt.lastJobs, GPUPressure: tt.lastPressure},
				},
			})

			ordered, held := p.reserveCandidate(p.soleFacade(), reservationCandidates("other", "last"),
				lastAnswer{nodeID: "last", at: time.Now().Add(-tt.ago)})

			assert.Equal(t, tt.want, ordered[0].id)
			assert.Equal(t, tt.want, held.nodeID)
			assert.Len(t, ordered, 2)
		})
	}
}

func TestReserveCandidate_LeavesAConversationsNodeThatIsGoneOrStalled(t *testing.T) {
	p := prProxy(t)
	applySnapshot(p, schedulerwire.Priority{Nodes: []string{"a", "b"}})

	ordered, _ := p.reserveCandidate(p.soleFacade(), reservationCandidates("a", "b"), lastAnswer{nodeID: "gone", at: time.Now()})
	assert.Equal(t, "a", ordered[0].id)

	p.noteNoFirstByte("b", time.Now())
	ordered, _ = p.reserveCandidate(p.soleFacade(), reservationCandidates("a", "b"), lastAnswer{nodeID: "b", at: time.Now()})
	assert.Equal(t, "a", ordered[0].id)
}

// ask sends a chat and returns the node that answered it.
func ask(t *testing.T, f *facade, events *recRW, body []byte) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(string(body)))
	req.RemoteAddr = "127.0.0.1:40000"
	rec := httptest.NewRecorder()
	f.handleHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	return terminalWorkload(t, events).ScheduledOn
}

func TestHandleHTTP_ReturnsAConversationToTheNodeThatAnsweredIt(t *testing.T) {
	for _, tt := range []struct{ engine, want string }{
		{"openai", "node-a"},
		{"vllm", "node-b"}, // Other engines go by load alone.
	} {
		t.Run(tt.engine, func(t *testing.T) {
			f, events := openAIProxy(t, tt.engine,
				nodeForModel(t, "node-a", newModelServer(t).url, "m"), nodeForModel(t, "node-b", newModelServer(t).url, "m"))
			applySnapshot(f.host, schedulerwire.Priority{Nodes: []string{"node-a", "node-b"}})
			require.Equal(t, "node-a", ask(t, f, events, chatBody(t, longText)))

			// What the scheduler reports next: node-a's GPU is still warm.
			applySnapshot(f.host, schedulerwire.Priority{
				Nodes: []string{"node-b", "node-a"},
				Ranks: []schedulerwire.NodeRank{{ID: "node-b"}, {ID: "node-a", GPUPressure: 3}},
			})

			assert.Equal(t, tt.want, ask(t, f, events, chatBody(t, longText, "answer", "more")))
			if tt.engine == "openai" {
				assert.Equal(t, "node-b", ask(t, f, events, chatBody(t, "Another chat. "+longText)))
			}
		})
	}
}

func TestHandleHTTP_MovesAConversationWhenItsNodeFails(t *testing.T) {
	broken, _ := newCountingServer(t, http.StatusInternalServerError, "{}")
	f, events := openAIProxy(t, "openai",
		nodeForModel(t, "node-a", broken, "m"), nodeForModel(t, "node-b", newModelServer(t).url, "m"))
	applySnapshot(f.host, schedulerwire.Priority{Nodes: []string{"node-a", "node-b"}})
	memory := f.host.conversations
	memory.remember(memory.read(chatBody(t, longText)), "m", "node-a", time.Now())
	next := chatBody(t, longText, "answer", "more")

	assert.Equal(t, "node-b", ask(t, f, events, next))
	assert.Equal(t, "node-b", memory.recall(memory.read(next), "m", time.Now()).nodeID)
}
