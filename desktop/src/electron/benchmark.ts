// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import { timeResponse, type ChatMessage, type TimedResponse } from '@/electron/benchmark-request'
import { readBenchmarkResults, writeBenchmarkResults } from '@/electron/benchmark-store'
import { getModularBridgeState } from '@/electron/service-bridge/modular-state'
import {
    BENCHMARK_ANSWER_TOKENS,
    BENCHMARK_LOADS,
    BENCHMARK_REPEATS,
    BENCHMARK_VERSION,
    IDLE_BENCHMARK_STATE,
    type BenchmarkFollowUp,
    type BenchmarkLoad,
    type BenchmarkResult,
    type BenchmarkSettings,
    type BenchmarkState
} from '@/shared/types/benchmark'
import { clusterHardwareLabels } from '@/shared/utils/cluster-hardware'
import getErrorString from '@/shared/utils/get-error-string'
import { median } from '@/shared/utils/median'

/**
 * Runs the same test against one model after another, as an ordinary client of
 * this machine's OpenAI-compatible proxy. Routing stays with the services, so
 * requests sent together spread over every node that serves the model.
 */

const WARM_UP_TOKENS = 16
// Enough to time reading the prompt, which is all the long prompt is for.
const LONG_PROMPT_OUTPUT_TOKENS = 16
// A shorter answer is over too quickly to give a meaningful speed.
const MIN_OUTPUT_TOKENS = 32

const WRITING_PROMPT =
    'Write a detailed, continuous history of the railway, from the first wagonways to ' +
    'high-speed trains. Cover the engineering, the people and the effect on towns. ' +
    'Write at least 1500 words of plain prose and do not stop early.'

function yardLog(entries: number): string {
    return [
        'Below is a yard log. Reply with a detailed summary of it.',
        ...Array.from(
            { length: entries },
            (_, index) =>
                `Entry ${index + 1}: train ${(index * 37) % 900} arrived on track ${(index % 12) + 1} ` +
                `with ${(index * 7) % 40} wagons and left ${(index * 11) % 60} minutes later.`
        )
    ].join('\n')
}

const LONG_PROMPT = yardLog(80)

// Some servers keep only longer conversations, such as those over 4,096 tokens.
const CONVERSATION_OPENING = yardLog(180)

/** A unique opening keeps a server from answering with a prompt it has already read. */
function uncached(prompt: string): ChatMessage {
    return { role: 'user', content: `Run ${randomUUID()}.\n${prompt}` }
}

function stepsPerModel(settings: BenchmarkSettings): number {
    return 1 + BENCHMARK_REPEATS * 3 + settings.loads.length
}

/** Results are read from disk the first time they are needed. */
let state: BenchmarkState | null = null
let activeRun: AbortController | null = null

function currentState(): BenchmarkState {
    state ??= { ...IDLE_BENCHMARK_STATE, results: readBenchmarkResults() }
    return state
}

function patch(changes: Partial<BenchmarkState>): BenchmarkState {
    state = { ...currentState(), ...changes }
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('benchmark:state', state)
    }
    return state
}

function speedOf(response: TimedResponse): number | null {
    return combinedSpeed([response])
}

/**
 * Tokens per second from the first output of any response to the last. The very
 * first token arrives as the clock starts, so it is not counted.
 */
function combinedSpeed(responses: readonly TimedResponse[]): number | null {
    const tokens = responses.reduce((sum, response) => sum + response.outputTokens, 0)
    const duration =
        Math.max(...responses.map(response => response.lastOutputAt)) -
        Math.min(...responses.map(response => response.firstOutputAt))
    if (tokens < MIN_OUTPUT_TOKENS * responses.length || !(duration > 0)) return null
    return ((tokens - 1) * 1000) / duration
}

function medianSpeed(responses: readonly TimedResponse[]): number | null {
    return median(responses.map(speedOf).filter(speed => speed !== null))
}

/** Hardware of the nodes that answered for the model since `startedAt`. */
function hardwareUsed(model: string, startedAt: number): string[] {
    const bridge = getModularBridgeState()
    const nodeIds = new Set(
        Object.values(bridge.getWorkloads())
            .filter(
                workload =>
                    workload.engine === 'openai' &&
                    workload.model === model &&
                    workload.createdAt >= startedAt
            )
            .map(workload => workload.scheduledOn)
    )
    const nodes = Object.values(bridge.getNodesInitial().nodes).filter(node => nodeIds.has(node.id))
    return nodes.length > 0 ? clusterHardwareLabels(nodes) : []
}

