// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import type { EngineProcessStatus } from '@/shared/types/engines'
import { isEngineShownOnCard } from '@/ui/utils/get-engines-for-node'

function ollamaShown(processStatus: EngineProcessStatus, commandPending = false): boolean {
    return isEngineShownOnCard({ engineType: 'ollama', processStatus }, commandPending)
}

describe('isEngineShownOnCard', () => {
    it.each(['stopped', 'not-installed', 'initializing'] as const)(
        'hides an engine that is %s',
        processStatus => {
            expect(ollamaShown(processStatus)).toBe(false)
        }
    )

    it.each([
        'running',
        'awaiting-model',
        'starting',
        'stopping',
        'installing',
        'uninstalling'
    ] as const)('shows an engine that is %s', processStatus => {
        expect(ollamaShown(processStatus)).toBe(true)
    })

    it('shows a stopped engine as soon as it is told to start', () => {
        expect(ollamaShown('stopped', true)).toBe(true)
    })

    it('always shows the OpenAI-compatible engine once its state is known', () => {
        const shown = (processStatus: EngineProcessStatus): boolean =>
            isEngineShownOnCard({ engineType: 'openai', processStatus }, false)

        expect(shown('not-installed')).toBe(true)
        expect(shown('stopped')).toBe(true)
        expect(shown('initializing')).toBe(false)
    })
})
