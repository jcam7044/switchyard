// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import { parseTailscaleDevices } from '@/electron/service-bridge/cluster-json'
import { tailscaleDeviceDetail } from '@/ui/utils/tailscale-device-detail'

const officePc = { name: 'office-pc', ipAddress: '100.64.0.1', online: true, reachable: true }

describe('Tailscale devices', () => {
    it('reads the devices and skips one without an address', () => {
        expect(
            parseTailscaleDevices({ connected: true, devices: [officePc, { name: 'broken' }] })
        ).toEqual([officePc])
    })

    it('has no devices when Tailscale is not connected', () => {
        expect(parseTailscaleDevices({ connected: false, devices: [] })).toEqual([])
    })

    it('says why a device cannot be invited', () => {
        expect(tailscaleDeviceDetail(officePc)).toBe('100.64.0.1')
        expect(tailscaleDeviceDetail({ ...officePc, reachable: false })).toBe(
            'Switchyard not found at 100.64.0.1'
        )
        expect(tailscaleDeviceDetail({ ...officePc, online: false, reachable: false })).toBe(
            'Offline'
        )
    })
})
