// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { create } from 'zustand'
import { IDLE_BENCHMARK_STATE, type BenchmarkState } from '@/shared/types/benchmark'
import { isElectron } from '@/ui/api/bootstrap'

/**
 * Mirror of the main process's benchmark, which keeps running while other tabs
 * are open. It belongs to this machine, so it is not part of the cluster's
 * connect and disconnect cycle.
 */
interface BenchmarkStore {
    state: BenchmarkState
    initialize: () => void
}

let unsubscribe: (() => void) | null = null

export const useBenchmarkStore = create<BenchmarkStore>(set => ({
    state: IDLE_BENCHMARK_STATE,

    initialize: () => {
        if (!isElectron) return
        unsubscribe?.()
        // Subscribe first, so a change made during the fetch is not overwritten.
        let changed = false
        unsubscribe = window.windowApi.benchmark.onStateChanged(state => {
            changed = true
            set({ state })
        })
        window.windowApi.benchmark
            .getState()
            .then(state => {
                if (!changed) set({ state })
            })
            .catch((error: Error) =>
                console.error('Failed to fetch benchmark results:', error.message)
            )
    }
}))
