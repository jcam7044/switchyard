// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from 'react'
import type { TailscaleDevice } from '@/shared/types/cluster'

/**
 * This machine's Tailscale devices that are not cluster members, read again each
 * time `active` becomes true. Empty without Tailscale, which is optional, so a
 * failed read shows nothing rather than an error.
 */
export function useTailscaleDevices(active: boolean): TailscaleDevice[] {
    const [devices, setDevices] = useState<TailscaleDevice[]>([])

    useEffect(() => {
        if (!active) return
        let current = true
        window.pairApi.cluster
            .getTailscaleDevices()
            .then(found => {
                if (current) setDevices(found)
            })
            .catch(() => {
                if (current) setDevices([])
            })
        return () => {
            current = false
        }
    }, [active])

    return devices
}
