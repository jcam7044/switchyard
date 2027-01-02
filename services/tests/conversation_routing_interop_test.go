// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

package tests

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/schedulerwire"
)

// Each turn makes the node that answered look busier, which is what would send
// the next one elsewhere.
func TestProxy_KeepsConversationsOnTheNodeThatAnsweredThem(t *testing.T) {
	stdin, msgs, stderr, cleanup := startBrokerWith(t, "--proxy-path", proxyBin, "--proxy-engines", "openai")
	t.Cleanup(cleanup)
	go func() {
		for range stderr {
		}
	}()
	waitForMethod(t, msgs, "app:ready", 10*time.Second)
	port := waitEngineProxyReady(t, "openai-proxy", stdin, msgs, 15*time.Second)

	requestID := 7700
	call := func(method string, params any) {
		t.Helper()
		requestID++
		callBrokerRPC(t, stdin, msgs, requestID, method, params)
	}
	ids := []string{"node-a", "node-b"}
	for _, id := range ids {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, err := fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%q}}]}\n\ndata: [DONE]\n\n", id)
			assert.NoError(t, err)
		}))
		t.Cleanup(server.Close)
		call("openai-proxy:node/add-manual", map[string]any{
			"id": id, "host": "127.0.0.1", "port": portOfURL(t, server.URL),
			"addresses": []string{"127.0.0.1"}, "models": []string{"qwen"},
		})
	}
	generation := uint64(0)
	setBusy := func(busy string) {
		t.Helper()
		generation++
		priority := schedulerwire.Priority{Generation: generation}
		for _, id := range ids {
			rank := schedulerwire.NodeRank{ID: id}
			if id == busy {
				rank.GPUPressure = schedulerwire.MaxGPUPressure
			}
			priority.Nodes = append(priority.Nodes, id)
			priority.Ranks = append(priority.Ranks, rank)
		}
		call("openai-proxy:node/set-priority", priority)
	}
	client := &http.Client{Timeout: 5 * time.Second}
	ask := func(messages []map[string]string) string {
		t.Helper()
		body, err := json.Marshal(map[string]any{"model": "qwen", "stream": true, "messages": messages})
		require.NoError(t, err)
		resp, err := client.Post(fmt.Sprintf("http://127.0.0.1:%d/v1/chat/completions", port),
			"application/json", strings.NewReader(string(body)))
		require.NoError(t, err)
		defer resp.Body.Close()
		answer, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, resp.StatusCode, "%s", answer)
		for _, id := range ids {
			if strings.Contains(string(answer), id) {
				return id
			}
		}
		require.Fail(t, "no node named itself", "%s", answer)
		return ""
	}

	setBusy("")
	opening := strings.Repeat("The junction has eight tracks. ", 300)
	chat := []map[string]string{{"role": "user", "content": opening}}
	home := ask(chat)
	for turn := range 4 {
		setBusy(home)
		chat = append(chat,
			map[string]string{"role": "assistant", "content": "answer"},
			map[string]string{"role": "user", "content": "more"})
		require.Equal(t, home, ask(chat), "turn %d", turn+2)
	}

	other := ask([]map[string]string{{"role": "user", "content": "Another chat. " + opening}})
	assert.NotEqual(t, home, other, "a new chat must go to the less busy node")
}
