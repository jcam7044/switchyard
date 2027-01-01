// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/clustertrust"
	"nvpair-shared/noderec"
)

// saveMember writes the roster that nvpair-cluster-manager would leave on disk,
// with a cluster port that places node-info on the fixture's server.
func (f *discoveryPeerFixture) saveMember(t *testing.T, uuid string, addresses ...string) {
	t.Helper()
	clusterOffset, _ := noderec.ServicePort(0, noderec.ServiceCluster)
	data, err := json.Marshal([]map[string]any{{
		"nodeUuid": uuid, "ipAddress": addresses[0], "addresses": addresses,
		"port": portFromURL(t, f.server.URL) + clusterOffset, "state": "member",
	}})
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(f.selfDir, "members.json"), data, 0o600))
}

func (d *daemon) connectSavedPeersOnce() {
	var workers sync.WaitGroup
	d.dispatchSavedPeers(context.Background(), make(chan struct{}, telemetryRefreshConcurrency), &workers)
	workers.Wait()
}

// The peer advertises only its own LAN address, which does not work from here,
// so the address that answered must lead and keep working on later reads.
func TestSavedPeers_ConnectWithoutAnAnnouncement(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	f.info.Peer.Addresses = []string{"192.0.2.50"}
	f.saveMember(t, "peer-uuid", "127.0.0.1")

	f.daemon.connectSavedPeersOnce()

	node, present := f.daemon.dir.get("peer-uuid")
	require.True(t, present)
	assert.Equal(t, noderec.IdentityPinned, node.IdentityVerification)
	assert.Equal(t, []string{"127.0.0.1", "192.0.2.50"}, node.CandidateIPs())
	assert.True(t, f.daemon.refreshNodeTelemetryCandidates(context.Background(), "peer-uuid",
		node.CandidateIPs(), node.Services[noderec.ServiceNodeInfo].Port))
}

func TestSavedPeers_LeaveAVerifiedPeerAlone(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	f.saveMember(t, "peer-uuid", "127.0.0.1")
	f.discover(t)
	connections := f.connections.Load()

	f.daemon.connectSavedPeersOnce()

	assert.Equal(t, connections, f.connections.Load())
}

func TestSavedPeers_RequireACurrentPin(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	f.saveMember(t, "peer-uuid", "127.0.0.1")
	require.NoError(t, os.RemoveAll(filepath.Join(f.selfDir, "trusted")))
	f.daemon.mesh.Refresh()

	f.daemon.connectSavedPeersOnce()

	assert.Empty(t, f.daemon.dir.snapshot(""))
	assert.Zero(t, f.connections.Load())
}

// Another machine can hold a saved address, so the answer must come from the
// pinned member. Here a different member's server answers.
func TestSavedPeers_RejectAnotherMachineAtTheSavedAddress(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	other := newDiscoveryPeerFixture(t, "other-uuid")
	writePinFromCert(t, other.peerDir, "self-uuid", filepath.Join(f.selfDir, "node.crt"))
	f.server = other.server
	f.saveMember(t, "peer-uuid", "127.0.0.1")

	f.daemon.connectSavedPeersOnce()

	assert.Empty(t, f.daemon.dir.snapshot(""))
}

// A peer back on the LAN is still listed at the fallback address it used while away.
func TestRetryPreferredAddresses_ReturnsToTheAnnouncedFirstChoice(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	f.info.Peer.Addresses = []string{"127.0.0.1", "192.0.2.50"}
	f.discover(t)
	inUse, _ := f.daemon.dir.get("peer-uuid")
	inUse.IP, inUse.IPs = "192.0.2.50", []string{"192.0.2.50", "127.0.0.1"}
	f.daemon.dir.upsert(inUse)

	f.daemon.retryPreferredAddresses()
	f.daemon.refreshCandidatesOnce(context.Background())

	node, _ := f.daemon.dir.get("peer-uuid")
	assert.Equal(t, "127.0.0.1", node.IP)
}

func TestRetryPreferredAddresses_LeavesAPeerAtItsFirstChoiceAlone(t *testing.T) {
	f := newDiscoveryPeerFixture(t, "peer-uuid")
	f.discover(t)
	connections := f.connections.Load()

	f.daemon.retryPreferredAddresses()
	f.daemon.refreshCandidatesOnce(context.Background())

	assert.Equal(t, connections, f.connections.Load())
}

func TestSavedPeerNode_UsesTheDefaultPortWithoutASavedOne(t *testing.T) {
	node := savedPeerNode(clustertrust.SavedPeer{NodeUUID: "peer-uuid"})
	assert.Equal(t, noderec.DefaultPortBase, node.Services[noderec.ServiceNodeInfo].Port)
}

func TestAnsweringAddressFirst_MovesTheWorkingAddressToTheFront(t *testing.T) {
	test := func(name, answered string, advertised, want []string) {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, want, answeringAddressFirst(answered, advertised))
		})
	}
	test("already first", "10.0.0.1", []string{"10.0.0.1", "10.0.0.2"}, []string{"10.0.0.1", "10.0.0.2"})
	test("advertised later", "10.0.0.2", []string{"10.0.0.1", "10.0.0.2"}, []string{"10.0.0.2", "10.0.0.1"})
	test("not advertised", "100.64.0.1", []string{"10.0.0.1"}, []string{"100.64.0.1", "10.0.0.1"})
	test("list already full", "100.64.0.1", []string{"10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"},
		[]string{"100.64.0.1", "10.0.0.1", "10.0.0.2", "10.0.0.3"})
	test("hostname answered", "office-pc", []string{"10.0.0.1"}, []string{"10.0.0.1"})
}
