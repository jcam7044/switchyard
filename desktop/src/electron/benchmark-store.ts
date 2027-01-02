// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { JsonObject, JsonValue } from '@/electron/service-bridge/json-rpc-subprocess'
import {
    STANDARD_BENCHMARK,
    type BenchmarkFollowUp,
    type BenchmarkLoad,
    type BenchmarkResult
} from '@/shared/types/benchmark'

const MAX_RESULTS = 200

function resultsFilePath(): string {
    return path.join(app.getPath('userData'), 'configs', 'benchmarks.json')
}

function objectValue(value: JsonValue | undefined): JsonObject | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function numberOrNull(value: JsonValue | undefined): number | null {
    return typeof value === 'number' ? value : null
}

function parseLoad(value: JsonValue): BenchmarkLoad[] {
    const load = objectValue(value)
    if (typeof load?.requests !== 'number' || typeof load.failures !== 'number') return []
    return [
        {
            requests: load.requests,
            failures: load.failures,
            combined: numberOrNull(load.combined),
            perResponse: numberOrNull(load.perResponse)
        }
    ]
}

function parseFollowUp(value: JsonValue | undefined): BenchmarkFollowUp | null {
    const followUp = objectValue(value)
    if (typeof followUp?.firstMs !== 'number' || typeof followUp.nextMs !== 'number') return null
    return { firstMs: followUp.firstMs, nextMs: followUp.nextMs }
}

/** One saved result, or nothing when it is not readable. */
function parseResult(value: JsonValue): BenchmarkResult[] {
    const result = objectValue(value)
    if (
        typeof result?.id !== 'string' ||
        typeof result.version !== 'number' ||
        typeof result.completedAt !== 'number' ||
        typeof result.model !== 'string' ||
        typeof result.firstTokenMs !== 'number' ||
        !Array.isArray(result.hardware) ||
        !Array.isArray(result.loads)
    ) {
        return []
    }
    return [
        {
            id: result.id,
            version: result.version,
            completedAt: result.completedAt,
            model: result.model,
            // The first results were saved before the length could be chosen.
            answerTokens: numberOrNull(result.answerTokens) ?? STANDARD_BENCHMARK.answerTokens,
            hardware: result.hardware.filter(label => typeof label === 'string'),
            firstTokenMs: result.firstTokenMs,
            promptSpeed: numberOrNull(result.promptSpeed),
            followUp: parseFollowUp(result.followUp),
            loads: result.loads.flatMap(parseLoad),
            estimated: result.estimated === true
        }
    ]
}

/** Saved results, newest first. */
export function readBenchmarkResults(): BenchmarkResult[] {
    try {
        const parsed: JsonValue = JSON.parse(fs.readFileSync(resultsFilePath(), 'utf8'))
        return Array.isArray(parsed) ? parsed.flatMap(parseResult) : []
    } catch {
        return [] // None saved yet, or the file is damaged.
    }
}

/** Saves the newest results and returns the ones kept. */
export function writeBenchmarkResults(results: readonly BenchmarkResult[]): BenchmarkResult[] {
    const kept = results.slice(0, MAX_RESULTS)
    const file = resultsFilePath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.tmp`
    fs.writeFileSync(temp, JSON.stringify(kept, null, 2), 'utf8')
    fs.renameSync(temp, file)
    return kept
}
