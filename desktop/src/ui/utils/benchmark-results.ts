// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import type { BenchmarkLoad, BenchmarkResult } from '@/shared/types/benchmark'
import { formatFirstToken, formatSpeed } from '@/ui/utils/model-health'

interface BenchmarkStat {
    label: string
    value: string
    unit?: string
    detail: string
}

/** The speed of a single response, which is how results are ranked and compared. */
export function singleSpeed(result: BenchmarkResult): number | null {
    return result.loads.find(load => load.requests === 1)?.combined ?? null
}

/** The best combined speed among loads the server answered in full. */
export function peakLoad(result: BenchmarkResult): (BenchmarkLoad & { combined: number }) | null {
    let peak: (BenchmarkLoad & { combined: number }) | null = null
    for (const load of result.loads) {
        const { combined, failures } = load
        if (combined === null || failures > 0) continue
        if (!peak || combined > peak.combined) peak = { ...load, combined }
    }
    return peak
}

/**
 * The run before this one of the same model, test and answer length. Runs with
 * other numbers of requests still compare, as the change is in the single ones.
 */
export function previousResult(
    results: readonly BenchmarkResult[],
    result: BenchmarkResult
): BenchmarkResult | null {
    return results
        .filter(
            other =>
                other.model === result.model &&
                other.version === result.version &&
                other.answerTokens === result.answerTokens &&
                other.completedAt < result.completedAt
        )
        .reduce<BenchmarkResult | null>(
            (latest, other) => (latest && latest.completedAt > other.completedAt ? latest : other),
            null
        )
}

/** The change in single-response speed, such as `+18%`; null without a run to compare. */
export function speedChange(
    result: BenchmarkResult,
    previous: BenchmarkResult | null
): string | null {
    const now = singleSpeed(result)
    const before = previous && singleSpeed(previous)
    if (!now || !before) return null
    const percent = Math.round((now / before - 1) * 100)
    return percent > 0 ? `+${percent}%` : percent < 0 ? `−${-percent}%` : 'No change'
}

function changeDetail(change: string | null): string {
    if (change === null) return 'One request'
    return change === 'No change' ? 'Same as last run' : `${change} since last run`
}

/** How soon a follow-up starts, such as `80 ms` and `18× faster than a new chat`. */
export function followUpLabels({
    followUp
}: BenchmarkResult): { time: string; comparison: string } | null {
    if (!followUp) return null
    const { firstMs, nextMs } = followUp
    const times = firstMs / Math.max(nextMs, 1)
    return {
        time: nextMs < 1000 ? `${Math.round(nextMs)} ms` : formatFirstToken(nextMs),
        // A smaller difference could be chance, and says the history was read again.
        comparison:
            times < 1.5
                ? 'No faster than a new chat'
                : `${times < 10 ? times.toFixed(1) : Math.round(times)}× faster than a new chat`
    }
}

/** A result's main numbers, on both the page and the share image. */
export function benchmarkStats(result: BenchmarkResult, change: string | null): BenchmarkStat[] {
    const speed = singleSpeed(result)
    const peak = peakLoad(result)
    const followUp = followUpLabels(result)
    return [
        {
            label: 'Speed',
            value: speed === null ? '–' : formatSpeed(speed, result.estimated),
            unit: speed === null ? undefined : 'tok/s',
            detail: changeDetail(change)
        },
        {
            label: 'Top combined speed',
            value: peak ? formatSpeed(peak.combined, result.estimated) : '–',
            unit: peak ? 'tok/s' : undefined,
            detail: peak
                ? `${peak.requests} request${peak.requests === 1 ? '' : 's'} at once`
                : 'Not measured'
        },
        {
            label: 'Time to first token',
            value: formatFirstToken(result.firstTokenMs),
            detail: 'Short prompt'
        },
        {
            label: 'Prompt reading',
            value:
                result.promptSpeed === null ? '–' : Math.round(result.promptSpeed).toLocaleString(),
            unit: result.promptSpeed === null ? undefined : 'tok/s',
            detail: result.promptSpeed === null ? 'Not measured' : 'Long prompt'
        },
        {
            label: 'Follow-up',
            value: followUp?.time ?? '–',
            detail: followUp?.comparison ?? 'Not measured'
        }
    ]
}

/** Each tested model's runs, newest first; models with the latest run come first. */
export function resultsByModel(
    results: readonly BenchmarkResult[]
): Map<string, BenchmarkResult[]> {
    const byModel = new Map<string, BenchmarkResult[]>()
    for (const result of [...results].sort((a, b) => b.completedAt - a.completedAt)) {
        const runs = byModel.get(result.model)
        if (runs) runs.push(result)
        else byModel.set(result.model, [result])
    }
    return byModel
}
