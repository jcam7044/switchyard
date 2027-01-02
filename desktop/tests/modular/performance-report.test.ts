// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('@/electron/window', () => ({ createOverviewWindow: vi.fn() }))

import { handleServiceBridgeInvoke } from '@/electron/service-bridge/empty-handlers'
import { getModularSupervisor } from '@/electron/service-bridge/modular-supervisor'
import type { NodeItem } from '@/shared/types/nodes'
import type { Workload } from '@/shared/types/workloads'
import { shareStats } from '@/ui/components/Performance/headline-stats'
import { axisLabelInterval } from '@/ui/utils/chart-buckets'
import { clusterHardwareLabels } from '@/shared/utils/cluster-hardware'
import { buildPerformanceReport, mergeWorkloadHistory } from '@/ui/utils/performance-report'

const MINUTE_MS = 60_000
const NOW = Date.UTC(2026, 11, 31, 12, 2)
const NODES = new Set(['node-a', 'node-b'])

let nextId = 0

/** A response node-a finished a minute ago: 101 tokens in 2 seconds, so 50 tok/s. */
function request(overrides: Partial<Workload> = {}): Workload {
    return {
        id: String(++nextId),
        model: 'model-a',
        engine: 'openai',
        state: 'completed',
        originatedFrom: 'node-a',
        scheduledOn: 'node-a',
        createdAt: NOW - 2 * MINUTE_MS,
        startedAt: NOW - 2 * MINUTE_MS,
        completedAt: NOW - MINUTE_MS,
        error: null,
        requesterId: null,
        performance: timing(101, 2000),
        ...overrides
    }
}

function timing(outputTokens: number, generationMs: number, firstTokenMs = 300) {
    return { firstTokenMs, generationMs, outputTokens, outputTokensEstimated: false }
}

function report(workloads: Workload[]) {
    return buildPerformanceReport(workloads, NODES, 'hour', NOW)
}

describe('buildPerformanceReport', () => {
    it('names the fastest response and ranks models by their best speed', () => {
        const result = report([
            request(),
            request({ performance: timing(101, 4000) }),
            request({ model: 'model-b', scheduledOn: 'node-b', performance: timing(101, 1000) })
        ])

        expect(result.fastest).toMatchObject({
            model: 'model-b',
            nodeId: 'node-b',
            tokensPerSecond: 100
        })
        expect(result.models.map(row => [row.model, row.best, row.typical])).toEqual([
            ['model-b', 100, 100],
            ['model-a', 50, 37.5]
        ])
        expect(result.tokens).toBe(303)
    })

    it('does not let a few tokens that arrived in a burst set a record', () => {
        const result = report([
            request(),
            request({ performance: timing(20, 1000) }),
            request({ performance: timing(500, 100) })
        ])

        expect(result.fastest?.tokensPerSecond).toBe(50)
        expect(result.tokens).toBe(621)
    })

    it('adds up prompt reuse from the servers that report it', () => {
        const withPrompt = (total: number, cached: number) => ({
            performance: { ...timing(101, 2000), prompt: { total, cached } }
        })
        const result = report([
            request(withPrompt(1000, 900)),
            request({ ...withPrompt(1000, 0), scheduledOn: 'node-b' }),
            request({ model: 'silent' })
        ])

        expect(result.prompt).toEqual({ total: 2000, cached: 900 })
        expect(result.nodes.get('node-a')?.prompt).toEqual({ total: 1000, cached: 900 })
        expect(result.models.find(row => row.model === 'silent')?.prompt.total).toBe(0)
        expect(shareStats(result).map(stat => stat.value)).toContain('45%')
        expect(shareStats(report([request()])).map(stat => stat.label)).toContain('Requests')
    })

    it('adds up only the responses that overlapped', () => {
        const end = NOW - 10 * MINUTE_MS
        const first = request({ completedAt: end })
        const overlapping = request({ completedAt: end + 1000, scheduledOn: 'node-b' })
        const startsAsTheSecondEnds = request({ completedAt: end + 3000 })

        expect(report([first, overlapping, startsAsTheSecondEnds]).combined).toEqual({
            tokensPerSecond: 100,
            responses: 2,
            estimated: false
        })
        expect(report([overlapping, startsAsTheSecondEnds]).combined?.responses).toBe(1)
    })

    it('counts server failures but not cancelled or invalid requests', () => {
        const failed = { state: 'failed' as const, performance: undefined }
        const result = report([
            request(),
            request({ ...failed, failedOn: ['node-a'] }),
            request(failed),
            request({ state: 'cancelled', performance: undefined })
        ])

        expect(result.requests).toBe(2)
        expect(result.failures).toBe(1)
    })

    it('leaves out other clusters and requests outside the period', () => {
        const result = report([
            request({ scheduledOn: 'former-peer' }),
            request({ completedAt: NOW - 61 * MINUTE_MS }),
            request({ completedAt: null, state: 'running' })
        ])

        expect(result).toMatchObject({ requests: 0, tokens: 0, fastest: null, combined: null })
    })

    it('places each response in the part of the period it finished in', () => {
        const result = report([
            request({ completedAt: NOW - MINUTE_MS }),
            request({ completedAt: NOW - 20 * MINUTE_MS, scheduledOn: 'node-b' })
        ])

        const filled = result.buckets.flatMap(bucket =>
            bucket.tokensByNode.size > 0
                ? [
                      [
                          new Date(bucket.start).toISOString().slice(11, 16),
                          ...bucket.speedByNode.keys()
                      ]
                  ]
                : []
        )
        expect(filled).toEqual([
            ['11:40', 'node-b'],
            ['12:00', 'node-a']
        ])
        expect(result.buckets).toHaveLength(12)
    })
})

