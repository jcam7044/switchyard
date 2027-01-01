// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"net"
	"slices"
	"sync"
	"time"

	"nvpair-shared/clustertrust"
	"nvpair-shared/noderec"
)

// Multicast does not cross a VPN such as Tailscale, so a cluster member on
// another network is never announced here. The cluster manager saves where each
// member was last reachable; these reads connect there directly. The member's
// pinned certificate authenticates it exactly as it would after an announcement.

func savedPeerRecordID(uuid string) string { return "saved:" + uuid }

// savedPeerNode builds the connection target for a saved member. The service
// ports sit at fixed offsets, so its cluster port locates its node-info port.
func savedPeerNode(peer clustertrust.SavedPeer) noderec.DirectoryNode {
	clusterOffset, _ := noderec.ServicePort(0, noderec.ServiceCluster)
	base := peer.ClusterPort - clusterOffset
	if noderec.ValidatePortBase(base) != nil {
		base = noderec.DefaultPortBase
	}
	nodeInfoPort, _ := noderec.ServicePort(base, noderec.ServiceNodeInfo)
	return noderec.DirectoryNode{
		DiscoveryRecordID: savedPeerRecordID(peer.NodeUUID),
		HostUUID:          peer.NodeUUID,
		ClusterUUID:       peer.NodeUUID,
		IPs:               peer.Addresses,
		Services: map[noderec.ServiceKey]noderec.ServiceStatus{
			noderec.ServiceNodeInfo: {Port: nodeInfoPort},
		},
	}
}

// dispatchSavedPeers tries the saved addresses of every pinned member that is
// not currently verified. It shares the candidate loop's permits and backoff.
func (d *daemon) dispatchSavedPeers(ctx context.Context, sem chan struct{}, workers *sync.WaitGroup) {
	if !d.mesh.Clustered() {
		return
	}
	self := d.reg.record().HostUUID
	for _, peer := range clustertrust.SavedPeers(d.clusterDir) {
		if peer.NodeUUID == self || len(peer.Addresses) == 0 || !d.mesh.HasPin(peer.NodeUUID) || d.peerVerified(peer.NodeUUID) {
			continue
		}
		select {
		case sem <- struct{}{}:
		default:
			return
		}
		node := savedPeerNode(peer)
		target := telemetryTargetKey(node.IPs, node.Services[noderec.ServiceNodeInfo].Port)
		token, due := d.authRetries.claim(node.DiscoveryRecordID, target, time.Now())
		if !due {
			<-sem
			continue
		}
		workers.Go(func() {
			defer func() { <-sem }()
			ok := d.authenticateSavedPeer(ctx, node)
			d.authRetries.finish(node.DiscoveryRecordID, token, ok, time.Now())
		})
	}
}

func (d *daemon) peerVerified(uuid string) bool {
	node, present := d.dir.get(uuid)
	return present && node.IdentityVerification == noderec.IdentityPinned
}

// authenticateSavedPeer publishes the member if it answers. An announcement
// authenticated meanwhile wins, because it may have found a better address.
func (d *daemon) authenticateSavedPeer(ctx context.Context, node noderec.DirectoryNode) bool {
	sample, ok := d.readPeerInfo(ctx, node)
	// Every attempt considers all saved addresses, whichever one worked before.
	d.enrichHosts.forget(hostKey{recordKey: node.DiscoveryRecordID, service: noderec.ServiceNodeInfo})
	if !ok {
		return false
	}
	d.peerMu.Lock()
	defer d.peerMu.Unlock()
	if !d.currentPin(sample) {
		return false
	}
	if !d.peerVerified(node.HostUUID) {
		d.publishPeerInfo(node.DiscoveryRecordID, sample)
	}
	return true
}

// preferredAddressInterval is how often a peer in use at a fallback address is
// tried again at the address it prefers.
const preferredAddressInterval = time.Minute

// retryPreferredAddresses authenticates again every announced peer that is in use
// at an address other than its own first choice. A working address is otherwise
// kept until it fails, so a machine back on the LAN after a short absence would
// stay on its VPN address.
func (d *daemon) retryPreferredAddresses() {
	d.peerMu.Lock()
	defer d.peerMu.Unlock()
	for id, candidate := range d.candidates {
		if candidate.pending || !d.candidatePeerCurrent(candidate) {
			continue
		}
		if peer, present := d.dir.get(candidate.peerUUID); present && peer.IP != candidate.node.IP {
			d.enrichHosts.forget(hostKey{recordKey: id, service: noderec.ServiceNodeInfo})
			candidate.pending = true
		}
	}
}

// answeringAddressFirst puts the address that just authenticated the peer ahead
// of the peer's own ranking. The peer cannot know which of its addresses works
// from here, and across a VPN its usual first choice never does.
func answeringAddressFirst(answered string, advertised []string) []string {
	if net.ParseIP(answered) == nil || (len(advertised) > 0 && advertised[0] == answered) {
		return advertised
	}
	out := append([]string{answered}, slices.DeleteFunc(slices.Clone(advertised), func(address string) bool {
		return address == answered
	})...)
	return out[:min(len(out), noderec.MaxAdvertisedIPs)]
}
