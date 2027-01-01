// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

/**
 * The fixed test every benchmark runs. Results are compared only with others of
 * the same version, so raise it when anything here or in a prompt changes.
 */
export const BENCHMARK_VERSION = 1

/** Responses timed one at a time; the median counts. */
export const BENCHMARK_REPEATS = 3
export const BENCHMARK_OUTPUT_TOKENS = 256
/** Requests sent together, after the single ones. */
export const BENCHMARK_LOADS = [2, 4, 8] as const

/** How the model did with this many requests at once. */
export interface BenchmarkLoad {
    requests: number
    failures: number
    /** Tokens per second of all responses together; null when none could be timed. */
    combined: number | null
    /** The median speed of a single response. */
    perResponse: number | null
}

/** One model's finished benchmark. */
export interface BenchmarkResult {
    id: string
    version: number
    completedAt: number
    model: string
    /** The nodes that answered, as short labels such as `1 node` and `RTX 5090`. */
    hardware: string[]
    firstTokenMs: number
    /** Prompt tokens per second, from a long prompt; null when it could not be measured. */
    promptSpeed: number | null
    /** From 1 request up. */
    loads: BenchmarkLoad[]
    /** The server reported no token counts, so output events were counted. */
    estimated: boolean
}

export interface BenchmarkState {
    status: 'idle' | 'running'
    /** What is being tested now; null while idle. */
    current: { model: string; step: string } | null
    completedSteps: number
    totalSteps: number
    /** Models the latest run could not measure. */
    problems: { model: string; message: string }[]
    /** Saved results, newest first. */
    results: BenchmarkResult[]
}

export const IDLE_BENCHMARK_STATE: BenchmarkState = {
    status: 'idle',
    current: null,
    completedSteps: 0,
    totalSteps: 0,
    problems: [],
    results: []
}
