// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import type { EngineModels, ModelItem } from '@/shared/types/engines'
import { servedModelNames } from '@/ui/utils/served-model-names'

function model(name: string): ModelItem {
    return {
        name,
        size: 0,
        downloaded: true,
        status: 'idle',
        parameterSize: '',
        quantization: '',
        family: '',
        digest: '',
        sizeVram: null,
        expiresAt: null,
        expiry: '10m',
        capabilities: []
    }
}

function openaiModels(...names: string[]): EngineModels {
    return {
        engineType: 'openai',
        nodeId: 'node-a',
        models: names.map(model),
        inventoryKnown: true
    }
}

describe('servedModelNames', () => {
    it('lists every model a running server reports, with IDs unchanged', () => {
        const models = openaiModels('org/Model-A-GGUF', 'model-b')

        expect(servedModelNames('running', models)).toEqual(['org/Model-A-GGUF', 'model-b'])
    })

    it('lists a model once when the server repeats its ID', () => {
        const models = openaiModels('model-a', 'model-a')

        expect(servedModelNames('running', models)).toEqual(['model-a'])
    })

    it('lists nothing for a stopped server that still has a known model list', () => {
        expect(servedModelNames('stopped', openaiModels('model-a'))).toEqual([])
    })

    it('lists nothing before the model list arrives', () => {
        expect(servedModelNames('running', undefined)).toEqual([])
    })
})
