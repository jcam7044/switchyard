// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

//go:build !windows

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/engines"
)

// openAIServer stands in for a user's own OpenAI-compatible server: it answers
// the model list and nothing else.
func openAIServer(t *testing.T, models ...string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		data := make([]map[string]string, 0, len(models))
		for _, id := range models {
			data = append(data, map[string]string{"id": id, "object": "model"})
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "data": data})
	}))
	t.Cleanup(srv.Close)
	return srv
}

// openAIExecutor runs the bundled OpenAI-compatible manifest against an
// engine port of the test's choosing.
func openAIExecutor(t *testing.T, port int) *Executor {
	t.Helper()
	manifest, ok := bundledManifestSet(t)[engines.NameOpenAI]
	require.True(t, ok, "the OpenAI-compatible manifest must be bundled")
	key := runtime.GOOS + "/" + runtime.GOARCH
	platform, ok := manifest.Platforms[key]
	require.True(t, ok, "the OpenAI-compatible manifest must support %s", key)
	platform.Runtime.Port = port
	manifest.Platforms[key] = platform
	return newTestExecutor(t, manifest)
}

func TestOpenAIEngine_InstallWritesStartAndStopScripts(t *testing.T) {
	ex := openAIExecutor(t, 0)

	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))

	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Installed, "the start script is what marks the engine as set up")
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)
	for _, script := range []string{"start.sh", "stop.sh"} {
		info, err := os.Stat(filepath.Join(state.installDir, script))
		require.NoError(t, err, "%s must be written", script)
		assert.NotZero(t, info.Mode()&0o100, "%s must be executable", script)
	}
}

func TestOpenAIEngine_ReinstallKeepsTheUsersStartScript(t *testing.T) {
	ex := openAIExecutor(t, 0)
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)
	startScript := filepath.Join(state.installDir, "start.sh")
	edited := "#!/bin/sh\n/opt/my-engine/serve \"$@\" &\n"
	require.NoError(t, os.WriteFile(startScript, []byte(edited), 0o755))

	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))

	got, err := os.ReadFile(startScript)
	require.NoError(t, err)
	assert.Equal(t, edited, string(got), "setting the engine up again must not discard the user's edits")
}

func TestOpenAIEngine_AttachesToARunningServerAndListsItsModels(t *testing.T) {
	srv := openAIServer(t, "my-model", "my-other-model")
	ex := openAIExecutor(t, portOf(t, srv.URL))
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))

	require.NoError(t, ex.Start(context.Background(), engines.NameOpenAI))

	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Running, "a server already answering /v1/models is adopted (%+v)", st)
	assert.True(t, st.Healthy, "a server already answering /v1/models is adopted (%+v)", st)
	models := ex.ModelsResult(context.Background())
	assert.ElementsMatch(t, []string{"my-model", "my-other-model"}, models.ByEngine[engines.NameOpenAI], "PAIR advertises the models the server lists, so the cluster can route to them")
}
