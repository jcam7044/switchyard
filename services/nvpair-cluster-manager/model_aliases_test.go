// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"encoding/json"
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

// aliasManager returns a manager and a function that sends it one request and
// returns the response.
func aliasManager(t *testing.T, configDir string) (*Manager, func(method string, params any) Message) {
	t.Helper()
	var out bytes.Buffer
	codec := NewCodec(struct {
		io.Reader
		io.Writer
	}{strings.NewReader(""), &out})
	m, err := NewManager(codec, configDir, 14998)
	require.NoError(t, err)
	return m, func(method string, params any) Message {
		t.Helper()
		out.Reset()
		id, raw := json.RawMessage("1"), json.RawMessage(nil)
		raw, err := json.Marshal(params)
		require.NoError(t, err)
		m.handleMessage(&Message{ID: &id, Method: method, Params: raw})
		var response Message
		for line := range strings.Lines(out.String()) {
			var msg Message
			require.NoError(t, json.Unmarshal([]byte(line), &msg))
			if msg.Method == "" {
				response = msg
			}
		}
		return response
	}
}

func aliasesOf(m *Manager) []modelalias.Alias {
	m.aliasMu.Lock()
	defer m.aliasMu.Unlock()
	return m.modelAliasListLocked().Aliases
}

func aliasParams(name, previousName string, models ...string) map[string]any {
	return map[string]any{"name": name, "models": models, "previousName": previousName}
}

func TestSetModelAlias_KeepsModelOrderAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	_, call := aliasManager(t, dir)
	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "", "qwen", "nemo")).Error)

	restarted, _ := aliasManager(t, dir)

	assert.Equal(t, []modelalias.Alias{{Name: "coder", Models: []string{"qwen", "nemo"}}}, aliasesOf(restarted))
}

func TestSetModelAlias_RenamesTheAliasBeingEdited(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "", "qwen")).Error)

	require.Nil(t, call("cluster:set-model-alias", aliasParams("code", "coder", "nemo")).Error)

	assert.Equal(t, []modelalias.Alias{{Name: "code", Models: []string{"nemo"}}}, aliasesOf(m))
}

func TestSetModelAlias_RefusesToOverwriteAnotherAlias(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "", "qwen")).Error)
	require.Nil(t, call("cluster:set-model-alias", aliasParams("fast", "", "nemo")).Error)
	before := aliasesOf(m)

	assert.NotNil(t, call("cluster:set-model-alias", aliasParams("coder", "", "nemo")).Error, "adding a duplicate")
	assert.NotNil(t, call("cluster:set-model-alias", aliasParams("coder", "fast", "nemo")).Error, "renaming onto another")
	assert.Equal(t, before, aliasesOf(m))
}

func TestSetModelAlias_RefusesANameThatDiffersOnlyInCapitals(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	require.Nil(t, call("cluster:set-model-alias", aliasParams("Coder", "", "qwen")).Error)
	require.Nil(t, call("cluster:set-model-alias", aliasParams("fast", "", "nemo")).Error)
	before := aliasesOf(m)

	added := call("cluster:set-model-alias", aliasParams("coder", "", "nemo"))
	renamed := call("cluster:set-model-alias", aliasParams("CODER", "fast", "nemo"))

	require.NotNil(t, added.Error)
	assert.Contains(t, added.Error.Message, "Coder", "the message names the existing alias")
	assert.NotNil(t, renamed.Error)
	assert.Equal(t, before, aliasesOf(m))
}

func TestSetModelAlias_ChangesTheCapitalsOfTheAliasBeingEdited(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	require.Nil(t, call("cluster:set-model-alias", aliasParams("Coder", "", "qwen")).Error)

	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "Coder", "qwen")).Error)

	assert.Equal(t, []modelalias.Alias{{Name: "coder", Models: []string{"qwen"}}}, aliasesOf(m))
}

// Two machines that were apart can each add a different capitalization.
func TestSetModelAlias_EditsAnAliasThatAlreadyHasANearDuplicate(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	for _, name := range []string{"Coder", "coder"} {
		_, err := m.mergeModelAliases([]aliasEntry{{
			Alias: modelalias.Alias{Name: name, Models: []string{"qwen"}}, Revision: 1, UpdatedBy: "peer",
		}})
		require.NoError(t, err)
	}

	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "coder", "nemo")).Error)

	assert.Equal(t, []modelalias.Alias{
		{Name: "Coder", Models: []string{"qwen"}}, {Name: "coder", Models: []string{"nemo"}},
	}, aliasesOf(m))
}

