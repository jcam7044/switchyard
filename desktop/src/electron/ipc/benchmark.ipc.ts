// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { safeHandle } from '@/electron/ipc/safe-handle'
import {
    getBenchmarkState,
    removeBenchmarkResult,
    startBenchmark,
    stopBenchmark
} from '@/electron/benchmark'

export function registerBenchmarkIpc(): void {
    safeHandle('benchmark:get-state', () => getBenchmarkState())
    safeHandle('benchmark:start', (_event, { models, settings }) =>
        startBenchmark(models, settings)
    )
    safeHandle('benchmark:stop', () => stopBenchmark())
    safeHandle('benchmark:remove', (_event, { id }) => removeBenchmarkResult(id))
}
