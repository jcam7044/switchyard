// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// withEngineAPIKey stands in for the key file the desktop app writes.
func withEngineAPIKey(t *testing.T, key string) {
	t.Helper()
	previous := engineAPIKey
	engineAPIKey = func(string) string { return key }
	t.Cleanup(func() { engineAPIKey = previous })
}

// authRecorder is an engine server that records the Authorization header of
// each request and answers like an OpenAI-compatible chat endpoint.
func authRecorder(t *testing.T) (*httptest.Server, chan string) {
	t.Helper()
	seen := make(chan string, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen <- r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"object":"chat.completion","choices":[]}`))
	}))
	t.Cleanup(srv.Close)
	return srv, seen
}

func chatRequest(model string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"`+model+`","messages":[]}`))
	req.RemoteAddr = "127.0.0.1:40000"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer client-token")
	return req
}

// A request routed to this machine's own server carries the key the user saved
// for it, in place of whatever the client sent.
func TestHandlePlain_SendsTheLocalServersAPIKey(t *testing.T) {
	profile, ok := profileFor("openai")
	require.True(t, ok)
	withEngineAPIKey(t, "sk-home-lab")
	engine, seen := authRecorder(t)
	disc := NewDiscovery()
	local := nodeForModel(t, "this-node", engine.URL, "my-model")
	disc.SetLocal(local)
	p := testProxy(profile, disc, profile.FacadePort)
	f := p.soleFacade()
	require.NoError(t, f.setLocalBackend(localBackend{Engine: "openai", Host: "127.0.0.1", Port: local.Port, Healthy: true}))
	rec := httptest.NewRecorder()

	f.handlePlain(rec, chatRequest("my-model"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "Bearer sk-home-lab", <-seen)
}

// The key never leaves this machine: a manually added node is someone else's
// server, so it receives the client's own header, not this node's key.
func TestHandlePlain_DoesNotSendTheKeyToOtherNodes(t *testing.T) {
	profile, ok := profileFor("openai")
	require.True(t, ok)
	withEngineAPIKey(t, "sk-home-lab")
	engine, seen := authRecorder(t)
	disc := NewDiscovery()
	disc.AddManual(nodeForModel(t, "other-node", engine.URL, "my-model"))
	p := testProxy(profile, disc, profile.FacadePort)
	rec := httptest.NewRecorder()

	p.soleFacade().handlePlain(rec, chatRequest("my-model"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "Bearer client-token", <-seen)
}

// A request a peer routed here arrives at the cluster ingress and is handed to
// this machine's server, which needs this machine's key.
func TestLocalReverseProxy_SendsTheLocalServersAPIKey(t *testing.T) {
	profile, ok := profileFor("openai")
	require.True(t, ok)
	withEngineAPIKey(t, "sk-home-lab")
	engine, seen := authRecorder(t)
	p := testProxy(profile, NewDiscovery(), profile.FacadePort)
	target, err := url.Parse(engine.URL)
	require.NoError(t, err)
	rp := p.soleFacade().newLocalReverseProxy(target)
	rec := httptest.NewRecorder()

	rp.ServeHTTP(rec, chatRequest("my-model"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "Bearer sk-home-lab", <-seen)
}
