// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"slices"

	"nvpair-shared/noderec"
)

// contextLengthFields are the names servers give a model's context length in an
// OpenAI model list, most specific first: meta.n_ctx is the size the server is
// running with, where the others can be the model's own maximum.
var contextLengthFields = []string{"meta.n_ctx", "context_length", "max_model_len", "max_context_length"}

// extractModelDetails reads what an OpenAI model list says about each model
// beyond its name. The list format defines none of these fields, so each one is
// optional and a value of an unexpected type counts as not reported.
func extractModelDetails(raw json.RawMessage, spec *ActionResult) map[string]noderec.ModelDetails {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return nil
	}
	var rows []map[string]json.RawMessage
	if err := json.Unmarshal(obj[spec.Array], &rows); err != nil {
		return nil
	}
	var details map[string]noderec.ModelDetails
	for _, row := range rows {
		var name string
		if err := json.Unmarshal(row[spec.Field], &name); err != nil || name == "" {
			continue
		}
		reported := modelDetails(row)
		if reported.IsZero() {
			continue
		}
		if details == nil {
			details = make(map[string]noderec.ModelDetails)
		}
		details[name] = reported
	}
	return details
}

func modelDetails(row map[string]json.RawMessage) noderec.ModelDetails {
	var details noderec.ModelDetails
	for _, field := range contextLengthFields {
		if length, ok := decodeField[int64](row, field); ok && length > 0 {
			details.ContextLength = length
			break
		}
	}
	if inputs, ok := decodeField[[]string](row, "architecture.input_modalities"); ok && len(inputs) > 0 {
		acceptsImages := slices.Contains(inputs, "image")
		details.ImageInput = &acceptsImages
	}
	if status, ok := decodeField[string](row, "status.value"); ok && status != "" {
		loaded := status == "loaded"
		details.Loaded = &loaded
	}
	return details
}

// decodeField decodes the value at a dot-separated path. ok is false when it is
// missing or has another type.
func decodeField[T any](row map[string]json.RawMessage, path string) (value T, ok bool) {
	raw, found := resolveObjectPath(row, path)
	if !found {
		return value, false
	}
	err := json.Unmarshal(raw, &value)
	return value, err == nil
}
