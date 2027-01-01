// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package noderec

import "maps"

// ModelDetails is what an engine's server says about one of its models. Servers
// report different subsets, so an unset field means "not reported", which a
// consumer must not show as a negative answer.
type ModelDetails struct {
	// ContextLength is the most tokens a request may use, prompt and answer.
	ContextLength int64 `json:"contextLength,omitempty"`
	// ImageInput reports whether the model accepts images.
	ImageInput *bool `json:"imageInput,omitempty"`
	// Loaded reports whether the model is in memory now.
	Loaded *bool `json:"loaded,omitempty"`
}

// IsZero reports whether the server said nothing about the model.
func (d ModelDetails) IsZero() bool { return d.Equal(ModelDetails{}) }

// Equal compares reported values rather than the pointers that hold them.
func (d ModelDetails) Equal(other ModelDetails) bool {
	return d.ContextLength == other.ContextLength &&
		equalOptional(d.ImageInput, other.ImageInput) &&
		equalOptional(d.Loaded, other.Loaded)
}

func equalOptional(a, b *bool) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// EqualModelDetails compares the details of one engine's models, by model name.
func EqualModelDetails(a, b map[string]ModelDetails) bool {
	return maps.EqualFunc(a, b, ModelDetails.Equal)
}
