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
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/enginekey"
	"nvpair-shared/engines"
	settings "nvpair-shared/enginesettings"
)

// openAIServer stands in for a user's own OpenAI-compatible server: it answers
// the model list and nothing else.
func openAIServer(t *testing.T, models ...string) *httptest.Server {
	t.Helper()
	return openAIServerWithKey(t, "", models...)
}

// openAIServerWithKey is openAIServer for a server that requires an API key:
// with a non-empty key it answers 401 to any request without that bearer token.
func openAIServerWithKey(t *testing.T, key string, models ...string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if key != "" && r.Header.Get("Authorization") != "Bearer "+key {
			http.Error(w, `{"error":"invalid api key"}`, http.StatusUnauthorized)
			return
		}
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
	assert.ElementsMatch(t, []string{"my-model", "my-other-model"}, models.ByEngine[engines.NameOpenAI], "Switchyard advertises the models the server lists, so the cluster can route to them")
}

// TestOpenAIEngine_StartRunsTheStartScriptWhenNothingIsListening covers the
// path where Switchyard brings the server up itself: the start script receives the
// managed host and port, the engine is running once /v1/models answers, and
// Stop runs the stop script. The stand-in server is Python's static file
// server over a directory holding v1/models, which answers that path with 200.
func TestOpenAIEngine_StartRunsTheStartScriptWhenNothingIsListening(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is needed for the stand-in server")
	}
	port, err := freePort()
	require.NoError(t, err)
	ex := openAIExecutor(t, port)
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)
	state.plat.Runtime.Ready.TimeoutS = 30
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))

	work := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(work, "v1"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(work, "v1", "models"), []byte(`{"object":"list","data":[{"id":"started-model"}]}`), 0o644))
	argsFile := filepath.Join(work, "args")
	pidFile := filepath.Join(work, "pid")
	start := "#!/bin/sh\n" +
		"echo \"$@\" > '" + argsFile + "'\n" +
		"cd '" + work + "'\n" +
		"'" + python + "' -m http.server --bind \"$2\" \"$4\" >/dev/null 2>&1 &\n" +
		"echo $! > '" + pidFile + "'\n"
	stop := "#!/bin/sh\nkill \"$(cat '" + pidFile + "')\"\n"
	require.NoError(t, os.WriteFile(filepath.Join(state.installDir, "start.sh"), []byte(start), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(state.installDir, "stop.sh"), []byte(stop), 0o755))
	t.Cleanup(func() {
		if pid, err := os.ReadFile(pidFile); err == nil {
			_ = exec.Command("kill", strings.TrimSpace(string(pid))).Run()
		}
	})

	require.NoError(t, ex.Start(context.Background(), engines.NameOpenAI))

	args, err := os.ReadFile(argsFile)
	require.NoError(t, err, "the start script must run when nothing is listening")
	assert.Equal(t, "--host 127.0.0.1 --port "+strconv.Itoa(port), strings.TrimSpace(string(args)))
	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Running, "running once /v1/models answers (%+v)", st)
	assert.Contains(t, ex.ModelsResult(context.Background()).ByEngine[engines.NameOpenAI], "started-model")

	require.NoError(t, ex.Stop(engines.NameOpenAI))

	st, err = ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.False(t, st.Running, "Stop runs the stop script (%+v)", st)
}

// TestOpenAIEngine_StopReleasesAServerItCannotStop covers turning the engine
// off while the user's own server keeps running: the default stop script does
// nothing, and that is a successful stop rather than a failure. A later status
// check must not attach to the still-running server behind the user's Stop.
func TestOpenAIEngine_StopReleasesAServerItCannotStop(t *testing.T) {
	srv := openAIServer(t, "my-model")
	ex := openAIExecutor(t, portOf(t, srv.URL))
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))
	require.NoError(t, ex.Start(context.Background(), engines.NameOpenAI))

	require.NoError(t, ex.Stop(engines.NameOpenAI), "the server staying up is expected for a server Switchyard does not own")

	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.False(t, st.Running, "the engine is off even though its server still answers (%+v)", st)
	assert.Empty(t, ex.ModelsResult(context.Background()).ByEngine[engines.NameOpenAI], "a stopped engine advertises no models")
}

