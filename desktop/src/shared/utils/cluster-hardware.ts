// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { NodeItem } from '@/shared/types/nodes'
import { isGpuInferenceReady } from '@/shared/utils/gpu-inference'

/** A GPU name without the vendor words every card shares. */
function shortGpuName(name: string): string {
    return name.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '')
}

/** The cluster's hardware in short parts, such as `2 nodes`, `2× RTX 5090`, `64 GB VRAM`. */
export function clusterHardwareLabels(nodes: readonly NodeItem[]): string[] {
    const gpuCounts = new Map<string, number>()
    let vramBytes = 0
    for (const { topology } of nodes) {
        for (const gpu of topology.gpus) {
            if (!isGpuInferenceReady(gpu, topology.inferenceHardwareIds)) continue
            const name = shortGpuName(gpu.name)
            gpuCounts.set(name, (gpuCounts.get(name) ?? 0) + 1)
            vramBytes += gpu.vramTotal
        }
    }
    const labels = [`${nodes.length} node${nodes.length === 1 ? '' : 's'}`]
    for (const [name, count] of gpuCounts) labels.push(count > 1 ? `${count}× ${name}` : name)
    const vramGb = Math.round(vramBytes / 1024 ** 3)
    if (vramGb > 0) labels.push(`${vramGb} GB VRAM`)
    return labels
}
