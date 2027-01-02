// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"time"
)

// maxMeteredLineBytes bounds how much of one stream line is held for reading.
// A longer line is skipped, so it costs accuracy rather than memory.
const maxMeteredLineBytes = 1 << 20

// Performance is how fast a node generated one streamed response. It holds
// counts and durations only, never any of the generated text.
type Performance struct {
	// FirstTokenMs runs from dispatch to this node until its first output, so
	// it includes time spent waiting in the engine and reading the prompt.
	FirstTokenMs int64 `json:"firstTokenMs"`
	// GenerationMs runs from the first output to the last.
	GenerationMs int64 `json:"generationMs"`
	OutputTokens int64 `json:"outputTokens"`
	// OutputTokensEstimated is set when the server reported no usage and the
	// count is the number of output events, which is usually one per token.
	OutputTokensEstimated bool `json:"outputTokensEstimated,omitempty"`
	// Prompt is nil when the server did not report its prompt cache.
	Prompt *PromptTokens `json:"prompt,omitempty"`
}

// PromptTokens is the length of a prompt and how much of it the server reused
// from its cache instead of reading it again.
type PromptTokens struct {
	Total  int64 `json:"total"`
	Cached int64 `json:"cached"`
}

// generationMeter reads an OpenAI-style event stream as it is copied to the
// client and times its output. It passes every byte through unchanged.
//
// The first byte is not the first token: servers send keepalive comments and an
// empty role event while the prompt is still being read, so events are parsed.
//
// It is used only by the goroutine that copies the response.
type generationMeter struct {
	io.ReadCloser
	dispatched time.Time

	line     []byte
	skipLine bool

	first, last time.Time
	events      int64
	usageTokens int64
	prompt      *PromptTokens
}

// newGenerationMeter wraps resp's body, or returns nil when the response is not
// a readable event stream. A buffered response cannot be timed, because it
// arrives all at once after generation has finished.
func newGenerationMeter(resp *http.Response, dispatched time.Time) *generationMeter {
	mediaType, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || mediaType != "text/event-stream" {
		return nil
	}
	if enc := resp.Header.Get("Content-Encoding"); enc != "" && enc != "identity" {
		return nil
	}
	return &generationMeter{ReadCloser: resp.Body, dispatched: dispatched}
}

func (m *generationMeter) Read(p []byte) (int, error) {
	n, err := m.ReadCloser.Read(p)
	if n > 0 {
		m.observe(p[:n], time.Now())
	}
	return n, err
}

func (m *generationMeter) observe(b []byte, now time.Time) {
	for len(b) > 0 {
		end := bytes.IndexByte(b, '\n')
		part := b
		if end >= 0 {
			part = b[:end]
		}
		if len(m.line)+len(part) > maxMeteredLineBytes {
			m.skipLine = true
			m.line = nil
		}
		if !m.skipLine {
			m.line = append(m.line, part...)
		}
		if end < 0 {
			return
		}
		if !m.skipLine {
			m.observeLine(m.line, now)
		}
		m.line = m.line[:0]
		m.skipLine = false
		b = b[end+1:]
	}
}

type streamUsage struct {
	CompletionTokens int64 `json:"completion_tokens"` // chat and text completions
	OutputTokens     int64 `json:"output_tokens"`     // responses

	PromptTokens        int64         `json:"prompt_tokens"`
	PromptTokensDetails *cacheDetails `json:"prompt_tokens_details"`
	InputTokens         int64         `json:"input_tokens"` // responses
	InputTokensDetails  *cacheDetails `json:"input_tokens_details"`
}

// cacheDetails keeps a missing count apart from a count of zero.
type cacheDetails struct {
	CachedTokens *int64 `json:"cached_tokens"`
}

// streamTimings is what llama.cpp servers report, even to a client that did not
// ask for usage. PromptN leaves out the reused tokens.
type streamTimings struct {
	CacheN  *int64 `json:"cache_n"`
	PromptN int64  `json:"prompt_n"`
}

