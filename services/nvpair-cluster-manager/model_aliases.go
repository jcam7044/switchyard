// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"nvpair-shared/modelalias"
)

const (
	modelAliasesFile = "model-aliases.json"

	// modelAliasesPath is the mTLS endpoint where members exchange aliases. A
	// peer that predates it answers 404, which is not an error.
	modelAliasesPath = "/v1/cluster/model-aliases"

	// maxAliasRevision keeps a bad peer from exhausting the revision space, which
	// would leave an alias that nobody could edit again.
	maxAliasRevision = int64(1) << 53
)

// aliasEntry is one alias as members exchange it. A removed alias stays as a
// tombstone, so a member that was offline does not bring it back.
type aliasEntry struct {
	modelalias.Alias
	Deleted bool `json:"deleted,omitempty"`
	// Revision is the edit time in Unix milliseconds, raised where necessary to
	// exceed the edit it replaces. The latest edit therefore wins, and an edit
	// always supersedes the version its author saw even when clocks disagree.
	Revision int64 `json:"revision"`
	// UpdatedBy breaks a tie, so that every member picks the same winner.
	UpdatedBy string `json:"updatedBy"`
}

type aliasEnvelope struct {
	Entries []aliasEntry `json:"entries"`
}

func (e aliasEntry) supersedes(old aliasEntry) bool {
	if e.Revision != old.Revision {
		return e.Revision > old.Revision
	}
	return e.UpdatedBy > old.UpdatedBy
}

func (e aliasEntry) valid() bool {
	if e.Revision <= 0 || e.Revision > maxAliasRevision || e.UpdatedBy == "" {
		return false
	}
	if e.Deleted {
		return modelalias.ValidateName(e.Name) == nil
	}
	return e.Validate() == nil
}

func (m *Manager) modelAliasesFilePath() string {
	return filepath.Join(m.clusterDir, modelAliasesFile)
}

// loadModelAliases restores the saved aliases. An unreadable file is not fatal:
// pairing must keep working, and a peer supplies the aliases again.
func (m *Manager) loadModelAliases() {
	data, err := os.ReadFile(m.modelAliasesFilePath())
	if os.IsNotExist(err) {
		return
	}
	var saved aliasEnvelope
	if err == nil {
		err = json.Unmarshal(data, &saved)
	}
	if err != nil {
		log.Printf("load model aliases: %v", err)
		return
	}
	m.aliasMu.Lock()
	defer m.aliasMu.Unlock()
	for _, entry := range saved.Entries {
		if entry.valid() {
			m.modelAliases[entry.Name] = entry
		}
	}
}

func sortedAliasEntries(entries map[string]aliasEntry) []aliasEntry {
	return slices.SortedFunc(maps.Values(entries), func(a, b aliasEntry) int {
		return cmp.Compare(a.Name, b.Name)
	})
}

// modelAliasListLocked returns the aliases in use. Caller holds aliasMu.
func (m *Manager) modelAliasListLocked() modelalias.List {
	list := modelalias.List{Aliases: []modelalias.Alias{}}
	for _, entry := range sortedAliasEntries(m.modelAliases) {
		if !entry.Deleted {
			list.Aliases = append(list.Aliases, entry.Alias)
		}
	}
	return list
}

// commitModelAliasesLocked saves next, adopts it, and announces it. The
// announcement is made under the lock so that announcements cannot be reordered.
// Caller holds aliasMu.
func (m *Manager) commitModelAliasesLocked(next map[string]aliasEntry) error {
	data, err := json.MarshalIndent(aliasEnvelope{Entries: sortedAliasEntries(next)}, "", "  ")
	if err != nil {
		return err
	}
	if err := atomicWrite(m.modelAliasesFilePath(), data, 0o600); err != nil {
		return err
	}
	m.modelAliases = next
	if err := m.codec.Notify("cluster:model-aliases-changed", m.modelAliasListLocked()); err != nil {
		log.Printf("emit cluster:model-aliases-changed: %v", err)
	}
	return nil
}

// nextAliasRevisionLocked returns the revision for an edit to name. Caller
// holds aliasMu.
func (m *Manager) nextAliasRevisionLocked(name string) int64 {
	return max(time.Now().UnixMilli(), m.modelAliases[name].Revision+1)
}

// mergeModelAliases adopts every entry that supersedes ours.
func (m *Manager) mergeModelAliases(remote []aliasEntry) (changed bool, err error) {
	m.aliasMu.Lock()
	defer m.aliasMu.Unlock()
	next := maps.Clone(m.modelAliases)
	for _, entry := range remote {
		if !entry.valid() {
			continue
		}
		if old, known := next[entry.Name]; known && !entry.supersedes(old) {
			continue
		}
		next[entry.Name] = entry
		changed = true
	}
	if !changed {
		return false, nil
	}
	return true, m.commitModelAliasesLocked(next)
}

func (m *Manager) localAliasEnvelope() aliasEnvelope {
	m.aliasMu.Lock()
	defer m.aliasMu.Unlock()
	return aliasEnvelope{Entries: sortedAliasEntries(m.modelAliases)}
}

func (m *Manager) handleGetModelAliases(msg *Message) {
	m.aliasMu.Lock()
	list := m.modelAliasListLocked()
	m.aliasMu.Unlock()
	m.codec.Respond(msg.ID, list)
}

