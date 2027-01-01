// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { APP_DISPLAY_NAME } from '@/shared/constants/app'
import type { TailscaleDevice } from '@/shared/types/cluster'

/** The line under a Tailscale device's name: its address, or why it cannot be invited. */
export function tailscaleDeviceDetail(device: TailscaleDevice): string {
    if (!device.online) return 'Offline'
    if (!device.reachable) return `${APP_DISPLAY_NAME} not found at ${device.ipAddress}`
    return device.ipAddress
}
