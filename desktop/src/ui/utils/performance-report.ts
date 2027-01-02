// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { PromptTokens, Workload, WorkloadPerformance } from '@/shared/types/workloads'
import { median } from '@/shared/utils/median'
import { tokensPerSecond } from '@/ui/utils/model-health'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

export const PERFORMANCE_RANGES = {
    hour: { label: 'Last hour', bucketMs: 5 * MINUTE_MS, buckets: 12 },
    day: { label: 'Last 24 hours', bucketMs: HOUR_MS, buckets: 24 },
    week: { label: 'Last 7 days', bucketMs: 6 * HOUR_MS, buckets: 28 }
} as const

export type PerformanceRange = keyof typeof PERFORMANCE_RANGES

// A best-speed record needs a longer answer than a job card does: a few tokens
// that arrive in one burst would otherwise set a record no one could reproduce.
const MIN_TOKENS = 32
const MIN_GENERATION_MS = 500

/** One response that is long enough to compare by speed. */
interface SpeedSample {
    model: string
    nodeId: string
    tokensPerSecond: number
    /** The token count was estimated, because the server did not report one. */
    estimated: boolean
}

interface SpeedSummary {
    best: number | null
    bestEstimated: boolean
    typical: number | null
    firstTokenMs: number | null
    tokens: number
    /** From the responses whose server reported its prompt cache. */
    prompt: PromptTokens
    requests: number
}

export interface ModelPerformance extends SpeedSummary {
    model: string
    nodeId: string
}

export interface PerformanceBucket {
    start: number
    /** Median speed of each node that had a measured response. */
    speedByNode: Map<string, number>
    tokensByNode: Map<string, number>
}

export interface PerformanceReport {
    bucketMs: number
    buckets: PerformanceBucket[]
    fastest: SpeedSample | null
    /** The most tokens per second the nodes produced together at one moment. */
    combined: { tokensPerSecond: number; responses: number; estimated: boolean } | null
    firstTokenMs: number | null
    tokens: number
    prompt: PromptTokens
    requests: number
    failures: number
    /** Each model on each node, fastest first. */
    models: ModelPerformance[]
    nodes: Map<string, SpeedSummary>
}

interface Accumulator {
    samples: SpeedSample[]
    firstTokenMs: number[]
    tokens: number
    prompt: PromptTokens
    requests: number
}

function emptyAccumulator(): Accumulator {
    return {
        samples: [],
        firstTokenMs: [],
        tokens: 0,
        prompt: { total: 0, cached: 0 },
        requests: 0
    }
}

function entry<K, V>(map: Map<K, V>, key: K, create: () => V): V {
    const existing = map.get(key)
    if (existing !== undefined) return existing
    const created = create()
    map.set(key, created)
    return created
}

function fastestOf(samples: SpeedSample[]): SpeedSample | null {
    return samples.reduce<SpeedSample | null>(
        (best, sample) => (best && best.tokensPerSecond >= sample.tokensPerSecond ? best : sample),
        null
    )
}

function summarize(group: Accumulator): SpeedSummary {
    const fastest = fastestOf(group.samples)
    return {
        best: fastest?.tokensPerSecond ?? null,
        bestEstimated: fastest?.estimated ?? false,
        typical: median(group.samples.map(sample => sample.tokensPerSecond)),
        firstTokenMs: median(group.firstTokenMs),
        tokens: group.tokens,
        prompt: group.prompt,
        requests: group.requests
    }
}

function isComparable(performance: WorkloadPerformance): boolean {
    return performance.outputTokens >= MIN_TOKENS && performance.generationMs >= MIN_GENERATION_MS
}

/**
 * Whether the server was at fault, rather than the request being invalid. Only
 * OpenAI-compatible jobs record which node failed, so the others count as they are.
 */
function isServerFailure(workload: Workload): boolean {
    if (workload.state !== 'failed') return false
    return workload.engine !== 'openai' || (workload.failedOn?.length ?? 0) > 0
}

interface Generation {
    start: number
    end: number
    rate: number
    estimated: boolean
}

/** Adds up the speeds of responses that were being generated at the same time. */
function peakCombinedSpeed(generations: Generation[]): PerformanceReport['combined'] {
    const edges = generations.flatMap(generation => [
        { at: generation.start, generation, begins: true },
        { at: generation.end, generation, begins: false }
    ])
    // At the same moment, responses that end come first: they did not overlap.
    edges.sort((a, b) => a.at - b.at || Number(a.begins) - Number(b.begins))
    const active = new Set<Generation>()
    let peak: PerformanceReport['combined'] = null
    for (const { generation, begins } of edges) {
        if (!begins) {
            active.delete(generation)
            continue
        }
        active.add(generation)
        let total = 0
        for (const { rate } of active) total += rate
        if (!peak || total > peak.tokensPerSecond) {
            peak = {
                tokensPerSecond: total,
                responses: active.size,
                estimated: [...active].some(({ estimated }) => estimated)
            }
        }
    }
    return peak
}

