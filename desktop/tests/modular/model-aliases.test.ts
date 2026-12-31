// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { getModularSupervisor } from '@/electron/service-bridge/modular-supervisor'
import type { ModelAlias } from '@/shared/types/model-aliases'

type Supervisor = ReturnType<typeof getModularSupervisor>

const mocks = vi.hoisted(() => ({
    supervisor: { callProcess: vi.fn<Supervisor['callProcess']>() }
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('@/electron/window', () => ({ createOverviewWindow: vi.fn() }))
vi.mock('@/electron/service-bridge/modular-supervisor', () => ({
    getModularSupervisor: () => mocks.supervisor
}))

import { parseModelAliases } from '@/electron/service-bridge/cluster-json'
import { handleServiceBridgeInvoke } from '@/electron/service-bridge/empty-handlers'
import { useModelAliasesStore } from '@/ui/stores/model-aliases.store'
import { addModel, moveModelUp } from '@/ui/utils/model-alias-draft'

const coder: ModelAlias = { name: 'coder', models: ['qwen', 'nemo'] }
const fast: ModelAlias = { name: 'fast', models: ['nemo'] }

describe('model alias bridge', () => {
    beforeEach(() => {
        mocks.supervisor.callProcess.mockReset()
    })

    it('reads the aliases in the order the service sent them', async () => {
        mocks.supervisor.callProcess.mockResolvedValue({
            aliases: [{ name: 'coder', models: ['qwen', 'nemo'] }]
        })

        await expect(
            handleServiceBridgeInvoke('cluster:get-model-aliases', undefined)
        ).resolves.toEqual([coder])
    })

    it('sends the previous name when an alias is renamed', async () => {
        mocks.supervisor.callProcess.mockResolvedValue({ aliases: [] })

        await handleServiceBridgeInvoke('cluster:set-model-alias', {
            ...coder,
            previousName: 'code'
        })

        expect(mocks.supervisor.callProcess.mock.calls[0]?.slice(0, 3)).toEqual([
            'broker',
            'cluster:set-model-alias',
            { name: 'coder', models: ['qwen', 'nemo'], previousName: 'code' }
        ])
    })

    it('passes on the reason the service refused an alias', async () => {
        mocks.supervisor.callProcess.mockRejectedValue(new Error('already in use'))

        await expect(handleServiceBridgeInvoke('cluster:set-model-alias', coder)).rejects.toThrow(
            'already in use'
        )
    })

    it('skips an alias without a name', () => {
        expect(parseModelAliases({ aliases: [{ models: ['qwen'] }, null] })).toEqual([])
    })
})

describe('model alias store', () => {
    it('keeps a change that arrives while the first list is loading', async () => {
        let publish: (aliases: ModelAlias[]) => void = () => undefined
        let finishRead: (aliases: ModelAlias[]) => void = () => undefined
        vi.stubGlobal('window', {
            pairApi: {
                modelAliases: {
                    getAll: () =>
                        new Promise<ModelAlias[]>(resolve => {
                            finishRead = resolve
                        }),
                    onChanged: (callback: (aliases: ModelAlias[]) => void) => {
                        publish = callback
                        return () => undefined
                    }
                }
            }
        })

        const loading = useModelAliasesStore.getState().initialize()
        publish([coder, fast])
        finishRead([coder])
        await loading

        expect(useModelAliasesStore.getState().aliases).toEqual([coder, fast])
        vi.unstubAllGlobals()
    })
})

describe('model alias draft', () => {
    it('adds a model once, without surrounding spaces', () => {
        expect(addModel(['qwen'], ' nemo ')).toEqual(['qwen', 'nemo'])
        expect(addModel(['qwen'], 'qwen')).toEqual(['qwen'])
        expect(addModel(['qwen'], '  ')).toEqual(['qwen'])
    })

    it('moves a model ahead of the one before it', () => {
        expect(moveModelUp(['a', 'b', 'c'], 2)).toEqual(['a', 'c', 'b'])
        expect(moveModelUp(['a', 'b'], 0)).toEqual(['a', 'b'])
    })
})
