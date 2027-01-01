// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { CHART_MARGIN } from '@/ui/constants/chart'

const HOUR_MS = 60 * 60_000

/** Whether buckets are long enough that a time alone would be ambiguous. */
export function spansDays(bucketMs: number): boolean {
    return bucketMs > HOUR_MS
}

/** When a bucket begins: a time of day, or the day too on the seven-day view. */
export function bucketLabel(start: number, bucketMs: number): string {
    const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
    return new Date(start).toLocaleString(
        undefined,
        spansDays(bucketMs) ? { weekday: 'short', ...time } : time
    )
}

/** Which bucket is under a horizontal position in the chart. */
export function bucketIndexAt(x: number, width: number, bucketCount: number): number | null {
    const plotWidth = width - CHART_MARGIN.left - CHART_MARGIN.right
    const index = Math.floor(((x - CHART_MARGIN.left) / plotWidth) * bucketCount)
    return index >= 0 && index < bucketCount ? index : null
}

const LABEL_WIDTH = 64

/** How many buckets apart axis labels go, so they fit and no date appears twice. */
export function axisLabelInterval(bucketWidth: number, bucketMs: number): number {
    const needed = Math.max(1, Math.ceil(LABEL_WIDTH / bucketWidth))
    if (!spansDays(bucketMs)) return needed
    const bucketsPerDay = (24 * HOUR_MS) / bucketMs
    return Math.ceil(needed / bucketsPerDay) * bucketsPerDay
}
