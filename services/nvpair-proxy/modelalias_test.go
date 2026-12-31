// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/modelalias"
	"nvpair-shared/schedulerwire"
)

// modelServer answers every chat request and records the bodies it was sent.
type modelServer struct {
	mu     sync.Mutex
	bodies []string
	url    string
}

func newModelServer(t *testing.T) *modelServer {
	t.Helper()
	s := &modelServer{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		assert.Equal(t, int64(len(body)), r.ContentLength)
		s.mu.Lock()
		s.bodies = append(s.bodies, string(body))
		s.mu.Unlock()
		_, err = io.WriteString(w, `{"choices":[]}`)
		assert.NoError(t, err)
	}))
	t.Cleanup(srv.Close)
	s.url = srv.URL
	return s
}

func (s *modelServer) received() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string{}, s.bodies...)
}

func setAlias(t *testing.T, f *facade, name string, models ...string) {
	t.Helper()
	require.NoError(t, f.host.setModelAliases([]modelalias.Alias{{Name: name, Models: models}}))
}

func TestHandleHTTP_SendsTheAliasedModelToTheServer(t *testing.T) {
	server := newModelServer(t)
	f, events := openAIProxy(t, "openai", nodeForModel(t, "node-a", server.url, "qwen"))
	setAlias(t, f, "coder", "qwen")
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, chatRequest("coder"))

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, []string{`{"model":"qwen","messages":[]}`}, server.received())
	done := terminalWorkload(t, events)
	assert.Equal(t, "qwen", done.Model)
	assert.Equal(t, "coder", done.Alias)
}

func TestHandleHTTP_SkipsAliasedModelsThatNoNodeServes(t *testing.T) {
	server := newModelServer(t)
	f, events := openAIProxy(t, "openai", nodeForModel(t, "node-a", server.url, "nemo"))
	setAlias(t, f, "coder", "qwen", "nemo")

	f.handleHTTP(httptest.NewRecorder(), chatRequest("coder"))

	assert.Equal(t, "nemo", terminalWorkload(t, events).Model)
}

// The failure belongs to the first model, so it must not be listed under the
// model that answered.
func TestHandleHTTP_FallsBackToTheNextAliasedModelWhenOneFails(t *testing.T) {
	broken, _ := newCountingServer(t, http.StatusInternalServerError, "{}")
	f, events := openAIProxy(t, "openai",
		nodeForModel(t, "node-a", broken, "qwen"), nodeForModel(t, "node-b", newModelServer(t).url, "nemo"))
	setAlias(t, f, "coder", "qwen", "nemo")

	f.handleHTTP(httptest.NewRecorder(), chatRequest("coder"))

	done := terminalWorkload(t, events)
	assert.Equal(t, "completed", done.State)
	assert.Equal(t, "nemo", done.Model)
	assert.Equal(t, "node-b", done.ScheduledOn)
	assert.Empty(t, done.FailedOn)
	assert.Equal(t, []ModelFailure{{Model: "qwen", NodeID: "node-a"}}, done.FallbackFrom)
}

func TestHandleHTTP_ReachesTheFallbackWhenManyNodesFail(t *testing.T) {
	broken := []string{"a", "b", "c", "d", "e", "f"}
	require.Greater(t, len(broken), maxDispatchAttempts)
	nodes := []Node{nodeForModel(t, "node-z", newModelServer(t).url, "nemo")}
	for _, id := range broken {
		url, _ := newCountingServer(t, http.StatusInternalServerError, "{}")
		nodes = append(nodes, nodeForModel(t, "node-"+id, url, "qwen"))
	}
	f, events := openAIProxy(t, "openai", nodes...)
	setAlias(t, f, "coder", "qwen", "nemo")

	f.handleHTTP(httptest.NewRecorder(), chatRequest("coder"))

	assert.Equal(t, "nemo", terminalWorkload(t, events).Model)
}

func TestHandleHTTP_PrefersTheFirstAliasedModelOverALessLoadedNode(t *testing.T) {
	f, events := openAIProxy(t, "openai",
		nodeForModel(t, "node-a", newModelServer(t).url, "qwen"), nodeForModel(t, "node-b", newModelServer(t).url, "nemo"))
	setAlias(t, f, "coder", "qwen", "nemo")
	f.host.SetPrioritySnapshot(schedulerwire.Priority{
		Generation: 1, Nodes: []string{"node-b", "node-a"},
		Ranks: []schedulerwire.NodeRank{{ID: "node-b"}, {ID: "node-a", Pending: 5}},
	})

	f.handleHTTP(httptest.NewRecorder(), chatRequest("coder"))

	assert.Equal(t, "qwen", terminalWorkload(t, events).Model)
}

func TestHandleHTTP_PrefersARealModelOverAnAliasOfTheSameName(t *testing.T) {
	server := newModelServer(t)
	f, events := openAIProxy(t, "openai",
		nodeForModel(t, "node-a", server.url, "coder"), nodeForModel(t, "node-b", newModelServer(t).url, "qwen"))
	setAlias(t, f, "coder", "qwen")

	f.handleHTTP(httptest.NewRecorder(), chatRequest("coder"))

	assert.Equal(t, []string{`{"model":"coder","messages":[]}`}, server.received())
	assert.Empty(t, terminalWorkload(t, events).Alias)
}

