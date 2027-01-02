// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func eventStream(body io.Reader) *http.Response {
	return &http.Response{
		Header: http.Header{"Content-Type": {"text/event-stream; charset=utf-8"}},
		Body:   io.NopCloser(body),
	}
}

func TestGenerationMeter_CountsOutputTokens(t *testing.T) {
	test := func(name, stream string, wantTokens int64, wantEstimated bool) {
		t.Run(name, func(t *testing.T) {
			// One byte per read, so every event arrives split across reads.
			meter := newGenerationMeter(eventStream(iotest.OneByteReader(strings.NewReader(stream))), time.Now())
			require.NotNil(t, meter)

			copied, err := io.ReadAll(meter)

			require.NoError(t, err)
			assert.Equal(t, stream, string(copied), "the client's bytes must be unchanged")
			perf := meter.performance()
			require.NotNil(t, perf)
			assert.Equal(t, wantTokens, perf.OutputTokens)
			assert.Equal(t, wantEstimated, perf.OutputTokensEstimated)
		})
	}

	test("chat stream with usage",
		"data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\r\n\r\n"+
			"data: {\"choices\":[],\"usage\":{\"completion_tokens\":12}}\r\n\r\ndata: [DONE]\r\n\r\n", 12, false)
	test("chat stream without usage counts reasoning, content and tool calls",
		`data: {"choices":[{"delta":{"reasoning_content":"a"}}],"usage":null}`+"\n\n"+
			`data: {"choices":[{"delta":{"content":"b"}}]}`+"\n\n"+
			`data: {"choices":[{"delta":{"tool_calls":[{"index":0}]}}]}`+"\n\n", 3, true)
	test("text completion stream",
		`data: {"choices":[{"text":"a"}]}`+"\n\n"+`data: {"choices":[{"text":"b"}]}`+"\n\n", 2, true)
	test("responses stream",
		`data: {"type":"response.output_text.delta","delta":"a"}`+"\n\n"+
			`data: {"type":"response.completed","response":{"usage":{"output_tokens":9}}}`+"\n\n", 9, false)
}

func TestGenerationMeter_ReadsHowMuchOfThePromptWasReused(t *testing.T) {
	for _, tt := range []struct {
		name, last string
		want       *PromptTokens
	}{
		{"chat usage", `{"usage":{"prompt_tokens":100,"prompt_tokens_details":{"cached_tokens":90}}}`, &PromptTokens{Total: 100, Cached: 90}},
		{"nothing reused", `{"usage":{"prompt_tokens":100,"prompt_tokens_details":{"cached_tokens":0}}}`, &PromptTokens{Total: 100}},
		{"responses usage", `{"response":{"usage":{"input_tokens":100,"input_tokens_details":{"cached_tokens":90}}}}`, &PromptTokens{Total: 100, Cached: 90}},
		{"llama.cpp timings", `{"timings":{"cache_n":90,"prompt_n":10}}`, &PromptTokens{Total: 100, Cached: 90}},
		{"no cache report", `{"usage":{"prompt_tokens":100,"prompt_tokens_details":null}}`, nil},
		{"details without a count", `{"usage":{"prompt_tokens":100,"prompt_tokens_details":{"audio_tokens":0}}}`, nil},
		{"more reused than sent", `{"usage":{"prompt_tokens":10,"prompt_tokens_details":{"cached_tokens":90}}}`, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			stream := `data: {"choices":[{"text":"a"}]}` + "\n\ndata: " + tt.last + "\n\n"
			meter := newGenerationMeter(eventStream(strings.NewReader(stream)), time.Now())
			_, err := io.ReadAll(meter)
			require.NoError(t, err)

			require.NotNil(t, meter.performance())
			assert.Equal(t, tt.want, meter.performance().Prompt)
		})
	}
}

