// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"encoding/json"
	"net"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListTailscaleDevices_OffersOnlyComputersOutsideTheCluster(t *testing.T) {
	var status tailscaleStatus
	require.NoError(t, json.Unmarshal([]byte(`{"BackendState":"Running","Peer":{
		"a":{"HostName":"Office PC","DNSName":"office-pc.tail1234.ts.net.","OS":"windows","Online":true,"TailscaleIPs":["fd7a::1","100.64.0.1"]},
		"b":{"HostName":"member","DNSName":"member.tail1234.ts.net.","OS":"linux","Online":true,"TailscaleIPs":["100.64.0.2"]},
		"c":{"HostName":"phone","DNSName":"phone.tail1234.ts.net.","OS":"iOS","Online":true,"TailscaleIPs":["100.64.0.3"]},
		"d":{"HostName":"exit","DNSName":"us-nyc.mullvad.ts.net.","OS":"linux","Online":true,"TailscaleIPs":["100.64.0.4"]}
	}}`), &status))

	got := listTailscaleDevices(status, map[string]bool{"100.64.0.2": true})

	assert.True(t, got.Connected)
	assert.Equal(t, []TailscaleDevice{{Name: "office-pc", IPAddress: "100.64.0.1", Online: true}}, got.Devices)
}

func TestListTailscaleDevices_ReportsStoppedTailscaleAsDisconnected(t *testing.T) {
	got := listTailscaleDevices(tailscaleStatus{BackendState: "Stopped"}, nil)
	assert.False(t, got.Connected)
	assert.Empty(t, got.Devices)
}

func TestProbeDevices_MarksOnlyDevicesAcceptingPairingConnections(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { listener.Close() })
	devices := []TailscaleDevice{
		{Name: "running", IPAddress: "127.0.0.1", Online: true},
		{Name: "not running", IPAddress: "127.0.0.2", Online: true},
		{Name: "offline", IPAddress: "127.0.0.1", Online: false},
	}

	probeDevices(devices, listener.Addr().(*net.TCPAddr).Port)

	assert.True(t, devices[0].Reachable)
	assert.False(t, devices[1].Reachable)
	assert.False(t, devices[2].Reachable)
}