// TestOpenAIEngine_StaysOffAcrossARestartWhileItsServerRuns is the regression
// guard for an engine shown as running while it was off: the user's server kept
// answering after Stop, a restarted engine-manager found it, and reported the
// engine running and not enabled, which the broker refuses to route to. Until
// the user turns it on, finding the server must not make the engine running.
func TestOpenAIEngine_StaysOffAcrossARestartWhileItsServerRuns(t *testing.T) {
	srv := openAIServer(t, "my-model")
	port := portOf(t, srv.URL)
	dataDir := t.TempDir()
	executorAt := func() *Executor {
		manifest := bundledManifestSet(t)[engines.NameOpenAI]
		key := runtime.GOOS + "/" + runtime.GOARCH
		platform := manifest.Platforms[key]
		platform.Runtime.Port = port
		manifest.Platforms[key] = platform
		reg := NewRegistry()
		reg.engines[manifest.Engine] = manifest
		return NewExecutor(reg, NewReporter(nil), func(string, any) {}, dataDir)
	}
	first := executorAt()
	require.NoError(t, first.Install(context.Background(), engines.NameOpenAI))
	require.NoError(t, first.Start(context.Background(), engines.NameOpenAI))
	require.NoError(t, first.Stop(engines.NameOpenAI))

	restarted := executorAt()
	st, err := restarted.Status(engines.NameOpenAI)

	require.NoError(t, err)
	assert.False(t, st.Running, "an engine the user turned off stays off while its server answers (%+v)", st)
	assert.Empty(t, restarted.ModelsResult(context.Background()).ByEngine[engines.NameOpenAI])

	require.NoError(t, restarted.Start(context.Background(), engines.NameOpenAI))
	st, err = restarted.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Running, "turning it on attaches to the running server (%+v)", st)
}

func TestOpenAIEngine_IsNotRunningBeforeTheUserTurnsItOn(t *testing.T) {
	srv := openAIServer(t, "my-model")
	ex := openAIExecutor(t, portOf(t, srv.URL))
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))

	st, err := ex.Status(engines.NameOpenAI)

	require.NoError(t, err)
	assert.True(t, st.Installed)
	assert.False(t, st.Running, "a server answering on the port is not a request to route to it (%+v)", st)
}

// TestOpenAIEngine_SendsTheAPIKeyItsServerRequires covers a server that
// rejects requests without a key: until the user saves the key, Switchyard
// cannot confirm the server and does not attach to it; once the key file is
// written, the probes and the model list carry it and the engine runs.
func TestOpenAIEngine_SendsTheAPIKeyItsServerRequires(t *testing.T) {
	srv := openAIServerWithKey(t, "sk-home-lab", "keyed-model")
	ex := openAIExecutor(t, portOf(t, srv.URL))
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)
	state.plat.Runtime.Ready.TimeoutS = 1

	require.Error(t, ex.Start(context.Background(), engines.NameOpenAI), "a server answering 401 is not ready")

	require.NoError(t, os.WriteFile(enginekey.Path(ex.baseDir, engines.NameOpenAI), []byte("sk-home-lab\n"), 0o600))
	require.NoError(t, ex.Start(context.Background(), engines.NameOpenAI))

	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Running, "with the key saved the server is attached (%+v)", st)
	assert.Equal(t, []string{"keyed-model"}, ex.ModelsResult(context.Background()).ByEngine[engines.NameOpenAI], "the model list request carries the key")
}

func TestOpenAIEngine_KeyFileLivesBesideTheScripts(t *testing.T) {
	ex := openAIExecutor(t, 0)
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)

	assert.Equal(t, filepath.Join(state.installDir, enginekey.FileName), enginekey.Path(ex.baseDir, engines.NameOpenAI), "the desktop app writes the key where the engine manager reads it")
}

// A user-run server keeps running while its port is changed in Settings. The
// new port already answering is the server the user pointed Switchyard at, so
// Switchyard attaches to it instead of refusing because it did not start it.
func TestOpenAIEngine_ChangingThePortAttachesToTheServerAlreadyThere(t *testing.T) {
	first := openAIServer(t, "old-model")
	second := openAIServer(t, "new-model")
	ex := openAIExecutor(t, portOf(t, first.URL))
	ex.overrideDir = t.TempDir()
	require.NoError(t, ex.Install(context.Background(), engines.NameOpenAI))
	require.NoError(t, ex.Start(context.Background(), engines.NameOpenAI))
	state, err := ex.state(engines.NameOpenAI)
	require.NoError(t, err)
	before := ex.launchStateLocked(engines.NameOpenAI, state)
	newPort := portOf(t, second.URL)
	text := strings.ReplaceAll(before.LaunchText, strconv.Itoa(before.ServerPort), strconv.Itoa(newPort))

	_, err = ex.ConfigureLaunch(t.Context(), settings.Configure{
		Engine:   engines.NameOpenAI,
		Settings: settings.Config{ServerPort: newPort, LaunchText: text},
	}, func() error { return nil })

	require.NoError(t, err, "a server already on the new port is the one the user chose")
	st, err := ex.Status(engines.NameOpenAI)
	require.NoError(t, err)
	assert.True(t, st.Running, "%+v", st)
	assert.Equal(t, []string{"new-model"}, ex.ModelsResult(context.Background()).ByEngine[engines.NameOpenAI])
}
