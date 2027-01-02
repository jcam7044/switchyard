// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import { STANDARD_BENCHMARK, type BenchmarkResult } from '@/shared/types/benchmark'
import {
    benchmarkStats,
    followUpLabels,
    peakLoad,
    previousResult,
    resultsByModel,
    speedChange
} from '@/ui/utils/benchmark-results'
import { parseBenchmarkSettings } from '@/ui/utils/benchmark-settings-storage'

function result(completedAt: number, speed: number, changes: Partial<BenchmarkResult> = {}) {
    return {
        id: `${completedAt}`,
        version: 1,
        completedAt,
        model: 'qwen',
        answerTokens: 256,
        hardware: ['1 node'],
        firstTokenMs: 250,
        followUp: { firstMs: 1800, nextMs: 100 },
        promptSpeed: 1234.4,
        loads: [
            { requests: 1, failures: 0, combined: speed, perResponse: speed },
            { requests: 2, failures: 0, combined: speed * 1.5, perResponse: speed * 0.75 },
            { requests: 4, failures: 1, combined: speed * 3, perResponse: speed * 0.75 }
        ],
        estimated: false,
        ...changes
    } satisfies BenchmarkResult
}

describe('followUpLabels', () => {
    it.each([
        [{ firstMs: 2000, nextMs: 1900 }, '1.9 s', 'No faster than a new chat'],
        [{ firstMs: 2000, nextMs: 400 }, '400 ms', '5.0× faster than a new chat']
    ])('describes %o', (followUp, time, comparison) => {
        expect(followUpLabels(result(40, 1, { followUp }))).toEqual({ time, comparison })
    })

    it('has nothing to say when it was not tested', () => {
        expect(followUpLabels(result(40, 1, { followUp: null }))).toBeNull()
    })
})

describe('saved benchmark settings', () => {
    it('keep only choices that are offered, in order', () => {
        expect(parseBenchmarkSettings({ loads: [16, 3, 2], answerTokens: 512 })).toEqual({
            loads: [2, 16],
            answerTokens: 512
        })
    })

    it('fall back to the standard test when they are not readable', () => {
        expect(parseBenchmarkSettings('damaged')).toEqual(STANDARD_BENCHMARK)
        expect(parseBenchmarkSettings({ answerTokens: 7 })).toEqual(STANDARD_BENCHMARK)
    })
})

describe('benchmark comparison', () => {
    it('compares with the latest earlier run of the same model and test', () => {
        const latest = result(40, 118)
        const runs = [
            latest,
            result(50, 1),
            result(35, 1, { model: 'other' }),
            result(36, 1, { version: 2 }),
            result(37, 1, { answerTokens: 512 }),
            result(30, 100),
            result(20, 1)
        ]

        const previous = previousResult(runs, latest)

        expect(previous?.completedAt).toBe(30)
        expect(speedChange(latest, previous)).toBe('+18%')
    })

    it('shows a slower run, an unchanged one and a first run', () => {
        expect(speedChange(result(2, 90), result(1, 100))).toBe('−10%')
        expect(speedChange(result(2, 100.2), result(1, 100))).toBe('No change')
        expect(speedChange(result(1, 100), null)).toBeNull()
    })
})

describe('benchmark results', () => {
    it('leave a load with failures out of the top combined speed', () => {
        expect(peakLoad(result(1, 100))).toMatchObject({ requests: 2, combined: 150 })
    })

    it('show the main numbers', () => {
        const stats = benchmarkStats(result(1, 100), '+18%')

        expect(stats.map(stat => [stat.value, stat.detail])).toEqual([
            ['100', '+18% since last run'],
            ['150', '2 requests at once'],
            ['0.3 s', 'Short prompt'],
            [(1234).toLocaleString(), 'Long prompt'],
            ['100 ms', '18× faster than a new chat']
        ])
    })

    it('group by model with the newest run first', () => {
        const grouped = resultsByModel([
            result(1, 1),
            result(3, 1, { model: 'other' }),
            result(2, 1)
        ])

        expect([...grouped.keys()]).toEqual(['other', 'qwen'])
        expect(grouped.get('qwen')?.map(run => run.completedAt)).toEqual([2, 1])
    })
})
