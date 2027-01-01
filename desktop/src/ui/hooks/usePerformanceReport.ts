// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from 'react'
import type { Workload } from '@/shared/types/workloads'
import { useWorkloadsStore } from '@/ui/stores/workloads.store'
import {
    buildPerformanceReport,
    mergeWorkloadHistory,
    type PerformanceRange,
    type PerformanceReport
} from '@/ui/utils/performance-report'

const CLOCK_INTERVAL_MS = 30_000

/**
 * Statistics for these nodes over a time range. Saved jobs are read once, and
 * the live job list keeps the result current. Null until the saved jobs arrive.
 */
export function usePerformanceReport(
    nodeIds: readonly string[],
    range: PerformanceRange
): PerformanceReport | null {
    const [history, setHistory] = useState<Workload[] | null>(null)
    const [now, setNow] = useState(() => Date.now())
    const live = useWorkloadsStore(state => state.workloads)

    useEffect(() => {
        let mounted = true
        window.pairApi.workloads
            .getHistory()
            .catch((error: Error) => {
                // The live jobs still give a useful, if shorter, history.
                console.error('Failed to fetch saved jobs:', error.message)
                return []
            })
            .then(saved => {
                if (mounted) setHistory(saved)
            })
        const clock = setInterval(() => setNow(Date.now()), CLOCK_INTERVAL_MS)
        return () => {
            mounted = false
            clearInterval(clock)
        }
    }, [])

    return useMemo(() => {
        if (!history) return null
        const workloads = mergeWorkloadHistory(history, live.values())
        return buildPerformanceReport(workloads, new Set(nodeIds), range, now)
    }, [history, live, nodeIds, range, now])
}