// handleSetModelAlias creates an alias, or replaces the one previousName names.
// Taking a name that is already in use is refused, so that adding an alias
// never overwrites another.
func (m *Manager) handleSetModelAlias(msg *Message) {
	var params struct {
		modelalias.Alias
		PreviousName string `json:"previousName"`
	}
	if err := json.Unmarshal(msg.Params, &params); err != nil {
		m.codec.RespondError(msg.ID, codeInvalidParams, "invalid params: expected {\"name\",\"models\",\"previousName\"}")
		return
	}
	alias := modelalias.Alias{Name: strings.TrimSpace(params.Name)}
	for _, model := range params.Models {
		alias.Models = append(alias.Models, strings.TrimSpace(model))
	}
	if err := alias.Validate(); err != nil {
		m.codec.RespondError(msg.ID, codeInvalidParams, err.Error())
		return
	}
	m.editModelAliases(msg, func(next map[string]aliasEntry) error {
		if taken := conflictingAlias(next, alias.Name, params.PreviousName); taken != "" {
			return fmt.Errorf("an alias named %s already exists", taken)
		}
		if old, known := next[params.PreviousName]; known && !old.Deleted && params.PreviousName != alias.Name {
			next[params.PreviousName] = m.aliasTombstoneLocked(params.PreviousName)
		}
		inUse := 0
		for name, entry := range next {
			if !entry.Deleted && name != alias.Name {
				inUse++
			}
		}
		if inUse >= modelalias.MaxAliases {
			return fmt.Errorf("there can be at most %d aliases", modelalias.MaxAliases)
		}
		next[alias.Name] = aliasEntry{
			Alias: alias, Revision: m.nextAliasRevisionLocked(alias.Name), UpdatedBy: m.identity.NodeUUID,
		}
		return nil
	})
}

// conflictingAlias returns the alias that already uses name, ignoring case, or
// "" when name is free. The alias being edited never conflicts with itself, and
// keeping its name is always allowed: two members that were apart can each have
// added a different capitalization, and both must stay editable.
func conflictingAlias(entries map[string]aliasEntry, name, previousName string) string {
	if current, known := entries[name]; known && !current.Deleted && name == previousName {
		return ""
	}
	for _, entry := range sortedAliasEntries(entries) {
		if !entry.Deleted && entry.Name != previousName && strings.EqualFold(entry.Name, name) {
			return entry.Name
		}
	}
	return ""
}

func (m *Manager) handleRemoveModelAlias(msg *Message) {
	var params struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(msg.Params, &params); err != nil || params.Name == "" {
		m.codec.RespondError(msg.ID, codeInvalidParams, "invalid params: expected {\"name\"}")
		return
	}
	m.editModelAliases(msg, func(next map[string]aliasEntry) error {
		if old, known := next[params.Name]; known && !old.Deleted {
			next[params.Name] = m.aliasTombstoneLocked(params.Name)
		}
		return nil
	})
}

func (m *Manager) aliasTombstoneLocked(name string) aliasEntry {
	return aliasEntry{
		Alias:   modelalias.Alias{Name: name},
		Deleted: true, Revision: m.nextAliasRevisionLocked(name), UpdatedBy: m.identity.NodeUUID,
	}
}

// editModelAliases applies one user edit, answers msg with the resulting list,
// and sends the edit to every member.
func (m *Manager) editModelAliases(msg *Message, edit func(next map[string]aliasEntry) error) {
	m.aliasMu.Lock()
	defer m.aliasMu.Unlock()
	next := maps.Clone(m.modelAliases)
	if err := edit(next); err != nil {
		m.codec.RespondError(msg.ID, codeInvalidParams, err.Error())
		return
	}
	if err := m.commitModelAliasesLocked(next); err != nil {
		log.Printf("save model aliases: %v", err)
		m.codec.RespondError(msg.ID, codeInternalError, "the aliases could not be saved")
		return
	}
	m.codec.Respond(msg.ID, m.modelAliasListLocked())
	go m.reconcileAllMembers()
}

// handleModelAliases merges a member's aliases and answers with ours, so one
// round trip converges both sides.
func (m *Manager) handleModelAliases(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	sender, ok := m.verifyClientPin(r)
	if !ok {
		http.Error(w, "not a trusted peer", http.StatusForbidden)
		return
	}
	var remote aliasEnvelope
	if err := json.NewDecoder(io.LimitReader(r.Body, maxBodyBytes)).Decode(&remote); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	m.adoptPeerAliases(remote, sender)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(m.localAliasEnvelope())
}

func (m *Manager) adoptPeerAliases(remote aliasEnvelope, peerUUID string) {
	changed, err := m.mergeModelAliases(remote.Entries)
	if err != nil {
		log.Printf("model aliases: save changes from peer %s: %v", peerUUID, err)
	} else if changed {
		log.Printf("model aliases: updated from peer %s", peerUUID)
	}
}

// exchangeModelAliases converges aliases with a member that has just accepted a
// roster reconcile at addr. Best-effort: the next heartbeat tries again.
func (m *Manager) exchangeModelAliases(ctx context.Context, client *http.Client, addr, peerUUID string) {
	body, err := json.Marshal(m.localAliasEnvelope())
	if err != nil {
		log.Printf("model aliases: encode: %v", err)
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://"+addr+modelAliasesPath, bytes.NewReader(body))
	if err != nil {
		log.Printf("model aliases: build request for %s: %v", peerUUID, err)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		log.Printf("model aliases: exchange with %s: %v", peerUUID, err)
		return
	}
	defer resp.Body.Close()
	// Read to the end whatever the status, so that the connection is reused.
	reply, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		log.Printf("model aliases: read reply from %s: %v", peerUUID, err)
		return
	}
	if resp.StatusCode != http.StatusOK {
		if resp.StatusCode != http.StatusNotFound {
			log.Printf("model aliases: exchange with %s: status %d", peerUUID, resp.StatusCode)
		}
		return
	}
	var remote aliasEnvelope
	if err := json.Unmarshal(reply, &remote); err != nil {
		log.Printf("model aliases: decode reply from %s: %v", peerUUID, err)
		return
	}
	m.adoptPeerAliases(remote, peerUUID)
}
