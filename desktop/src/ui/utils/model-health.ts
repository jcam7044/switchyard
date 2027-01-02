// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { PromptTokens, Workload, WorkloadPerformance } from '@/shared/types/workloads'
import { median } from '@/shared/utils/median'

/** Older requests say little about how a server behaves now. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_REQUESTS = 20
// Shorter answers are over too quickly to give a meaningful rate.
const MIN_TOKENS_FOR_SPEED = 8
const MIN_GENERATION_MS_FOR_SPEED = 50

interface Speed {
    /** Null when nothing could be timed. */
    tokensPerSecond: number | null
    /** Whether any tokens were counted rather than reported by the server. */
    speedEstimated: boolean
    firstTokenMs: number | null
}

export interface ModelHealth extends Speed {
    requests: number
    failures: number
    /** Share of prompt tokens the server reused from its cache; null when it did not say. */
    promptReuse: number | null
}

/** What one request showed about one model on one node. */
interface NodeRequest {
    completedAt: number
    failed: boolean
    performance?: WorkloadPerformance
}

function hasSpeed(performance: WorkloadPerformance): boolean {
    return (
        performance.outputTokens >= MIN_TOKENS_FOR_SPEED &&
        performance.generationMs >= MIN_GENERATION_MS_FOR_SPEED
    )
}

/** The first token arrives as the generation clock starts, so it is not counted. */
export function tokensPerSecond(performance: WorkloadPerformance): number {
    return ((performance.outputTokens - 1) * 1000) / performance.generationMs
}

/** The share of prompt tokens reused; null when no server reported any. */
export function promptReuse({ total, cached }: PromptTokens): number | null {
    return total === 0 ? null : cached / total
}

/** Weighted by length, because reusing a long prompt saves the most time. */
function recentPromptReuse(timed: readonly WorkloadPerformance[]): number | null {
    const prompts = timed.flatMap(({ prompt }) => (prompt ? [prompt] : []))
    return promptReuse({
        total: prompts.reduce((sum, prompt) => sum + prompt.total, 0),
        cached: prompts.reduce((sum, prompt) => sum + prompt.cached, 0)
    })
}

/**
 * Recent speed and failures of each model on a node's OpenAI-compatible server,
 * keyed by model ID. Cancelled and invalid requests are left out because
 * neither says anything about the server.
 */
export function modelHealthForNode(
    workloads: Iterable<Workload>,
    nodeId: string,
    now: number
): Map<string, ModelHealth> {
    const byModel = new Map<string, NodeRequest[]>()
    const add = (model: string, request: NodeRequest) => {
        const list = byModel.get(model)
        if (list) list.push(request)
        else byModel.set(model, [request])
    }
    for (const workload of workloads) {
        if (workload.engine !== 'openai' || workload.completedAt === null) continue
        if (now - workload.completedAt > MAX_AGE_MS) continue
        const { completedAt } = workload
        const failed = workload.failedOn?.includes(nodeId) ?? false
        const served = workload.state === 'completed' && workload.scheduledOn === nodeId
        if (failed || served) {
            // A request that failed here and was answered elsewhere was timed there.
            const performance = workload.scheduledOn === nodeId ? workload.performance : undefined
            add(workload.model, { completedAt, failed, performance })
        }
        for (const failure of workload.fallbackFrom ?? []) {
            if (failure.nodeId === nodeId) add(failure.model, { completedAt, failed: true })
        }
    }

    const health = new Map<string, ModelHealth>()
    for (const [model, all] of byModel) {
        const recent = all.sort((a, b) => b.completedAt - a.completedAt).slice(0, MAX_REQUESTS)
        const timed = recent.flatMap(r => (r.performance ? [r.performance] : []))
        const withSpeed = timed.filter(hasSpeed)
        health.set(model, {
            requests: recent.length,
            failures: recent.filter(r => r.failed).length,
            promptReuse: recentPromptReuse(timed),
            tokensPerSecond: median(withSpeed.map(tokensPerSecond)),
            speedEstimated: withSpeed.some(p => p.outputTokensEstimated),
            firstTokenMs: median(timed.map(p => p.firstTokenMs))
        })
    }
    return health
}

/** A speed without its unit, such as `42`, or `~42` for an estimate. */
export function formatSpeed(tokensPerSecond: number, estimated: boolean): string {
    const shown =
        tokensPerSecond < 10 ? tokensPerSecond.toFixed(1) : Math.round(tokensPerSecond).toString()
    return `${estimated ? '~' : ''}${shown}`
}

/** A share as a percentage, rounded down so that 100% means all of it. */
export function formatShare(share: number): string {
    return `${Math.floor(share * 100)}%`
}

export function formatFirstToken(milliseconds: number): string {
    const seconds = milliseconds / 1000
    return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`
}

/** Speed as short labels, such as `42 tok/s` and `0.3 s to first token`. */
export function speedLabels(speed: Speed): string[] {
    const labels: string[] = []
    if (speed.tokensPerSecond !== null) {
        labels.push(`${formatSpeed(speed.tokensPerSecond, speed.speedEstimated)} tok/s`)
    }
    if (speed.firstTokenMs !== null) {
        labels.push(`${formatFirstToken(speed.firstTokenMs)} to first token`)
    }
    return labels
}

/** One job's speed labels; empty when it was not measured. */
export function workloadSpeedLabels({ performance }: Pick<Workload, 'performance'>): string[] {
    if (!performance) return []
    return speedLabels({
        tokensPerSecond: hasSpeed(performance) ? tokensPerSecond(performance) : null,
        speedEstimated: performance.outputTokensEstimated,
        firstTokenMs: performance.firstTokenMs
    })
}

export function promptReuseLabel({ promptReuse }: ModelHealth): string | null {
    return promptReuse === null ? null : `Prompt cache: ${formatShare(promptReuse)} reused`
}

export function modelFailureLabel(health: ModelHealth): string {
    const requests = `${health.requests} recent request${health.requests === 1 ? '' : 's'}`
    return health.failures === 0
        ? `No failures in ${requests}`
        : `${health.failures} of ${requests} failed`
}
