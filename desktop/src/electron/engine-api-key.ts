// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import fs from 'fs'
import path from 'path'

/**
 * The API key a user-run engine's server requires, stored beside the engine's
 * start and stop scripts at `<userData>/engine-bin/<engine>/api-key`.
 *
 * The Go services read the same file (services/shared/enginekey) and add the
 * key to every request they send this machine's server. It is never sent to
 * the renderer or to another node: the UI learns only whether a key is set.
 */

/** Engines whose server may require a key. Only user-run servers qualify. */
export const ENGINES_WITH_API_KEY = ['openai'] as const
export type EngineWithApiKey = (typeof ENGINES_WITH_API_KEY)[number]

/** Matches maxKeyBytes in services/shared/enginekey. */
const MAX_KEY_LENGTH = 4096

const KEY_FILE_NAME = 'api-key'

export function isEngineWithApiKey(engine: string): engine is EngineWithApiKey {
    return ENGINES_WITH_API_KEY.some(name => name === engine)
}

export function engineApiKeyPath(userDataDir: string, engine: EngineWithApiKey): string {
    return path.join(userDataDir, 'engine-bin', engine, KEY_FILE_NAME)
}

/** Whether a key is saved for the engine. Never returns the key itself. */
export function hasEngineApiKey(userDataDir: string, engine: EngineWithApiKey): boolean {
    try {
        return fs.readFileSync(engineApiKeyPath(userDataDir, engine), 'utf8').trim() !== ''
    } catch {
        return false
    }
}

/**
 * Save the key with owner-only permissions. Surrounding whitespace is dropped,
 * as from a pasted key; an empty key, a line break or an oversized key is
 * refused, since none can be sent as a header value.
 */
export function saveEngineApiKey(userDataDir: string, engine: EngineWithApiKey, key: string): void {
    const trimmed = key.trim()
    if (trimmed === '') throw new Error('Enter the API key your server requires.')
    if (/[\r\n]/.test(trimmed)) throw new Error('An API key cannot contain a line break.')
    if (trimmed.length > MAX_KEY_LENGTH)
        throw new Error(`An API key cannot be longer than ${MAX_KEY_LENGTH} characters.`)
    const file = engineApiKeyPath(userDataDir, engine)
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    // Write a sibling and rename it over the key so a reader never sees a
    // half-written key, then tighten the mode in case the file already existed.
    const temp = `${file}.tmp`
    fs.writeFileSync(temp, trimmed, { mode: 0o600 })
    fs.chmodSync(temp, 0o600)
    fs.renameSync(temp, file)
}

/** Remove the saved key, so requests go to the server without one. */
export function clearEngineApiKey(userDataDir: string, engine: EngineWithApiKey): void {
    fs.rmSync(engineApiKeyPath(userDataDir, engine), { force: true })
}
