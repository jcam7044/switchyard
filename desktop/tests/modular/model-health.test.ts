// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('@/electron/window', () => ({ createOverviewWindow: vi.fn() }))

import type { Workload } from '@/shared/types/workloads'
import {
    getModularBridgeState,
    parseWorkloadsInitial
} from '@/electron/service-bridge/modular-state'
import {
    modelFailureLabel,
    modelHealthForNode,
    promptReuseLabel,
    speedLabels,
    workloadSpeedLabels
} from '@/ui/utils/model-health'

const NOW = 1_800_000_000_000
const HOUR_MS = 60 * 60 * 1000

/** A request node-a answered a minute ago at 40 tokens per second. */
function request(overrides: Partial<Workload> = {}): Workload {
    return {
        id: '1',
        model: 'model-a',
        engine: 'openai',
        state: 'completed',
        originatedFrom: 'node-a',
        scheduledOn: 'node-a',
        createdAt: NOW - 70_000,
        startedAt: NOW - 65_000,
        completedAt: NOW - 60_000,
        error: null,
        requesterId: null,
        performance: {
            firstTokenMs: 300,
            generationMs: 1000,
            outputTokens: 41,
            outputTokensEstimated: false
        },
        ...overrides
    }
}

function timed(outputTokens: number, generationMs: number, firstTokenMs: number): Workload {
    return request({
        performance: { firstTokenMs, generationMs, outputTokens, outputTokensEstimated: false }
    })
}

describe('modelHealthForNode', () => {
    it('reports the median speed, so one slow request does not skew it', () => {
        const health = modelHealthForNode(
            [timed(41, 1000, 200), timed(51, 1000, 300), timed(11, 10_000, 9000)],
            'node-a',
            NOW
        ).get('model-a')

        expect(health).toEqual({
            requests: 3,
            failures: 0,
            promptReuse: null,
            tokensPerSecond: 40,
            speedEstimated: false,
            firstTokenMs: 300
        })
    })

    it('weighs prompt reuse by length and skips requests without a report', () => {
        const withPrompt = (total: number, cached: number) =>
            request({
                performance: {
                    firstTokenMs: 300,
                    generationMs: 1000,
                    outputTokens: 41,
                    outputTokensEstimated: false,
                    prompt: { total, cached }
                }
            })
        const requests = [withPrompt(100, 0), withPrompt(900, 899), request()]

        const health = modelHealthForNode(requests, 'node-a', NOW).get('model-a')

        expect(health?.promptReuse).toBeCloseTo(0.899)
        expect(health && promptReuseLabel(health)).toBe('Prompt cache: 89% reused')
    })

    it('keeps each model and node separate', () => {
        const requests = [
            request(),
            request({ model: 'model-b' }),
            request({ scheduledOn: 'node-b' })
        ]

        const health = modelHealthForNode(requests, 'node-a', NOW)

        expect([...health.keys()]).toEqual(['model-a', 'model-b'])
        expect(health.get('model-a')?.requests).toBe(1)
    })

    it('counts a failure on the node that failed when another node answered', () => {
        const failedOver = request({ scheduledOn: 'node-b', failedOn: ['node-a'] })

        expect(modelHealthForNode([failedOver], 'node-a', NOW).get('model-a')).toMatchObject({
            requests: 1,
            failures: 1,
            tokensPerSecond: null
        })
        expect(modelHealthForNode([failedOver], 'node-b', NOW).get('model-a')).toMatchObject({
            requests: 1,
            failures: 0,
            tokensPerSecond: 40
        })
    })

    it('counts an alias fallback against the model and node that failed', () => {
        const fellBack = request({
            model: 'model-b',
            alias: 'coder',
            scheduledOn: 'node-b',
            fallbackFrom: [{ model: 'model-a', nodeId: 'node-a' }]
        })

        const onFailedNode = modelHealthForNode([fellBack], 'node-a', NOW)
        expect([...onFailedNode.keys()]).toEqual(['model-a'])
        expect(onFailedNode.get('model-a')).toMatchObject({
            requests: 1,
            failures: 1,
            tokensPerSecond: null
        })
        expect(modelHealthForNode([fellBack], 'node-b', NOW).get('model-b')).toMatchObject({
            requests: 1,
            failures: 0,
            tokensPerSecond: 40
        })
    })

    it('ignores requests that say nothing about the server', () => {
        const requests = [
            request({ state: 'cancelled' }),
            request({ state: 'failed', error: 'upstream returned HTTP 400' }),
            request({ state: 'running', completedAt: null }),
            request({ engine: 'ollama' }),
            request({ completedAt: NOW - 25 * HOUR_MS })
        ]

        expect(modelHealthForNode(requests, 'node-a', NOW).size).toBe(0)
    })

    it('uses only the latest 20 requests', () => {
        const older = Array.from({ length: 5 }, () =>
            request({ state: 'failed', failedOn: ['node-a'], completedAt: NOW - HOUR_MS })
        )
        const latest = Array.from({ length: 20 }, () => request())

        expect(
            modelHealthForNode([...older, ...latest], 'node-a', NOW).get('model-a')
        ).toMatchObject({ requests: 20, failures: 0 })
    })

    it('gives no speed for an answer too short to time', () => {
        expect(modelHealthForNode([timed(2, 5, 300)], 'node-a', NOW).get('model-a')).toMatchObject({
            tokensPerSecond: null,
            firstTokenMs: 300
        })
    })
})

