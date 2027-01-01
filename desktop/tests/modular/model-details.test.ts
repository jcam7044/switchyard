// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('@/electron/window', () => ({ createOverviewWindow: vi.fn() }))

import { getModularBridgeState } from '@/electron/service-bridge/modular-state'
import { combineModelDetails, modelDetailLabels } from '@/ui/utils/model-details'

describe('modelDetailLabels', () => {
    it('shows each detail the server reported', () => {
        expect(
            modelDetailLabels({ contextLength: 262_144, imageInput: true, loaded: true })
        ).toEqual(['256K context', 'Images', 'Loaded'])
        expect(modelDetailLabels({ imageInput: false, loaded: false })).toEqual([
            'Text only',
            'Not loaded'
        ])
    })

    it('shows nothing for details the server left out', () => {
        expect(modelDetailLabels({})).toEqual([])
        expect(modelDetailLabels(undefined)).toEqual([])
    })

    it.each([
        [512, '512 context'],
        [8192, '8K context'],
        [128_000, '128K context'],
        [131_072, '128K context'],
        [1_000_000, '1M context'],
        [1_048_576, '1M context'],
        [1_572_864, '1.5M context']
    ])('writes %i tokens as %s', (contextLength, label) => {
        expect(modelDetailLabels({ contextLength })).toEqual([label])
    })
})

describe('combineModelDetails', () => {
    it('keeps what holds whichever node answers', () => {
        expect(
            combineModelDetails(
                { contextLength: 8192, imageInput: true, loaded: false },
                { contextLength: 4096, imageInput: false, loaded: true }
            )
        ).toEqual({ contextLength: 4096, imageInput: false, loaded: true })
    })

    it('does not count a node that reported nothing', () => {
        const reported = { contextLength: 8192, imageInput: true, loaded: true }
        expect(combineModelDetails(reported, {})).toEqual(reported)
    })
})

describe('model details from the broker', () => {
    function publish(nodeId: string, loaded: boolean): void {
        getModularBridgeState().handleNotification({
            source: 'broker',
            method: 'discovery:nodes-changed',
            params: {
                nodes: [
                    {
                        hostUuid: nodeId,
                        name: nodeId,
                        ipAddress: '192.0.2.10',
                        port: 14318,
                        models: ['model-a', 'model-b'],
                        modelsByEngine: { openai: ['model-a', 'model-b'] },
                        detailsByEngine: {
                            openai: { 'model-a': { contextLength: 8192, imageInput: true, loaded } }
                        }
                    }
                ]
            }
        })
    }

    function details(nodeId: string) {
        return getModularBridgeState()
            .getEngineInitialState()
            .models.find(entry => entry.nodeId === nodeId && entry.engineType === 'openai')
            ?.models.map(model => model.details)
    }

    it('attaches them to the model they describe', () => {
        publish('details-peer', true)

        expect(details('details-peer')).toEqual([
            { contextLength: 8192, imageInput: true, loaded: true },
            undefined
        ])
    })

    it('follows a model being unloaded while the list stays the same', () => {
        publish('details-peer', true)
        publish('details-peer', false)

        expect(details('details-peer')?.[0]?.loaded).toBe(false)
    })

    it('keeps them on this machine after its model list is read again', () => {
        const state = getModularBridgeState()
        state.setSelfId('details-self')
        state.applyEngineManagerStatus({
            engine: 'openai',
            installed: true,
            running: true,
            healthy: true
        })
        publish('details-self', true)

        state.setLocalEngineModels('openai', ['model-a'])
        expect(details('details-self')?.[0]?.contextLength).toBe(8192)

        state.applyLocalModelSnapshot({
            models: { detailsByEngine: { openai: { 'model-a': { contextLength: 4096 } } } }
        })
        expect(details('details-self')).toEqual([{ contextLength: 4096 }])
    })
})