/**
 * What the given nodes did over a time range. Cancelled and invalid requests are
 * left out, as they say nothing about the cluster.
 */
export function buildPerformanceReport(
    workloads: Iterable<Workload>,
    nodeIds: ReadonlySet<string>,
    range: PerformanceRange,
    now: number
): PerformanceReport {
    const { bucketMs, buckets: bucketCount } = PERFORMANCE_RANGES[range]
    const end = (Math.floor(now / bucketMs) + 1) * bucketMs
    const start = end - bucketCount * bucketMs

    const total = emptyAccumulator()
    const byNode = new Map<string, Accumulator>()
    const byModel = new Map<string, { model: string; nodeId: string; group: Accumulator }>()
    const byBucket = Array.from({ length: bucketCount }, () => new Map<string, Accumulator>())
    const generations: Generation[] = []
    let failures = 0

    for (const workload of workloads) {
        const { completedAt, model, performance } = workload
        if (completedAt === null || completedAt < start || completedAt >= end) continue
        const failed = isServerFailure(workload)
        if (!failed && workload.state !== 'completed') continue
        const nodeId = workload.scheduledOn
        if (nodeId && !nodeIds.has(nodeId)) continue
        if (failed) failures++
        total.requests++
        if (!nodeId) continue

        const modelEntry = entry(byModel, `${nodeId}\u0000${model}`, () => ({
            model,
            nodeId,
            group: emptyAccumulator()
        }))
        const nodeGroup = entry(byNode, nodeId, emptyAccumulator)
        nodeGroup.requests++
        modelEntry.group.requests++
        if (!performance) continue

        const bucket = byBucket[Math.floor((completedAt - start) / bucketMs)]
        const groups = [total, nodeGroup, modelEntry.group, entry(bucket, nodeId, emptyAccumulator)]
        const rate = tokensPerSecond(performance)
        for (const group of groups) {
            group.tokens += performance.outputTokens
            group.firstTokenMs.push(performance.firstTokenMs)
            group.prompt.total += performance.prompt?.total ?? 0
            group.prompt.cached += performance.prompt?.cached ?? 0
            if (isComparable(performance)) {
                group.samples.push({
                    model,
                    nodeId,
                    tokensPerSecond: rate,
                    estimated: performance.outputTokensEstimated
                })
            }
        }
        if (isComparable(performance)) {
            generations.push({
                start: completedAt - performance.generationMs,
                end: completedAt,
                rate,
                estimated: performance.outputTokensEstimated
            })
        }
    }

    const buckets = byBucket.map((groups, index): PerformanceBucket => {
        const speedByNode = new Map<string, number>()
        const tokensByNode = new Map<string, number>()
        for (const [nodeId, group] of groups) {
            const speed = median(group.samples.map(sample => sample.tokensPerSecond))
            if (speed !== null) speedByNode.set(nodeId, speed)
            tokensByNode.set(nodeId, group.tokens)
        }
        return { start: start + index * bucketMs, speedByNode, tokensByNode }
    })

    return {
        bucketMs,
        buckets,
        fastest: fastestOf(total.samples),
        combined: peakCombinedSpeed(generations),
        firstTokenMs: median(total.firstTokenMs),
        tokens: total.tokens,
        prompt: total.prompt,
        requests: total.requests,
        failures,
        models: [...byModel.values()]
            .map(({ model, nodeId, group }) => ({ model, nodeId, ...summarize(group) }))
            .sort((a, b) => (b.best ?? -1) - (a.best ?? -1) || b.requests - a.requests),
        nodes: new Map([...byNode].map(([nodeId, group]) => [nodeId, summarize(group)]))
    }
}

/** Joins saved jobs with the live ones, which may already be among them. */
export function mergeWorkloadHistory(
    history: Iterable<Workload>,
    live: Iterable<Workload>
): Workload[] {
    const merged = new Map<string, Workload>()
    for (const workloads of [history, live]) {
        for (const workload of workloads) {
            // IDs are reused after a restart, so the creation time is part of the key.
            merged.set(
                [workload.originatedFrom, workload.engine, workload.id, workload.createdAt].join(
                    '\u0000'
                ),
                workload
            )
        }
    }
    return [...merged.values()]
}
