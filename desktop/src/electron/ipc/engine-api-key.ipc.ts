// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { app } from 'electron'
import { safeHandle } from '@/electron/ipc/safe-handle'
import {
    clearEngineApiKey,
    type EngineWithApiKey,
    hasEngineApiKey,
    isEngineWithApiKey,
    saveEngineApiKey
} from '@/electron/engine-api-key'

function engineWithApiKey(engine: unknown): EngineWithApiKey {
    if (typeof engine !== 'string' || !isEngineWithApiKey(engine)) {
        throw new Error('This engine does not take an API key')
    }
    return engine
}

export function registerEngineApiKeyIpc(): void {
    safeHandle('engine-key:status', (_event, engine) =>
        hasEngineApiKey(app.getPath('userData'), engineWithApiKey(engine))
    )
    safeHandle('engine-key:save', (_event, { engine, key }) => {
        if (typeof key !== 'string') throw new Error('An API key must be text')
        saveEngineApiKey(app.getPath('userData'), engineWithApiKey(engine), key)
    })
    safeHandle('engine-key:clear', (_event, engine) => {
        clearEngineApiKey(app.getPath('userData'), engineWithApiKey(engine))
    })
}