async function benchmarkModel(
    port: number,
    model: string,
    settings: BenchmarkSettings,
    stop: AbortSignal
): Promise<BenchmarkResult> {
    const startedAt = Date.now()
    const begin = (step: string) => patch({ current: { model, step } })
    const finishStep = () => patch({ completedSteps: currentState().completedSteps + 1 })
    const write = () =>
        timeResponse(port, model, [uncached(WRITING_PROMPT)], settings.answerTokens, stop)

    begin('Warming up')
    await timeResponse(port, model, [uncached(WRITING_PROMPT)], WARM_UP_TOKENS, stop)
    finishStep()

    const singles: TimedResponse[] = []
    for (let repeat = 1; repeat <= BENCHMARK_REPEATS; repeat++) {
        begin(`One request at a time, ${repeat} of ${BENCHMARK_REPEATS}`)
        singles.push(await write())
        finishStep()
    }
    const speed = medianSpeed(singles)
    const firstTokenMs = median(singles.map(response => response.firstTokenMs))
    if (speed === null || firstTokenMs === null) {
        throw new Error('The answers were too short to measure')
    }

    const promptSpeeds: number[] = []
    for (let repeat = 1; repeat <= BENCHMARK_REPEATS; repeat++) {
        begin(`Long prompt, ${repeat} of ${BENCHMARK_REPEATS}`)
        try {
            const { promptTokens, firstTokenMs: readMs } = await timeResponse(
                port,
                model,
                [uncached(LONG_PROMPT)],
                LONG_PROMPT_OUTPUT_TOKENS,
                stop
            )
            if (promptTokens !== null) promptSpeeds.push((promptTokens * 1000) / readMs)
        } catch {
            // The prompt may not fit this model. Its other results still count.
            stop.throwIfAborted()
        }
        finishStep()
    }

    const followUps: BenchmarkFollowUp[] = []
    for (let repeat = 1; repeat <= BENCHMARK_REPEATS; repeat++) {
        begin(`Follow-up message, ${repeat} of ${BENCHMARK_REPEATS}`)
        const opening = uncached(CONVERSATION_OPENING)
        const time = async (messages: ChatMessage[]) =>
            (await timeResponse(port, model, messages, LONG_PROMPT_OUTPUT_TOKENS, stop))
                .firstTokenMs
        try {
            const firstMs = await time([opening])
            const nextMs = await time([
                opening,
                { role: 'assistant', content: 'The yard was busy all day.' },
                { role: 'user', content: 'Which track was used most?' }
            ])
            followUps.push({ firstMs, nextMs })
        } catch {
            // As above, the conversation may not fit this model.
            stop.throwIfAborted()
        }
        finishStep()
    }
    const firstMs = median(followUps.map(followUp => followUp.firstMs))
    const nextMs = median(followUps.map(followUp => followUp.nextMs))

    const loads: BenchmarkLoad[] = [
        { requests: 1, failures: 0, combined: speed, perResponse: speed }
    ]
    let estimated = singles.some(response => response.estimated)
    for (const requests of settings.loads) {
        begin(`${requests} requests at once`)
        const settled = await Promise.allSettled(Array.from({ length: requests }, write))
        stop.throwIfAborted()
        const responses = settled.flatMap(outcome =>
            outcome.status === 'fulfilled' ? [outcome.value] : []
        )
        estimated ||= responses.some(response => response.estimated)
        loads.push({
            requests,
            failures: requests - responses.length,
            combined: responses.length > 0 ? combinedSpeed(responses) : null,
            perResponse: medianSpeed(responses)
        })
        finishStep()
        // More at once would only fail more, after a longer wait.
        if (responses.length < requests) break
    }

    return {
        id: randomUUID(),
        version: BENCHMARK_VERSION,
        completedAt: Date.now(),
        model,
        answerTokens: settings.answerTokens,
        hardware: hardwareUsed(model, startedAt),
        firstTokenMs,
        promptSpeed: median(promptSpeeds),
        followUp: firstMs === null || nextMs === null ? null : { firstMs, nextMs },
        loads,
        estimated
    }
}

async function runBenchmark(
    port: number,
    models: string[],
    settings: BenchmarkSettings,
    stop: AbortSignal
): Promise<void> {
    for (const [index, model] of models.entries()) {
        try {
            const result = await benchmarkModel(port, model, settings, stop)
            patch({ results: writeBenchmarkResults([result, ...currentState().results]) })
        } catch (error) {
            if (stop.aborted) return
            const message = getErrorString(error) ?? 'The benchmark failed'
            patch({ problems: [...currentState().problems, { model, message }] })
        }
        patch({ completedSteps: (index + 1) * stepsPerModel(settings) })
    }
}

export function getBenchmarkState(): BenchmarkState {
    return currentState()
}

/** Tests the models in turn. Rejects if a benchmark is already running here. */
export function startBenchmark(
    models: string[],
    { loads, answerTokens }: BenchmarkSettings
): BenchmarkState {
    if (activeRun) throw new Error('A benchmark is already running')
    const unique = [...new Set(models)]
    if (unique.length === 0) throw new Error('Choose at least one model to test')
    if (!BENCHMARK_ANSWER_TOKENS.some(tokens => tokens === answerTokens)) {
        throw new Error('That answer length is not available')
    }
    const settings = { loads: BENCHMARK_LOADS.filter(load => loads.includes(load)), answerTokens }
    const port = getModularBridgeState().getProxyPort('openai')
    if (port === null) throw new Error('The OpenAI-compatible endpoint is not ready yet')

    const run = new AbortController()
    activeRun = run
    void runBenchmark(port, unique, settings, run.signal).finally(() => {
        if (activeRun !== run) return
        activeRun = null
        patch({ status: 'idle', current: null })
    })
    return patch({
        status: 'running',
        completedSteps: 0,
        totalSteps: unique.length * stepsPerModel(settings),
        problems: []
    })
}

/** Cancels the requests in progress. Models already finished keep their results. */
export function stopBenchmark(): BenchmarkState {
    if (!activeRun) return currentState()
    activeRun.abort()
    activeRun = null
    return patch({ status: 'idle', current: null })
}

export function removeBenchmarkResult(id: string): BenchmarkState {
    const results = currentState().results.filter(result => result.id !== id)
    return patch({ results: writeBenchmarkResults(results) })
}