func TestSetModelAlias_RejectsInvalidAliases(t *testing.T) {
	test := func(name string, params map[string]any) {
		t.Run(name, func(t *testing.T) {
			m, call := aliasManager(t, t.TempDir())
			require.NotNil(t, call("cluster:set-model-alias", params).Error)
			assert.Empty(t, aliasesOf(m))
		})
	}
	test("no name", aliasParams(" ", "", "qwen"))
	test("space in the name", aliasParams("my coder", "", "qwen"))
	test("no models", aliasParams("coder", ""))
	test("blank model", aliasParams("coder", "", " "))
	test("same model twice", aliasParams("coder", "", "qwen", "qwen"))
	test("alias named after its model", aliasParams("qwen", "", "qwen"))
}

func TestMergeModelAliases_KeepsTheLatestEditOnEveryNode(t *testing.T) {
	entry := func(model string, revision int64, updatedBy string) aliasEntry {
		return aliasEntry{Alias: modelalias.Alias{Name: "coder", Models: []string{model}}, Revision: revision, UpdatedBy: updatedBy}
	}
	test := func(name string, first, second aliasEntry, want string) {
		t.Run(name, func(t *testing.T) {
			for _, order := range [][]aliasEntry{{first, second}, {second, first}} {
				m, _ := aliasManager(t, t.TempDir())
				for _, received := range order {
					_, err := m.mergeModelAliases([]aliasEntry{received})
					require.NoError(t, err)
				}
				assert.Equal(t, []string{want}, aliasesOf(m)[0].Models)
			}
		})
	}
	test("later edit", entry("old", 10, "z"), entry("new", 11, "a"), "new")
	test("same moment", entry("from-a", 10, "a"), entry("from-b", 10, "b"), "from-b")
}

// Without a record of the removal, a machine that was off at the time would
// bring the alias back when it returned.
func TestRemoveModelAlias_IsNotUndoneByAnOutdatedPeer(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "", "qwen")).Error)
	outdated := m.localAliasEnvelope().Entries

	require.Nil(t, call("cluster:remove-model-alias", map[string]string{"name": "coder"}).Error)
	changed, err := m.mergeModelAliases(outdated)

	require.NoError(t, err)
	assert.False(t, changed)
	assert.Empty(t, aliasesOf(m))
}

func TestSetModelAlias_SupersedesAnEditFromAMachineWhoseClockIsAhead(t *testing.T) {
	m, call := aliasManager(t, t.TempDir())
	ahead := time.Now().Add(24 * time.Hour).UnixMilli()
	_, err := m.mergeModelAliases([]aliasEntry{{
		Alias: modelalias.Alias{Name: "coder", Models: []string{"qwen"}}, Revision: ahead, UpdatedBy: "peer",
	}})
	require.NoError(t, err)

	require.Nil(t, call("cluster:set-model-alias", aliasParams("coder", "coder", "nemo")).Error)

	assert.Greater(t, m.localAliasEnvelope().Entries[0].Revision, ahead)
}

func TestMergeModelAliases_IgnoresInvalidEntries(t *testing.T) {
	m, _ := aliasManager(t, t.TempDir())
	valid := modelalias.Alias{Name: "coder", Models: []string{"qwen"}}

	changed, err := m.mergeModelAliases([]aliasEntry{
		{Alias: valid, Revision: 0, UpdatedBy: "peer"},
		{Alias: valid, Revision: maxAliasRevision + 1, UpdatedBy: "peer"},
		{Alias: valid, Revision: 1},
		{Alias: modelalias.Alias{Name: "empty"}, Revision: 1, UpdatedBy: "peer"},
	})

	require.NoError(t, err)
	assert.False(t, changed)
}

func TestHandleModelAliases_RefusesACallerThatIsNotPaired(t *testing.T) {
	m, _ := aliasManager(t, t.TempDir())
	rec := httptest.NewRecorder()

	m.handleModelAliases(rec, httptest.NewRequest(http.MethodPost, modelAliasesPath,
		strings.NewReader(`{"entries":[{"name":"coder","models":["qwen"],"revision":1,"updatedBy":"x"}]}`)))

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.Empty(t, aliasesOf(m))
}