// streamEvent is the part of a chat completion, text completion or responses
// event that says whether it carries output and how many tokens were produced.
type streamEvent struct {
	Choices []struct {
		Text  string `json:"text"`
		Delta struct {
			Content          json.RawMessage `json:"content"`
			ReasoningContent json.RawMessage `json:"reasoning_content"`
			Reasoning        json.RawMessage `json:"reasoning"`
			ToolCalls        json.RawMessage `json:"tool_calls"`
		} `json:"delta"`
	} `json:"choices"`
	// Delta is the output of a responses event, such as
	// response.output_text.delta.
	Delta    json.RawMessage `json:"delta"`
	Usage    *streamUsage    `json:"usage"`
	Timings  *streamTimings  `json:"timings"`
	Response struct {
		Usage *streamUsage `json:"usage"`
	} `json:"response"`
}

func (m *generationMeter) observeLine(line []byte, now time.Time) {
	data, ok := bytes.CutPrefix(line, []byte("data:"))
	if !ok {
		return
	}
	var ev streamEvent
	if err := json.Unmarshal(data, &ev); err != nil {
		return // the [DONE] marker, or a shape this does not know
	}
	for _, usage := range []*streamUsage{ev.Usage, ev.Response.Usage} {
		if usage != nil {
			// Some servers send a running total, so the latest one wins.
			m.usageTokens = max(m.usageTokens, usage.CompletionTokens, usage.OutputTokens)
			m.notePrompt(usage.PromptTokens, usage.PromptTokensDetails)
			m.notePrompt(usage.InputTokens, usage.InputTokensDetails)
		}
	}
	if t := ev.Timings; t != nil && t.CacheN != nil {
		m.notePrompt(*t.CacheN+t.PromptN, &cacheDetails{CachedTokens: t.CacheN})
	}
	if !ev.hasOutput() {
		return
	}
	if m.first.IsZero() {
		m.first = now
	}
	m.last = now
	m.events++
}

// notePrompt records the prompt's reuse, unless the server did not report it or
// the counts make no sense.
func (m *generationMeter) notePrompt(total int64, details *cacheDetails) {
	if details == nil || details.CachedTokens == nil {
		return
	}
	if cached := *details.CachedTokens; total > 0 && cached >= 0 && cached <= total {
		m.prompt = &PromptTokens{Total: total, Cached: cached}
	}
}

func (ev *streamEvent) hasOutput() bool {
	if hasValue(ev.Delta) {
		return true
	}
	for _, c := range ev.Choices {
		if c.Text != "" || hasValue(c.Delta.Content) || hasValue(c.Delta.ReasoningContent) ||
			hasValue(c.Delta.Reasoning) || hasValue(c.Delta.ToolCalls) {
			return true
		}
	}
	return false
}

// hasValue reports whether a JSON value is present and not null or empty.
func hasValue(raw json.RawMessage) bool {
	switch string(raw) {
	case "", "null", `""`, "[]", "{}":
		return false
	}
	return true
}

// performance returns the measurement, or nil if the stream had no output.
func (m *generationMeter) performance() *Performance {
	if m == nil || m.first.IsZero() {
		return nil
	}
	perf := &Performance{
		FirstTokenMs: m.first.Sub(m.dispatched).Milliseconds(),
		GenerationMs: m.last.Sub(m.first).Milliseconds(),
		OutputTokens: m.usageTokens,
		Prompt:       m.prompt,
	}
	if perf.OutputTokens == 0 {
		perf.OutputTokens = m.events
		perf.OutputTokensEstimated = true
	}
	return perf
}

// isNodeFailure reports whether a status means the node failed the request. A
// 4xx is the request's fault, a stale model list (404) or a busy server (429),
// none of which says the model is unhealthy.
func isNodeFailure(status int) bool {
	return status >= http.StatusInternalServerError || status == http.StatusRequestTimeout
}
