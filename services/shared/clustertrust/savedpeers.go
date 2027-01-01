// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package clustertrust

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// membersFileName is nvpair-cluster-manager's durable member roster inside the
// cluster dir. Kept in sync with nvpair-cluster-manager/membership_store.go.
const membersFileName = "members.json"

// SavedPeer is where a cluster member was last known to be reachable. It only
// says where to connect: the member's pin still decides whether to trust the
// answer.
type SavedPeer struct {
	NodeUUID string
	// Addresses lists the member's own ranked addresses, then the one the
	// cluster manager last used.
	Addresses []string
	// ClusterPort is the member's nvpair-cluster-manager port.
	ClusterPort int
}

// SavedPeers reads the confirmed members saved in clusterDir, including this
// node. A missing or unreadable roster yields none.
func SavedPeers(clusterDir string) []SavedPeer {
	if clusterDir == "" {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(clusterDir, membersFileName))
	if err != nil {
		return nil
	}
	var members []struct {
		NodeUUID  string   `json:"nodeUuid"`
		IPAddress string   `json:"ipAddress"`
		Addresses []string `json:"addresses"`
		Port      int      `json:"port"`
		State     string   `json:"state"`
	}
	if err := json.Unmarshal(data, &members); err != nil {
		return nil
	}
	var peers []SavedPeer
	for _, member := range members {
		if member.State != "member" || member.NodeUUID == "" {
			continue
		}
		peer := SavedPeer{NodeUUID: member.NodeUUID, ClusterPort: member.Port}
		seen := make(map[string]bool)
		for _, address := range append(member.Addresses, member.IPAddress) {
			if address != "" && !seen[address] {
				seen[address] = true
				peer.Addresses = append(peer.Addresses, address)
			}
		}
		peers = append(peers, peer)
	}
	return peers
}
