// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Package enginekey reads the API key a user-run engine's server requires.
//
// The key lives in a file beside the engine's start and stop scripts,
// <install base>/<engine>/api-key, written by the desktop app with owner-only
// permissions. It is a property of this machine's server: it is never
// advertised, relayed to peers, or included in engine settings, so each node
// keeps the key for its own server and a peer's requests reach that server
// through this node's proxy, which adds the key.
package enginekey

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"nvpair-shared/appdir"
)

// FileName is the key file's name inside the engine's install directory.
const FileName = "api-key"

// maxKeyBytes bounds the read: a key is a short token, and a larger file is not
// one.
const maxKeyBytes = 4096

// Path returns the key file for engine under installBase.
func Path(installBase, engine string) string {
	return filepath.Join(installBase, engine, FileName)
}

// DefaultInstallBase is the per-user engine install base, <app data>/engine-bin.
func DefaultInstallBase() (string, error) {
	return appdir.Path("engine-bin")
}

// Read returns engine's API key under installBase, or "" when none is set. A
// missing, empty, unreadable or oversized file all mean no key: the server is
// then called without one, which is right for a server that does not need it.
func Read(installBase, engine string) string {
	if installBase == "" || engine == "" {
		return ""
	}
	f, err := os.Open(Path(installBase, engine))
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, maxKeyBytes+1)
	n, _ := f.Read(buf)
	if n > maxKeyBytes {
		return ""
	}
	key := strings.TrimSpace(string(buf[:n]))
	if strings.ContainsAny(key, "\r\n") {
		return ""
	}
	return key
}

// ReadDefault reads engine's key from the default install base.
func ReadDefault(engine string) string {
	base, err := DefaultInstallBase()
	if err != nil {
		return ""
	}
	return Read(base, engine)
}

// Authorize sets the bearer Authorization header for key, replacing any the
// request already carries. With no key it leaves the request unchanged.
func Authorize(req *http.Request, key string) {
	if key == "" {
		return
	}
	req.Header.Set("Authorization", "Bearer "+key)
}
