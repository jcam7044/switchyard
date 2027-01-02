// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import type { JsonObject, JsonValue } from '@/electron/service-bridge/json-rpc-subprocess'

const REQUEST_TIMEOUT_MS = 5 * 60_000

/** One streamed response, timed as a client sees it. It holds no generated text. */
export interface TimedResponse {
    firstTokenMs: number
    /** When the first and last output arrived, on the `performance.now()` clock. */
    firstOutputAt: number
    lastOutputAt: number
    outputTokens: number
    /** Null when the server reported no usage. */
    promptTokens: number | null
    /** `outputTokens` counts output events, because the server reported no usage. */
    estimated: boolean
}

function objectValue(value: JsonValue | undefined): JsonObject | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function positiveNumber(value: JsonValue | undefined): number | null {
    return typeof value === 'number' && value > 0 ? value : null
}

/** Whether a chat completion chunk carries output, rather than a role or usage only. */
function hasOutput(event: JsonObject): boolean {
    if (!Array.isArray(event.choices)) return false
    return event.choices.some(choice => {
        const delta = objectValue(objectValue(choice)?.delta)
        return [delta?.content, delta?.reasoning_content, delta?.reasoning].some(
            text => typeof text === 'string' && text !== ''
        )
    })
}

/** One message of a chat request. */
export interface ChatMessage {
    role: 'user' | 'assistant'
    content: string
}

/** Reads the events of a stream line by line; the callback gets each parsed `data:` line. */
async function readEvents(
    body: ReadableStream<Uint8Array>,
    onEvent: (event: JsonObject) => void
): Promise<void> {
    const decoder = new TextDecoder()
    let pending = ''
    for await (const chunk of body) {
        const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
            const data = line.startsWith('data:') ? line.slice(5).trim() : ''
            if (data === '' || data === '[DONE]') continue
            const parsed: JsonValue = JSON.parse(data)
            const event = objectValue(parsed)
            if (event) onEvent(event)
        }
    }
}

/** Sends one chat request through the local proxy and times its streamed answer. */
export async function timeResponse(
    port: number,
    model: string,
    messages: ChatMessage[],
    maxTokens: number,
    stop: AbortSignal
): Promise<TimedResponse> {
    const sentAt = performance.now()
    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model,
            messages,
            max_tokens: maxTokens,
            temperature: 0,
            stream: true,
            stream_options: { include_usage: true }
        }),
        signal: AbortSignal.any([stop, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    })
    if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new Error(`The server answered with status ${response.status}`)
    }

    let firstOutputAt: number | null = null
    let lastOutputAt = 0
    let events = 0
    let outputTokens: number | null = null
    let promptTokens: number | null = null
    let failed = false
    await readEvents(response.body, event => {
        if (objectValue(event.error)) failed = true
        const usage = objectValue(event.usage)
        outputTokens = positiveNumber(usage?.completion_tokens) ?? outputTokens
        promptTokens = positiveNumber(usage?.prompt_tokens) ?? promptTokens
        if (!hasOutput(event)) return
        lastOutputAt = performance.now()
        firstOutputAt ??= lastOutputAt
        events++
    })
    if (failed) throw new Error('The server stopped partway through an answer')
    if (firstOutputAt === null) throw new Error('The server streamed no text')
    return {
        firstTokenMs: firstOutputAt - sentAt,
        firstOutputAt,
        lastOutputAt,
        outputTokens: outputTokens ?? events,
        promptTokens,
        estimated: outputTokens === null
    }
}
