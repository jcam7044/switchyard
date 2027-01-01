// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { ModelDetails } from '@/shared/types/engines'

/**
 * A token count as people write it: `256K`, `1M`. Round decimal sizes, such
 * as 128,000, count in 1000s, and others, such as 131,072, in 1024s.
 */
function formatTokens(tokens: number): string {
    const unit = tokens % 1000 === 0 ? 1000 : 1024
    if (tokens < unit) return tokens.toString()
    const thousands = Math.round(tokens / unit)
    if (thousands < unit) return `${thousands}K`
    return `${Number((thousands / unit).toFixed(1))}M`
}

/** Details as short labels; whatever the server did not report is left out. */
export function modelDetailLabels(details: ModelDetails | undefined): string[] {
    if (!details) return []
    const labels: string[] = []
    if (details.contextLength !== undefined) {
        labels.push(`${formatTokens(details.contextLength)} context`)
    }
    if (details.imageInput !== undefined) labels.push(details.imageInput ? 'Images' : 'Text only')
    if (details.loaded !== undefined) labels.push(details.loaded ? 'Loaded' : 'Not loaded')
    return labels
}

/**
 * Details that hold whichever node answers: the smallest context, and images
 * only when every node takes them. One node having it loaded is enough.
 */
export function combineModelDetails(a: ModelDetails, b: ModelDetails): ModelDetails {
    const lengths = [a.contextLength, b.contextLength].filter(length => length !== undefined)
    const images = [a.imageInput, b.imageInput].filter(value => value !== undefined)
    const loaded = [a.loaded, b.loaded].filter(value => value !== undefined)
    return {
        contextLength: lengths.length > 0 ? Math.min(...lengths) : undefined,
        imageInput: images.length > 0 ? images.every(Boolean) : undefined,
        loaded: loaded.length > 0 ? loaded.some(Boolean) : undefined
    }
}