describe('axisLabelInterval', () => {
    it('labels whole days only when each day has several buckets', () => {
        const sixHours = 6 * 60 * MINUTE_MS

        expect(axisLabelInterval(25, sixHours)).toBe(4)
        expect(axisLabelInterval(12, sixHours)).toBe(8)
        expect(axisLabelInterval(25, 5 * MINUTE_MS)).toBe(3)
    })
})

describe('mergeWorkloadHistory', () => {
    it('keeps jobs from different runs that share an ID, and counts a live job once', () => {
        const earlierRun = request({ id: '1', createdAt: 1000 })
        const thisRun = request({ id: '1', createdAt: 2000 })

        expect(mergeWorkloadHistory([earlierRun, thisRun], [thisRun])).toEqual([
            earlierRun,
            thisRun
        ])
    })
})

describe('workloads:get-history', () => {
    afterEach(() => vi.restoreAllMocks())

    it('returns every saved job, including ones whose ID was reused', async () => {
        const supervisor = getModularSupervisor()
        vi.spyOn(supervisor, 'hasProcess').mockReturnValue(true)
        const saved = { id: '1', engine: 'openai', model: 'model-a', originatedFrom: 'node-a' }
        vi.spyOn(supervisor, 'callProcess').mockResolvedValue({
            workloads: [
                { ...saved, state: 'completed', createdAt: 1000, completedAt: 1500 },
                { ...saved, state: 'completed', createdAt: 2000, completedAt: 2500 },
                { ...saved, id: '2', state: 'running', createdAt: 3000 }
            ]
        })

        const history = await handleServiceBridgeInvoke('workloads:get-history', undefined)

        expect(history.map(workload => workload.createdAt)).toEqual([1000, 2000])
    })
})

describe('clusterHardwareLabels', () => {
    const node = (id: string, gpus: [name: string, vramGb: number][]): NodeItem => ({
        id,
        name: id,
        status: 'active',
        ipAddress: '',
        port: 0,
        allIpAddresses: [],
        os: 'Linux',
        topology: {
            cpu: { model: '', cores: 0, threads: 0 },
            gpus: gpus.map(([name, vramGb], index) => ({
                id: `${id}-${index}`,
                name,
                vramTotal: vramGb * 1024 ** 3
            })),
            ram: 0,
            storage: []
        }
    })

    it('groups matching GPUs and adds up their memory', () => {
        expect(
            clusterHardwareLabels([
                node('node-a', [
                    ['NVIDIA GeForce RTX 3090', 24],
                    ['NVIDIA GeForce RTX 3090', 24]
                ]),
                node('node-b', [['NVIDIA GeForce RTX 4090', 24]]),
                node('node-c', [])
            ])
        ).toEqual(['3 nodes', '2× RTX 3090', 'RTX 4090', '72 GB VRAM'])
    })

    it('reads PCI names and leaves out a memory total it cannot know', () => {
        expect(
            clusterHardwareLabels([
                node('no-driver', [
                    ['GB206 [GeForce RTX 5060 Ti]', 0],
                    ['GB206 [GeForce RTX 5060 Ti]', 0],
                    ['Raphael', 0]
                ]),
                node('healthy', [
                    ['NVIDIA GeForce RTX 5060 Ti', 16],
                    ['NVIDIA GeForce RTX 3060', 12]
                ])
            ])
        ).toEqual(['2 nodes', '3× RTX 5060 Ti', 'RTX 3060'])
    })

    it('still shows a GPU known only by its chip name when it is the only one', () => {
        expect(clusterHardwareLabels([node('node-a', [['Raphael', 0]])])).toEqual([
            '1 node',
            'Raphael'
        ])
    })
})
