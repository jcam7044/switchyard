// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import fs from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STANDARD_BENCHMARK } from '@/shared/types/benchmark'

const environment = vi.hoisted(() => ({ userData: '', port: 0 }))

vi.mock('electron', () => ({
    app: { getPath: () => environment.userData },
    BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('@/electron/service-bridge/modular-state', () => ({
    getModularBridgeState: () => ({
        getProxyPort: () => environment.port || null,
        getWorkloads: () => ({
            job: {
                engine: 'openai',
                model: 'fast',
                createdAt: Date.now() + 60_000,
                scheduledOn: 'node-a'
            }
        }),
        getNodesInitial: () => ({
            nodes: {
                'node-a': { id: 'node-a', topology: { gpus: [] } },
                'node-b': { id: 'node-b', topology: { gpus: [] } }
            }
        })
    })
}))

interface ChatRequest {
    model: string
    max_tokens: number
    messages: { role: string; content: string }[]
}

let server: Server
let requests: ChatRequest[]
let active: number
let mostActive: number
/** How the fake server answers; each test can replace it. */
let answer: (request: ChatRequest, response: ServerResponse) => void

function send(response: ServerResponse, event: object): void {
    response.write(`data: ${JSON.stringify(event)}\n\n`)
}

/** Streams two pieces of text 20 ms apart and reports 101 output tokens. */
function streamAnswer(response: ServerResponse): void {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(': keepalive\n\n')
    send(response, { choices: [{ delta: { role: 'assistant', content: '' } }] })
    setTimeout(() => {
        send(response, { choices: [{ delta: { reasoning_content: 'a' } }] })
        setTimeout(() => {
            send(response, { choices: [{ delta: { content: 'b' } }] })
            send(response, { choices: [], usage: { prompt_tokens: 500, completion_tokens: 101 } })
            response.end('data: [DONE]\n\n')
        }, 20)
    }, 5)
}

beforeEach(async () => {
    vi.resetModules()
    environment.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-test-'))
    requests = []
    active = 0
    mostActive = 0
    answer = (_request, response) => streamAnswer(response)
    server = createServer((request, response) => {
        active++
        mostActive = Math.max(mostActive, active)
        response.on('close', () => active--)
        let body = ''
        request.on('data', chunk => (body += chunk))
        request.on('end', () => {
            const parsed: ChatRequest = JSON.parse(body)
            requests.push(parsed)
            answer(parsed, response)
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    environment.port = address && typeof address === 'object' ? address.port : 0
})

afterEach(() => {
    server.closeAllConnections()
    server.close()
    fs.rmSync(environment.userData, { recursive: true, force: true })
})

async function runToEnd(models: string[], settings = STANDARD_BENCHMARK) {
    const benchmark = await import('@/electron/benchmark')
    benchmark.startBenchmark(models, settings)
    await vi.waitFor(() => expect(benchmark.getBenchmarkState().status).toBe('idle'), 5000)
    return benchmark.getBenchmarkState()
}

describe('benchmark run', () => {
    it('measures single, long-prompt and parallel requests', async () => {
        const state = await runToEnd(['fast'])

        expect(state.problems).toEqual([])
        expect(state.completedSteps).toBe(state.totalSteps)
        const [result] = state.results
        expect(result.loads.map(load => load.requests)).toEqual([1, 2, 4, 8])
        expect(result.loads.every(load => load.failures === 0)).toBe(true)
        // 100 timed tokens in about 20 ms; timers can only run late.
        expect(result.loads[0].combined).toBeGreaterThan(500)
        expect(result.loads[0].combined).toBeLessThan(5500)
        expect(result.promptSpeed).toBeGreaterThan(0)
        expect(result.estimated).toBe(false)
        expect(result.hardware).toEqual(['1 node'])
        expect(mostActive).toBe(8)
    })

    it('uses the chosen numbers of requests and answer length', async () => {
        const state = await runToEnd(['fast'], { loads: [16, 2], answerTokens: 512 })

        const [result] = state.results
        expect(result.loads.map(load => load.requests)).toEqual([1, 2, 16])
        expect(result.answerTokens).toBe(512)
        expect(mostActive).toBe(16)
        expect(requests.filter(request => request.max_tokens === 512)).toHaveLength(3 + 2 + 16)
    })

    it('refuses an answer length that is not offered', async () => {
        const benchmark = await import('@/electron/benchmark')

        expect(() =>
            benchmark.startBenchmark(['fast'], { loads: [2], answerTokens: 100_000 })
        ).toThrow('not available')
    })

    it('compares a long conversation with its next message', async () => {
        answer = (request, response) =>
            setTimeout(() => streamAnswer(response), request.messages.length > 1 ? 0 : 60)

        const [result] = (await runToEnd(['fast'], { loads: [], answerTokens: 256 })).results

        const followUps = requests.filter(request => request.messages.length > 1)
        expect(followUps).toHaveLength(3)
        for (const { messages } of followUps) {
            expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
            const opening = requests.find(
                request =>
                    request.messages.length === 1 &&
                    request.messages[0].content === messages[0].content
            )
            expect(opening).toBeDefined()
        }
        expect(result.followUp?.firstMs).toBeGreaterThan(result.followUp?.nextMs ?? Infinity)
    })

    it('never starts two conversations alike, so a prompt cache cannot help', async () => {
        await runToEnd(['fast'])

        const openings = requests
            .filter(request => request.messages.length === 1)
            .map(request => request.messages[0].content.slice(0, 40))
        expect(new Set(openings).size).toBe(openings.length)
    })

    it('counts output events when the server reports no usage', async () => {
        answer = (_request, response) => {
            response.writeHead(200, { 'Content-Type': 'text/event-stream' })
            let ticks = 0
            // 40 events in 4 ticks, because a Windows timer can take 15 ms or more.
            const timer = setInterval(() => {
                for (let sent = 0; sent < 10; sent++) {
                    send(response, { choices: [{ delta: { content: 'x' } }] })
                }
                if (++ticks < 4) return
                clearInterval(timer)
                response.end()
            }, 1)
        }

        const state = await runToEnd(['fast'])

        expect(state.results[0].estimated).toBe(true)
        expect(state.results[0].promptSpeed).toBeNull()
    })

    it('reports a model that fails and still tests the next one', async () => {
        answer = (request, response) => {
            if (request.model === 'fast') return streamAnswer(response)
            response.writeHead(502).end('private server text')
        }

        const state = await runToEnd(['broken', 'fast'])

        expect(state.problems).toEqual([
            { model: 'broken', message: 'The server answered with status 502' }
        ])
        expect(state.results.map(result => result.model)).toEqual(['fast'])
    })

    it('records failed requests and does not try more at once', async () => {
        answer = (_request, response) => {
            if (active > 4) response.writeHead(429).end()
            else setTimeout(() => streamAnswer(response), 30)
        }

        const state = await runToEnd(['fast'], { loads: [4, 8, 16], answerTokens: 256 })

        expect(state.results[0].loads.find(load => load.requests === 4)?.failures).toBe(0)
        expect(state.results[0].loads.find(load => load.requests === 8)?.failures).toBeGreaterThan(
            0
        )
    })

    it('cancels its requests when stopped and saves nothing', async () => {
        answer = () => {} // Never answers.
        const benchmark = await import('@/electron/benchmark')
        benchmark.startBenchmark(['fast'], STANDARD_BENCHMARK)
        await vi.waitFor(() => expect(active).toBe(1))

        benchmark.stopBenchmark()

        await vi.waitFor(() => expect(active).toBe(0))
        expect(benchmark.getBenchmarkState()).toMatchObject({
            status: 'idle',
            problems: [],
            results: []
        })
    })

    it('refuses a second run while one is active', async () => {
        answer = () => {}
        const benchmark = await import('@/electron/benchmark')
        benchmark.startBenchmark(['fast'], STANDARD_BENCHMARK)

        expect(() => benchmark.startBenchmark(['fast'], STANDARD_BENCHMARK)).toThrow(
            'already running'
        )
        benchmark.stopBenchmark()
    })
})

describe('saved benchmark results', () => {
    it('from before the answer length could be chosen count as 256 tokens', async () => {
        const { results } = await runToEnd(['fast'])
        const file = path.join(environment.userData, 'configs', 'benchmarks.json')
        const { answerTokens: _, followUp: __, ...older } = results[0]
        fs.writeFileSync(file, JSON.stringify([older]))
        vi.resetModules()
        const restarted = await import('@/electron/benchmark')

        expect(restarted.getBenchmarkState().results[0]).toMatchObject({
            answerTokens: 256,
            followUp: null
        })
    })

    it('are still there after a restart, until removed', async () => {
        const { results } = await runToEnd(['fast'])
        vi.resetModules()
        const restarted = await import('@/electron/benchmark')

        expect(restarted.getBenchmarkState().results).toEqual(results)
        restarted.removeBenchmarkResult(results[0].id)
        vi.resetModules()
        const again = await import('@/electron/benchmark')
        expect(again.getBenchmarkState().results).toEqual([])
    })
})