func TestHandleHTTP_IgnoresCapitalsInAnAlias(t *testing.T) {
	server := newModelServer(t)
	f, _ := openAIProxy(t, "openai", nodeForModel(t, "node-a", server.url, "qwen"))
	setAlias(t, f, "Coder", "qwen")
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, chatRequest("coder"))

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, []string{`{"model":"qwen","messages":[]}`}, server.received())
}

func TestHandleHTTP_RequiresExactCapitalsForARealModel(t *testing.T) {
	f, _ := openAIProxy(t, "openai", nodeForModel(t, "node-a", newModelServer(t).url, "qwen"))
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, chatRequest("Qwen"))

	assert.Equal(t, http.StatusBadGateway, rec.Code)
}

func TestFindAlias_PrefersExactCapitals(t *testing.T) {
	aliases := map[string][]string{"Coder": {"qwen"}, "coder": {"nemo"}}

	assert.Equal(t, []string{"nemo"}, findAlias(aliases, "coder"))
	assert.Equal(t, []string{"qwen"}, findAlias(aliases, "CODER"), "the first by name, so every node agrees")
	assert.Nil(t, findAlias(aliases, "fast"))
}

func TestHandleHTTP_RejectsAnAliasWhenNoneOfItsModelsIsAvailable(t *testing.T) {
	f, _ := openAIProxy(t, "openai", nodeForModel(t, "node-a", newModelServer(t).url, "other"))
	setAlias(t, f, "coder", "qwen", "nemo")
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, chatRequest("coder"))

	assert.Equal(t, http.StatusBadGateway, rec.Code)
	assert.Contains(t, rec.Body.String(), "alias")
}

func TestHandleHTTP_IgnoresAliasesOnOtherEngines(t *testing.T) {
	f, _ := openAIProxy(t, "vllm", nodeForModel(t, "node-a", newModelServer(t).url, "qwen"))
	setAlias(t, f, "coder", "qwen")
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, chatRequest("coder"))

	assert.Equal(t, http.StatusBadGateway, rec.Code)
}

func TestModelList_IncludesAliasesThatCanBeServed(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := io.WriteString(w, `{"object":"list","data":[{"id":"qwen"},{"id":"taken"}]}`)
		assert.NoError(t, err)
	}))
	defer upstream.Close()
	node := nodeFor(t, "node-a", upstream.URL)
	node.Models = []string{"qwen", "taken"}
	f, _ := openAIProxy(t, "openai", node)
	require.NoError(t, f.host.setModelAliases([]modelalias.Alias{
		{Name: "coder", Models: []string{"missing", "qwen"}},
		{Name: "offline", Models: []string{"missing"}},
		{Name: "taken", Models: []string{"qwen"}},
	}))
	rec := httptest.NewRecorder()

	f.handleHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/models", nil))

	var list struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &list))
	var ids []string
	for _, item := range list.Data {
		ids = append(ids, item.ID)
	}
	assert.Equal(t, []string{"qwen", "taken", "coder"}, ids)
}

func TestWithModel_ChangesOnlyTheModel(t *testing.T) {
	test := func(name, body, want string) {
		t.Run(name, func(t *testing.T) {
			got, err := withModel([]byte(body), `a"b`)
			require.NoError(t, err)
			assert.Equal(t, want, string(got))
		})
	}
	test("spacing and large numbers", "{ \"seed\": 12345678901234567890,\n  \"model\" :  \"x\" , \"n\": 1.0 }\n",
		"{ \"seed\": 12345678901234567890,\n  \"model\" :  \"a\\\"b\" , \"n\": 1.0 }\n")
	test("model names inside other fields", `{"tools":[{"model":"x"}],"model":"x"}`, `{"tools":[{"model":"x"}],"model":"a\"b"}`)
	test("key in another case", `{"Model":"x"}`, `{"Model":"a\"b"}`)
	test("repeated key", `{"model":"x","model":"y"}`, `{"model":"a\"b","model":"a\"b"}`)
}

func TestWithModel_RejectsABodyThatIsNotAnObject(t *testing.T) {
	for _, body := range []string{"", "[]", `"model"`, `{"model":`} {
		_, err := withModel([]byte(body), "m")
		assert.Error(t, err, body)
	}
}

func TestSwitchModel_KeepsEachFailureWithItsModel(t *testing.T) {
	w := Workload{Model: "qwen"}
	w.noteFailure("node-a")
	w.switchModel("nemo")
	w.noteFailure("node-b")
	w.noteFailure("node-b")
	w.switchModel("qwen")

	assert.Equal(t, []string{"node-a"}, w.FailedOn)
	assert.Equal(t, []ModelFailure{{Model: "nemo", NodeID: "node-b"}}, w.FallbackFrom)
}
