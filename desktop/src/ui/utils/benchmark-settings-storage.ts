// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import {
    BENCHMARK_ANSWER_TOKENS,
    BENCHMARK_LOADS,
    STANDARD_BENCHMARK,
    type BenchmarkSettings
} from '@/shared/types/benchmark'
import { readOwnProperty } from '@/ui/utils/local-storage'

export const BENCHMARK_SETTINGS_STORAGE_KEY = 'nvpair.benchmark.settings'

/** Keeps the saved choices that are still offered. */
export function parseBenchmarkSettings(raw: unknown): BenchmarkSettings {
    if (raw === null || typeof raw !== 'object') return STANDARD_BENCHMARK
    const loads = readOwnProperty(raw, 'loads')
    const answerTokens = readOwnProperty(raw, 'answerTokens')
    return {
        loads: Array.isArray(loads)
            ? BENCHMARK_LOADS.filter(load => loads.includes(load))
            : STANDARD_BENCHMARK.loads,
        answerTokens:
            BENCHMARK_ANSWER_TOKENS.find(tokens => tokens === answerTokens) ??
            STANDARD_BENCHMARK.answerTokens
    }
}

export function isStandardBenchmark({ loads, answerTokens }: BenchmarkSettings): boolean {
    return (
        answerTokens === STANDARD_BENCHMARK.answerTokens &&
        loads.join() === STANDARD_BENCHMARK.loads.join()
    )
}
