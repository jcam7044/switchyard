// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"cmp"
	"context"
	"encoding/json"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Tailscale devices are offered when adding a node because multicast discovery
// cannot find them. Listing one grants nothing: it is invited by address and
// paired with a PIN like any other node.

const (
	tailscaleStatusTimeout = 3 * time.Second
	tailscaleProbeTimeout  = time.Second
	tailscaleProbeLimit    = 16
)

// TailscaleDevice is a device on this node's tailnet that is not a cluster member.
type TailscaleDevice struct {
	Name      string `json:"name"`
	IPAddress string `json:"ipAddress"`
	Online    bool   `json:"online"`
	// Reachable reports whether the device accepts connections on the pairing port.
	Reachable bool `json:"reachable"`
}

// tailscaleDevices is the result of cluster:get-tailscale-devices. Connected is
// false when Tailscale is missing, stopped, or signed out.
type tailscaleDevices struct {
	Connected bool              `json:"connected"`
	Devices   []TailscaleDevice `json:"devices"`
}

type tailscaleStatus struct {
	BackendState string
	Peer         map[string]struct {
		HostName     string
		DNSName      string
		OS           string
		Online       bool
		TailscaleIPs []string
	}
}

func (m *Manager) handleGetTailscaleDevices(msg *Message) {
	status, err := readTailscaleStatus()
	if err != nil {
		log.Printf("tailscale status: %v", err)
	}
	devices := listTailscaleDevices(status, m.memberAddresses())
	probeDevices(devices.Devices, m.port)
	slices.SortFunc(devices.Devices, func(a, b TailscaleDevice) int {
		return cmp.Or(
			compareTrueFirst(a.Reachable, b.Reachable),
			compareTrueFirst(a.Online, b.Online),
			cmp.Compare(a.Name, b.Name),
			cmp.Compare(a.IPAddress, b.IPAddress),
		)
	})
	m.codec.Respond(msg.ID, devices)
}

func compareTrueFirst(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return -1
	default:
		return 1
	}
}

// memberAddresses returns every address known for a confirmed member.
func (m *Manager) memberAddresses() map[string]bool {
	known := make(map[string]bool)
	for _, n := range m.snapshotNodes() {
		if n.State != stateMember {
			continue
		}
		known[n.IPAddress] = true
		for _, address := range n.Addresses {
			known[address] = true
		}
	}
	return known
}

// listTailscaleDevices picks the devices that could run Switchyard and are not
// already members. Phones, TVs and Mullvad exit nodes cannot.
func listTailscaleDevices(status tailscaleStatus, members map[string]bool) tailscaleDevices {
	out := tailscaleDevices{Connected: status.BackendState == "Running", Devices: []TailscaleDevice{}}
	if !out.Connected {
		return out
	}
	for _, peer := range status.Peer {
		switch strings.ToLower(peer.OS) {
		case "linux", "windows", "macos":
		default:
			continue
		}
		if strings.HasSuffix(strings.TrimSuffix(peer.DNSName, "."), ".mullvad.ts.net") {
			continue
		}
		index := slices.IndexFunc(peer.TailscaleIPs, func(address string) bool {
			return net.ParseIP(address).To4() != nil
		})
		if index < 0 || slices.ContainsFunc(peer.TailscaleIPs, func(address string) bool { return members[address] }) {
			continue
		}
		// The DNS label is unique on the tailnet; two machines can share a hostname.
		name, _, _ := strings.Cut(peer.DNSName, ".")
		out.Devices = append(out.Devices, TailscaleDevice{
			Name:      cmp.Or(name, peer.HostName),
			IPAddress: peer.TailscaleIPs[index],
			Online:    peer.Online,
		})
	}
	return out
}

// probeDevices records which online devices accept a connection on the pairing port.
func probeDevices(devices []TailscaleDevice, port int) {
	slots := make(chan struct{}, tailscaleProbeLimit)
	var probes sync.WaitGroup
	for i := range devices {
		device := &devices[i]
		if !device.Online {
			continue
		}
		probes.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			conn, err := net.DialTimeout("tcp", net.JoinHostPort(device.IPAddress, strconv.Itoa(port)), tailscaleProbeTimeout)
			if err != nil {
				return
			}
			_ = conn.Close()
			device.Reachable = true
		})
	}
	probes.Wait()
}

// readTailscaleStatus asks the installed Tailscale client for its device list.
// A machine without Tailscale has an empty status, which is not an error.
func readTailscaleStatus() (tailscaleStatus, error) {
	var status tailscaleStatus
	path := tailscalePath()
	if path == "" {
		return status, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), tailscaleStatusTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "status", "--json")
	// The macOS app is both the GUI and the command line tool; this selects the latter.
	cmd.Env = append(os.Environ(), "TAILSCALE_BE_CLI=1")
	hideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		return status, err
	}
	err = json.Unmarshal(out, &status)
	return status, err
}

// tailscalePath finds the Tailscale client. A desktop application's PATH often
// omits it, so the usual install locations are checked too.
func tailscalePath() string {
	if path, err := exec.LookPath("tailscale"); err == nil {
		return path
	}
	var usual []string
	switch runtime.GOOS {
	case "windows":
		usual = []string{filepath.Join(os.Getenv("ProgramFiles"), "Tailscale", "tailscale.exe")}
	case "darwin":
		usual = []string{
			"/Applications/Tailscale.app/Contents/MacOS/Tailscale",
			"/opt/homebrew/bin/tailscale",
			"/usr/local/bin/tailscale",
		}
	}
	for _, path := range usual {
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path
		}
	}
	return ""
}
