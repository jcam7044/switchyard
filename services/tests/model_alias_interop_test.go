// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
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

	"nvpair-shared/modelalias"
)

func waitAliases(t *testing.T, p *cmProc, want []modelalias.Alias) {
	t.Helper()
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		assert.Equal(c, want, decodeResult[modelalias.List](t, p.call("cluster:get-model-aliases", nil)).Aliases)
	}, 10*time.Second, 100*time.Millisecond)
}

func TestModelAliases_SyncBetweenPairedMachines(t *testing.T) {
	a := startCM(t, t.TempDir(), 14851)
	defer a.stop()
	b := startCM(t, t.TempDir(), 14852)
	defer b.stop()
	time.Sleep(time.Second) // Let the listeners bind.

	coder := modelalias.Alias{Name: "coder", Models: []string{"qwen", "nemo"}}
	a.call("cluster:set-model-alias", coder)
	a.call("cluster:create", map[string]any{"clusterFriendlyName": "Test Lab"})
	pairNodes(t, a, b, 14852, "node-b")
	waitAliases(t, b, []modelalias.Alias{coder})

	fast := modelalias.Alias{Name: "fast", Models: []string{"nemo"}}
	b.call("cluster:set-model-alias", fast)
	waitAliases(t, a, []modelalias.Alias{coder, fast})

	a.call("cluster:remove-model-alias", map[string]string{"name": "coder"})
	waitAliases(t, b, []modelalias.Alias{fast})
}

// An alias saved through the broker must reach the proxy that resolves it.
func TestModelAliases_RouteRequestsThroughTheBroker(t *testing.T) {
	requested := make(chan string, 4)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model string `json:"model"`
		}
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		requested <- body.Model
		_, _ = io.WriteString(w, `{"choices":[]}`)
	}))
	t.Cleanup(upstream.Close)

	stdin, msgs, stderr, cleanup := startBrokerWith(t,
		"--proxy-path", proxyBin, "--proxy-engines", "openai", "--cluster-manager-path", clusterMgrBin)
	t.Cleanup(cleanup)
	go func() {
		for range stderr {
		}
	}()
	waitForMethod(t, msgs, "app:ready", 10*time.Second)
	port := waitEngineProxyReady(t, "openai-proxy", stdin, msgs, 15*time.Second)
	callBrokerRPC(t, stdin, msgs, 7600, "openai-proxy:node/add-manual", map[string]any{
		"id": "owner", "host": "127.0.0.1", "port": portOfURL(t, upstream.URL),
		"addresses": []string{"127.0.0.1"}, "models": []string{"qwen"},
	})

	callBrokerRPC(t, stdin, msgs, 7601, "cluster:set-model-alias",
		modelalias.Alias{Name: "coder", Models: []string{"qwen"}})

	client := &http.Client{Timeout: 5 * time.Second}
	t.Cleanup(client.CloseIdleConnections)
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		resp, err := client.Post(fmt.Sprintf("http://127.0.0.1:%d/v1/chat/completions", port),
			"application/json", strings.NewReader(`{"model":"coder","messages":[]}`))
		if assert.NoError(c, err) {
			assert.NoError(c, resp.Body.Close())
			assert.Equal(c, http.StatusOK, resp.StatusCode)
		}
	}, 10*time.Second, 100*time.Millisecond)
	assert.Equal(t, "qwen", <-requested)
}
