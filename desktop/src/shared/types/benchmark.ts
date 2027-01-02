// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

/**
 * Results are compared only with others of the same version, so raise it when a
 * prompt or the way a speed is measured changes.
 */
export const BENCHMARK_VERSION = 1

/** Responses timed one at a time; the median counts. */
export const BENCHMARK_REPEATS = 3

/**
 * How many requests can be sent together, and how long their answers can be. A
 * server that answers one at a time keeps the last request waiting for all the
 * others, and the proxy gives up on an answer that has not begun in 3 minutes.
 */
export const BENCHMARK_LOADS = [2, 4, 8, 16, 32] as const
export const BENCHMARK_ANSWER_TOKENS = [128, 256, 512] as const

export interface BenchmarkSettings {
    /** Numbers of requests to send together, from `BENCHMARK_LOADS` in order. */
    loads: number[]
    answerTokens: number
}

export const STANDARD_BENCHMARK: BenchmarkSettings = { loads: [2, 4, 8], answerTokens: 256 }

/** How the model did with this many requests at once. */
export interface BenchmarkLoad {
    requests: number
    failures: number
    /** Tokens per second of all responses together; null when none could be timed. */
    combined: number | null
    /** The median speed of a single response. */
    perResponse: number | null
}

/**
 * Time to first token of a long conversation's first message and of its next one.
 * A server that reuses its prompt cache starts the second much sooner.
 */
export interface BenchmarkFollowUp {
    firstMs: number
    nextMs: number
}

/** One model's finished benchmark. */
export interface BenchmarkResult {
    id: string
    version: number
    completedAt: number
    model: string
    /** The longest answer allowed, in tokens. */
    answerTokens: number
    /** The nodes that answered, as short labels such as `1 node` and `RTX 5090`. */
    hardware: string[]
    firstTokenMs: number
    /** Prompt tokens per second, from a long prompt; null when it could not be measured. */
    promptSpeed: number | null
    /** Null when it could not be measured, and in runs from before it was tested. */
    followUp: BenchmarkFollowUp | null
    /** From 1 request up. Ends early at the first load with a failure. */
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
