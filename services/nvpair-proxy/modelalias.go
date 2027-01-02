// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"nvpair-shared/modelalias"
)

// setModelAliases replaces the aliases this proxy resolves.
func (p *Proxy) setModelAliases(aliases []modelalias.Alias) error {
	next := make(map[string][]string, len(aliases))
	for _, alias := range aliases {
		if err := alias.Validate(); err != nil {
			return fmt.Errorf("alias %q: %w", alias.Name, err)
		}
		next[alias.Name] = slices.Clone(alias.Models)
	}
	p.aliasMu.Lock()
	defer p.aliasMu.Unlock()
	p.modelAliases = next
	return nil
}

// aliasModels returns the models an alias stands for, or nil when name is not
// an alias on this engine. A model that a node advertises under the same name
// takes precedence, so adding an alias never hides a real model.
func (f *facade) aliasModels(name string) []string {
	if !f.profile.SupportsAliases || name == "" {
		return nil
	}
	f.host.aliasMu.RLock()
	models := findAlias(f.host.modelAliases, name)
	f.host.aliasMu.RUnlock()
	if models == nil || slices.ContainsFunc(f.discovery.Nodes(), func(n Node) bool {
		return nodeAdvertisesModel(f.profile, n, name)
	}) {
		return nil
	}
	return models
}

// findAlias looks up an alias ignoring case. An exact match comes first, because
// members that were apart can each have added a different capitalization.
func findAlias(aliases map[string][]string, name string) []string {
	if models, ok := aliases[name]; ok {
		return models
	}
	for _, alias := range slices.Sorted(maps.Keys(aliases)) {
		if strings.EqualFold(alias, name) {
			return aliases[alias]
		}
	}
	return nil
}

// resolveRequested returns the candidates for a requested model or alias. For
// an alias, every owner of its first model precedes every owner of the next, so
// a later model is tried only once the earlier ones have failed.
func (f *facade) resolveRequested(requested string) (candidates []candidate, isAlias bool) {
	models := f.aliasModels(requested)
	if models == nil {
		return f.resolveCandidates(requested), false
	}
	for _, model := range models {
		candidates = append(candidates, f.resolveCandidates(model)...)
	}
	return candidates, true
}

// reserveRequested reserves capacity among the owners of the first available
// model only. Balancing across an alias's models would let a less loaded node
// override the order the user chose. The node that last answered the
// conversation is preferred.
func (p *Proxy) reserveRequested(f *facade, candidates []candidate, history conversation) ([]candidate, reservation) {
	if len(candidates) == 0 {
		return candidates, reservation{}
	}
	owners := slices.IndexFunc(candidates, func(c candidate) bool { return c.model != candidates[0].model })
	if owners < 0 {
		owners = len(candidates)
	}
	last := p.conversations.recall(history, candidates[0].model, time.Now())
	first, held := p.reserveCandidate(f, candidates[:owners:owners], last)
	return slices.Concat(first, candidates[owners:]), held
}

// withModel returns a JSON request body with its model replaced and every other
// byte unchanged, so numbers and field order reach the server as the client
// sent them.
func withModel(body []byte, model string) ([]byte, error) {
	replacement, err := json.Marshal(model)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	if start, err := dec.Token(); err != nil || start != json.Delim('{') {
		return nil, errors.New("request body is not a JSON object")
	}
	var out bytes.Buffer
	copied := 0
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			return nil, err
		}
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, err
		}
		// The proxy read the model with encoding/json, which ignores key case.
		if name, ok := key.(string); !ok || !strings.EqualFold(name, "model") {
			continue
		}
		end := int(dec.InputOffset())
		out.Write(body[copied : end-len(value)])
		out.Write(replacement)
		copied = end
	}
	out.Write(body[copied:])
	return out.Bytes(), nil
}

// aliasListItems returns a /v1/models record for each alias that has at least
// one listed model, so that applications can pick an alias by name.
func (f *facade) aliasListItems(listed map[string]modelListItem) ([]json.RawMessage, error) {
	if !f.profile.SupportsAliases {
		return nil, nil
	}
	f.host.aliasMu.RLock()
	defer f.host.aliasMu.RUnlock()
	var names []string
	for name, models := range f.host.modelAliases {
		if _, taken := listed[name]; taken {
			continue
		}
		if slices.ContainsFunc(models, func(model string) bool { _, ok := listed[model]; return ok }) {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	records := make([]json.RawMessage, 0, len(names))
	for _, name := range names {
		record, err := json.Marshal(map[string]any{"id": name, "object": "model", "owned_by": "switchyard", "created": 0})
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, nil
}

// noteFailure records a node that failed the request while serving model.
// Slices are replaced rather than extended because emitted snapshots share them.
func (w *Workload) noteFailure(nodeID string) {
	if !slices.Contains(w.FailedOn, nodeID) {
		w.FailedOn = append(slices.Clone(w.FailedOn), nodeID)
	}
}

// switchModel points an alias's workload at the model now being tried. FailedOn
// describes the current model, so failures of the previous one move aside.
func (w *Workload) switchModel(model string) {
	if w.Model == model {
		return
	}
	all := slices.Clone(w.FallbackFrom)
	for _, nodeID := range w.FailedOn {
		all = append(all, ModelFailure{Model: w.Model, NodeID: nodeID})
	}
	w.Model, w.FailedOn, w.FallbackFrom = model, nil, nil
	for _, failure := range all {
		if failure.Model == model {
			w.FailedOn = append(w.FailedOn, failure.NodeID)
		} else {
			w.FallbackFrom = append(w.FallbackFrom, failure)
		}
	}
}