// Servers send keepalives and an empty role event while still reading the
// prompt, so neither may stop the first-token clock.
func TestGenerationMeter_TimesFirstRealOutput(t *testing.T) {
	dispatched := time.Now()
	meter := newGenerationMeter(eventStream(strings.NewReader("")), dispatched)
	require.NotNil(t, meter)

	meter.observe([]byte(": keep-alive\n\n"), dispatched.Add(10*time.Millisecond))
	meter.observe([]byte(`data: {"choices":[{"delta":{"role":"assistant","content":""}}]}`+"\n\n"), dispatched.Add(20*time.Millisecond))
	require.Nil(t, meter.performance(), "no output has arrived yet")
	meter.observe([]byte(`data: {"choices":[{"delta":{"content":"a"}}]}`+"\n\n"), dispatched.Add(500*time.Millisecond))
	meter.observe([]byte(`data: {"choices":[{"delta":{"content":"b"}}]}`+"\n\n"), dispatched.Add(700*time.Millisecond))
	meter.observe([]byte(`data: {"choices":[{"delta":{},"finish_reason":"stop"}]}`+"\n\n"), dispatched.Add(900*time.Millisecond))

	assert.Equal(t, &Performance{FirstTokenMs: 500, GenerationMs: 200, OutputTokens: 2, OutputTokensEstimated: true}, meter.performance())
}

func TestGenerationMeter_SkipsOversizedLine(t *testing.T) {
	stream := "data: " + strings.Repeat("x", maxMeteredLineBytes+1) + "\n" + `data: {"choices":[{"text":"a"}]}` + "\n"
	meter := newGenerationMeter(eventStream(strings.NewReader(stream)), time.Now())
	require.NotNil(t, meter)

	copied, err := io.ReadAll(meter)

	require.NoError(t, err)
	assert.Len(t, copied, len(stream))
	require.NotNil(t, meter.performance())
	assert.Equal(t, int64(1), meter.performance().OutputTokens)
}

func TestNewGenerationMeter_IgnoresUnreadableResponses(t *testing.T) {
	buffered := eventStream(strings.NewReader("{}"))
	buffered.Header.Set("Content-Type", "application/json")
	assert.Nil(t, newGenerationMeter(buffered, time.Now()), "buffered JSON")

	compressed := eventStream(strings.NewReader(""))
	compressed.Header.Set("Content-Encoding", "gzip")
	assert.Nil(t, newGenerationMeter(compressed, time.Now()), "compressed stream")
}

// terminalWorkload returns the last workload event the proxy emitted.
func terminalWorkload(t *testing.T, rec *recRW) Workload {
	t.Helper()
	var last Workload
	for line := range strings.Lines(rec.String()) {
		var msg struct {
			Method string         `json:"method"`
			Params workloadParams `json:"params"`
		}
		require.NoError(t, json.Unmarshal([]byte(line), &msg))
		if msg.Method == workloadCompletedMethod || msg.Method == workloadErroredMethod {
			last = msg.Params.WorkloadInfo
		}
	}
	require.NotEmpty(t, last.ID, "no terminal workload event")
	return last
}

func openAIProxy(t *testing.T, engineName string, nodes ...Node) (*facade, *recRW) {
	t.Helper()
	profile, ok := profileFor(engineName)
	require.True(t, ok)
	disc := NewDiscovery()
	for _, n := range nodes {
		disc.AddManual(n)
	}
	rec := &recRW{}
	return newTestProxy(profile, NewCodec(rec), disc, profile.FacadePort).soleFacade(), rec
}

