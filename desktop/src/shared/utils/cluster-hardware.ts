// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { GpuInfo } from '@/shared/types/hardware'
import type { NodeItem } from '@/shared/types/nodes'
import { isGpuInferenceReady } from '@/shared/utils/gpu-inference'

// Without a working GPU driver a node reports names from the PCI database, such as
// `GB206 [GeForce RTX 5060 Ti]`, which give the product name in brackets.
const PCI_PRODUCT_NAME = /\[([^\]]+)\]$/

/** A GPU name without the vendor words every card shares. */
function shortGpuName(name: string): string {
    const product = PCI_PRODUCT_NAME.exec(name)?.[1] ?? name
    return product.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '')
}

/** A GPU with no reported memory and only a chip name, such as `Raphael`, is usually built into the CPU. */
function isNamedGpu(gpu: GpuInfo): boolean {
    return gpu.vramTotal > 0 || PCI_PRODUCT_NAME.test(gpu.name)
}

/** The cluster's hardware in short parts, such as `2 nodes`, `2× RTX 5090`, `64 GB VRAM`. */
export function clusterHardwareLabels(nodes: readonly NodeItem[]): string[] {
    const gpuCounts = new Map<string, number>()
    let vramBytes = 0
    let vramKnown = true
    for (const { topology } of nodes) {
        const ready = topology.gpus.filter(gpu =>
            isGpuInferenceReady(gpu, topology.inferenceHardwareIds)
        )
        const named = ready.filter(isNamedGpu)
        for (const gpu of named.length > 0 ? named : ready) {
            const name = shortGpuName(gpu.name)
            gpuCounts.set(name, (gpuCounts.get(name) ?? 0) + 1)
            vramBytes += gpu.vramTotal
            vramKnown &&= gpu.vramTotal > 0
        }
    }
    const labels = [`${nodes.length} node${nodes.length === 1 ? '' : 's'}`]
    for (const [name, count] of gpuCounts) labels.push(count > 1 ? `${count}× ${name}` : name)
    const vramGb = Math.round(vramBytes / 1024 ** 3)
    // A partial total would understate the cluster.
    if (vramKnown && vramGb > 0) labels.push(`${vramGb} GB VRAM`)
    return labels
}