describe('model health labels', () => {
    it('marks speed as approximate when tokens were counted rather than reported', () => {
        const health = {
            requests: 1,
            failures: 0,
            promptReuse: null,
            tokensPerSecond: 42.4,
            speedEstimated: true,
            firstTokenMs: 340
        }

        expect(speedLabels(health)).toEqual(['~42 tok/s', '0.3 s to first token'])
        expect(promptReuseLabel(health)).toBeNull()
        expect(promptReuseLabel({ ...health, promptReuse: 0 })).toBe('Prompt cache: 0% reused')
        expect(modelFailureLabel(health)).toBe('No failures in 1 recent request')
        expect(modelFailureLabel({ ...health, requests: 12, failures: 2 })).toBe(
            '2 of 12 recent requests failed'
        )
    })
})

describe('workloadSpeedLabels', () => {
    it('shows the speed of a measured job', () => {
        expect(workloadSpeedLabels(request())).toEqual(['40 tok/s', '0.3 s to first token'])
    })

    it('leaves out the rate of an answer too short to time', () => {
        expect(workloadSpeedLabels(timed(2, 5, 300))).toEqual(['0.3 s to first token'])
    })

    it('shows nothing for a job that was not measured', () => {
        expect(workloadSpeedLabels(request({ performance: undefined }))).toEqual([])
    })
})

describe('workload measurements from the broker', () => {
    const wire = {
        id: 'measured-1',
        engine: 'openai',
        state: 'completed',
        model: 'model-a',
        originatedFrom: 'measured-node',
        scheduledOn: 'node-b',
        createdAt: 100,
        performance: {
            firstTokenMs: 300,
            generationMs: 2000,
            outputTokens: 80,
            prompt: { total: 100, cached: 90 }
        },
        failedOn: ['node-a'],
        alias: 'coder',
        fallbackFrom: [{ model: 'model-b', nodeId: 'node-c' }]
    }

    it('keeps the speed, the alias and the nodes that failed', () => {
        expect(parseWorkloadsInitial({ workloads: [wire] })[0]).toMatchObject({
            performance: {
                firstTokenMs: 300,
                generationMs: 2000,
                outputTokens: 80,
                outputTokensEstimated: false,
                prompt: { total: 100, cached: 90 }
            },
            failedOn: ['node-a'],
            alias: 'coder',
            fallbackFrom: [{ model: 'model-b', nodeId: 'node-c' }]
        })
    })

    it('keeps the newest saved request when a restarted proxy reused its ID', () => {
        const reused = { ...wire, model: 'model-b', createdAt: 200 }

        const seeded = getModularBridgeState().seedWorkloads(
            parseWorkloadsInitial({ workloads: [wire, reused] })
        )

        expect(seeded['measured-node\u0000measured-1']).toMatchObject({ model: 'model-b' })
    })
})
