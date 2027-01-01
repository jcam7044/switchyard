// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"nvpair-shared/clustertrust"
	"nvpair-shared/noderec"
)

func addTestMember(m *Manager, uuid, address string) {
	m.upsertMember(&ClusterNode{ID: uuid, NodeUUID: uuid, IPAddress: address, Port: 14321, State: stateMember})
}

func clusterDiscovery(uuid, verification string, addresses ...string) []noderec.DirectoryNode {
	return []noderec.DirectoryNode{{
		DiscoveryRecordID: "record", HostUUID: uuid, Name: uuid, IPs: addresses,
		IdentityVerification: noderec.IdentityVerification(verification),
		Services:             map[noderec.ServiceKey]noderec.ServiceStatus{noderec.ServiceCluster: {Port: 14321}},
	}}
}

// The scanner reads the addresses back from disk, so this also checks that both
// services agree on the file.
func TestMemberAddresses_AreSavedFromVerifiedDiscovery(t *testing.T) {
	m := newTestManagerPort(t, 15140)
	m.browser = newBrowser()
	addTestMember(m, "peer", "192.168.1.20")
	m.browser.setRelay(clusterDiscovery("peer", string(noderec.IdentityPinned), "192.168.1.20", "100.64.0.20"))

	m.refreshMemberAddrsFromMDNS()

	assert.Equal(t, []clustertrust.SavedPeer{{
		NodeUUID: "peer", Addresses: []string{"192.168.1.20", "100.64.0.20"}, ClusterPort: 14321,
	}}, clustertrust.SavedPeers(m.clusterDir))
}

func TestMemberAddresses_IgnoreUnverifiedDiscovery(t *testing.T) {
	m := newTestManagerPort(t, 15141)
	m.browser = newBrowser()
	addTestMember(m, "peer", "192.168.1.20")
	m.browser.setRelay(clusterDiscovery("peer", string(noderec.IdentityUnverified), "192.168.1.20", "203.0.113.9"))

	m.refreshMemberAddrsFromMDNS()

	member, _ := m.memberByNodeID("peer")
	assert.Empty(t, member.Addresses)
}

func TestMemberAddresses_KeepThePreviousAddressAfterAMove(t *testing.T) {
	m := newTestManagerPort(t, 15142)
	addTestMember(m, "peer", "100.64.0.20")

	require.True(t, m.setMemberAddr("peer", "192.168.1.20", 0))

	member, _ := m.memberByNodeID("peer")
	assert.Equal(t, "192.168.1.20", member.IPAddress)
	assert.Equal(t, []string{"100.64.0.20"}, member.Addresses)
	assert.Equal(t, []string{"192.168.1.20:14321", "100.64.0.20:14321"}, m.resolvePeerAddrs(*member))
}

func TestMergeAddresses_StopsAtTheLimitAndDropsInvalidValues(t *testing.T) {
	got := mergeAddresses(
		[]string{"10.0.0.1", "10.0.0.1", "not an address", ""},
		[]string{"10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6", "10.0.0.7"},
	)
	assert.Equal(t, []string{"10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6"}, got)
}

func TestRosterEntry_OmitsAddressesWhenNoneAreSaved(t *testing.T) {
	data, err := json.Marshal(RosterEntry{NodeUUID: "peer"})
	require.NoError(t, err)
	assert.NotContains(t, string(data), "addrs")
}
