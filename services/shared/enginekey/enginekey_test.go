// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package enginekey

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func writeKey(t *testing.T, base, engine, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Join(base, engine), 0o700))
	require.NoError(t, os.WriteFile(Path(base, engine), []byte(content), 0o600))
}

func TestRead_TrimsTheKeyAPersonPasted(t *testing.T) {
	base := t.TempDir()
	writeKey(t, base, "openai", "  sk-local-123\n")

	assert.Equal(t, "sk-local-123", Read(base, "openai"))
}

func TestRead_NoKeyFileMeansNoKey(t *testing.T) {
	assert.Empty(t, Read(t.TempDir(), "openai"))
	assert.Empty(t, Read("", "openai"))
}

func TestRead_RejectsWhatCannotBeAHeaderValue(t *testing.T) {
	base := t.TempDir()
	writeKey(t, base, "openai", "first\nsecond")
	assert.Empty(t, Read(base, "openai"), "a line break would split the Authorization header")

	writeKey(t, base, "openai", strings.Repeat("k", maxKeyBytes+1))
	assert.Empty(t, Read(base, "openai"), "an oversized file is not a key")
}

func TestAuthorize_ReplacesTheClientsHeader(t *testing.T) {
	req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1/v1/models", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer client-token")

	Authorize(req, "server-key")

	assert.Equal(t, "Bearer server-key", req.Header.Get("Authorization"))
}

func TestAuthorize_WithoutAKeyLeavesTheRequestAlone(t *testing.T) {
	req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1/v1/models", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer client-token")

	Authorize(req, "")

	assert.Equal(t, "Bearer client-token", req.Header.Get("Authorization"))
}
