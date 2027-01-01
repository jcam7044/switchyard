// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/noderec"
)

func TestExtractModelDetails_ReadsWhatEachServerReports(t *testing.T) {
	yes, no := true, false
	test := func(name, fields string, want noderec.ModelDetails) {
		t.Run(name, func(t *testing.T) {
			raw := json.RawMessage(`{"data":[{"id":"m"` + fields + `}]}`)
			got := extractModelDetails(raw, &ActionResult{Array: "data", Field: "id"})
			if want.IsZero() {
				assert.Empty(t, got)
				return
			}
			assert.Equal(t, map[string]noderec.ModelDetails{"m": want}, got)
		})
	}
	test("everything", `,"status":{"value":"loaded"},"architecture":{"input_modalities":["text","image"]},"context_length":4096`,
		noderec.ModelDetails{ContextLength: 4096, ImageInput: &yes, Loaded: &yes})
	test("text only and unloaded", `,"status":{"value":"unloaded"},"architecture":{"input_modalities":["text"]}`,
		noderec.ModelDetails{ImageInput: &no, Loaded: &no})
	test("vLLM context length", `,"max_model_len":32768`, noderec.ModelDetails{ContextLength: 32768})
	test("the size in use over the model's maximum", `,"context_length":131072,"meta":{"n_ctx":8192}`,
		noderec.ModelDetails{ContextLength: 8192})
	test("name only", ``, noderec.ModelDetails{})
	test("unexpected types", `,"status":"loaded","architecture":[],"context_length":"4096","meta":null`, noderec.ModelDetails{})
	test("empty values", `,"status":{"value":""},"architecture":{"input_modalities":[]},"context_length":0`, noderec.ModelDetails{})
}

func TestExtractModelDetails_IgnoresAnUnreadableList(t *testing.T) {
	for _, raw := range []string{`not json`, `{}`, `{"data":{}}`, `{"data":[null,{"context_length":1}]}`} {
		assert.Empty(t, extractModelDetails(json.RawMessage(raw), &ActionResult{Array: "data", Field: "id"}), raw)
	}
}

func TestOpenAIManifest_ReadsModelDetails(t *testing.T) {
	data, err := bundledManifests.ReadFile("manifests/openai.json")
	require.NoError(t, err)
	var m Manifest
	require.NoError(t, json.Unmarshal(data, &m))

	assert.True(t, m.Actions["list_models"].Result.Details)
}

func TestResultDetails_IsOnlyForListModels(t *testing.T) {
	validate := func(action string) error {
		m := loadedActionManifest()
		result := *m.Actions[action].Result
		result.Details = true
		act := m.Actions[action]
		act.Result = &result
		m.Actions[action] = act
		return m.Validate()
	}
	assert.NoError(t, validate("list_models"))
	assert.Error(t, validate("loaded_models"))
}

func TestSweepModels_EmitsWhenAModelIsUnloadedButStillListed(t *testing.T) {
	m := loadedActionManifest()
	delete(m.Actions, "loaded_models")
	m.Actions["list_models"] = Action{
		HTTP:   &ActionHTTP{Method: "GET", Path: "/v1/models"},
		Result: &ActionResult{Array: "data", Field: "id", Details: true},
	}
	ex := newTestExecutor(t, m)
	ctx := t.Context()
	t.Cleanup(func() { _ = ex.Stop("fake") })
	require.NoError(t, ex.Start(ctx, "fake"))
	loaded, unloaded := true, false
	details := func(isLoaded *bool) map[string]map[string]noderec.ModelDetails {
		return map[string]map[string]noderec.ModelDetails{
			"fake": {"llama3.2:1b": {ContextLength: 8192, Loaded: isLoaded}},
		}
	}

	_, prev, res := ex.sweepModels(ctx, modelLists{})
	assert.Equal(t, details(&loaded), res.DetailsByEngine)
	changed, prev, _ := ex.sweepModels(ctx, prev)
	assert.Empty(t, changed, "nothing changed")

	setLoaded(t, ex, nil)
	changed, prev, res = ex.sweepModels(ctx, prev)
	assert.Equal(t, []string{"fake"}, changed)
	assert.Equal(t, details(&unloaded), res.DetailsByEngine)

	changed, _, _ = ex.sweepModels(ctx, prev)
	assert.Empty(t, changed, "the change is announced once")
}