func streamingServer(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, err := io.WriteString(w, `data: {"choices":[{"delta":{"content":"hi"}}]}`+"\n\n"+
			`data: {"choices":[],"usage":{"completion_tokens":7}}`+"\n\n")
		assert.NoError(t, err)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestHandleHTTP_ReportsPerformanceOnlyForMeasuredEngines(t *testing.T) {
	server := streamingServer(t)

	measured, measuredEvents := openAIProxy(t, "openai", nodeForModel(t, "node-a", server, "m"))
	measured.handleHTTP(httptest.NewRecorder(), chatRequest("m"))
	done := terminalWorkload(t, measuredEvents)
	require.NotNil(t, done.Performance)
	assert.Equal(t, int64(7), done.Performance.OutputTokens)
	assert.Empty(t, done.FailedOn)

	unmeasured, unmeasuredEvents := openAIProxy(t, "vllm", nodeForModel(t, "node-a", server, "m"))
	unmeasured.handleHTTP(httptest.NewRecorder(), chatRequest("m"))
	assert.Nil(t, terminalWorkload(t, unmeasuredEvents).Performance)
}

// The request succeeds, so only failedOn shows that the first node is unwell.
func TestHandleHTTP_RecordsNodeThatFailedBeforeFailover(t *testing.T) {
	broken, _ := newCountingServer(t, http.StatusInternalServerError, "{}")
	f, events := openAIProxy(t, "openai",
		nodeForModel(t, "node-a", broken, "m"), nodeForModel(t, "node-b", streamingServer(t), "m"))

	f.handleHTTP(httptest.NewRecorder(), chatRequest("m"))

	done := terminalWorkload(t, events)
	assert.Equal(t, "completed", done.State)
	assert.Equal(t, "node-b", done.ScheduledOn)
	assert.Equal(t, []string{"node-a"}, done.FailedOn)
}

func TestHandleHTTP_AttributesFailuresToTheNodeOnlyWhenItIsAtFault(t *testing.T) {
	test := func(name string, status int, want []string) {
		t.Run(name, func(t *testing.T) {
			server, _ := newCountingServer(t, status, "{}")
			f, events := openAIProxy(t, "openai", nodeForModel(t, "node-a", server, "m"))

			f.handleHTTP(httptest.NewRecorder(), chatRequest("m"))

			done := terminalWorkload(t, events)
			assert.Equal(t, "failed", done.State)
			assert.Equal(t, want, done.FailedOn)
		})
	}
	test("server error is listed once across retries", http.StatusInternalServerError, []string{"node-a"})
	test("invalid request", http.StatusBadRequest, nil)
	test("busy server", http.StatusTooManyRequests, nil)
	test("model no longer served", http.StatusNotFound, nil)
}

func TestHandleHTTP_RecordsUnreachableNode(t *testing.T) {
	gone := httptest.NewServer(http.NotFoundHandler())
	node := nodeForModel(t, "node-a", gone.URL, "m")
	gone.Close()
	f, events := openAIProxy(t, "openai", node)
	setForTest(t, &jobDeadline, 300*time.Millisecond)

	f.handleHTTP(httptest.NewRecorder(), chatRequest("m"))

	done := terminalWorkload(t, events)
	assert.Equal(t, "failed", done.State)
	assert.Equal(t, []string{"node-a"}, done.FailedOn)
}

// A response cut off partway counts against the node even though the workload
// itself is reported completed. A real server is needed, because ReverseProxy
// only aborts the handler when it detects one.
func TestHandleHTTP_RecordsNodeThatBreaksOffItsAnswer(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, err := io.WriteString(w, `data: {"choices":[{"delta":{"content":"hi"}}]}`+"\n\n")
		assert.NoError(t, err)
		assert.NoError(t, http.NewResponseController(w).Flush())
		panic(http.ErrAbortHandler)
	}))
	defer upstream.Close()
	f, events := openAIProxy(t, "openai", nodeForModel(t, "node-a", upstream.URL, "m"))
	front := httptest.NewServer(http.HandlerFunc(f.handleHTTP))
	defer front.Close()

	resp, err := http.Post(front.URL+"/v1/chat/completions", "application/json", strings.NewReader(`{"model":"m"}`))
	require.NoError(t, err)
	_, err = io.Copy(io.Discard, resp.Body)
	require.Error(t, err, "the client should see the broken stream")
	require.NoError(t, resp.Body.Close())

	waitForCond(t, 5*time.Second, "terminal workload event", func() bool {
		return events.count("workload:completed") == 1
	})
	done := terminalWorkload(t, events)
	assert.Equal(t, []string{"node-a"}, done.FailedOn)
	assert.Nil(t, done.Performance)
}
