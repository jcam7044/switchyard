// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import fs from 'fs'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
    clearEngineApiKey,
    engineApiKeyPath,
    hasEngineApiKey,
    isEngineWithApiKey,
    saveEngineApiKey
} from '@/electron/engine-api-key'
import { trackTmpDir, untrackTmpDir } from '../fixtures/isolation'
import os from 'os'

describe('engine API key', () => {
    let dir = ''
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-test-'))
        trackTmpDir(dir)
    })
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true })
        untrackTmpDir(dir)
    })

    it('stores the key where the Go services read it, owner-only', () => {
        saveEngineApiKey(dir, 'openai', '  sk-home-lab\n')

        const file = engineApiKeyPath(dir, 'openai')
        expect(file.endsWith(path.join('engine-bin', 'openai', 'api-key'))).toBe(true)
        expect(fs.readFileSync(file, 'utf8')).toBe('sk-home-lab')
        if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
        expect(hasEngineApiKey(dir, 'openai')).toBe(true)
    })

    it('reports no key until one is saved, and again after it is removed', () => {
        expect(hasEngineApiKey(dir, 'openai')).toBe(false)

        saveEngineApiKey(dir, 'openai', 'sk-home-lab')
        clearEngineApiKey(dir, 'openai')

        expect(hasEngineApiKey(dir, 'openai')).toBe(false)
        expect(() => clearEngineApiKey(dir, 'openai')).not.toThrow()
    })

    it('replaces a saved key and tightens a loose file mode', () => {
        saveEngineApiKey(dir, 'openai', 'old-key')
        fs.chmodSync(engineApiKeyPath(dir, 'openai'), 0o644)

        saveEngineApiKey(dir, 'openai', 'new-key')

        const file = engineApiKeyPath(dir, 'openai')
        expect(fs.readFileSync(file, 'utf8')).toBe('new-key')
        if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    })

    it('refuses what cannot be sent as a header value', () => {
        expect(() => saveEngineApiKey(dir, 'openai', '   ')).toThrow()
        expect(() => saveEngineApiKey(dir, 'openai', 'first\nsecond')).toThrow()
        expect(() => saveEngineApiKey(dir, 'openai', 'k'.repeat(4097))).toThrow()
        expect(hasEngineApiKey(dir, 'openai')).toBe(false)
    })

    it('applies only to user-run servers', () => {
        expect(isEngineWithApiKey('openai')).toBe(true)
        expect(isEngineWithApiKey('ollama')).toBe(false)
        expect(isEngineWithApiKey('../openai')).toBe(false)
    })
})
