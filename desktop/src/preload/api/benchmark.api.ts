// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { ipcRenderer } from 'electron'
import { invokeAndUnwrap } from '@/preload/api/unwrap'
import type { BenchmarkSettings, BenchmarkState } from '@/shared/types/benchmark'

export interface IBenchmarkApi {
    getState(): Promise<BenchmarkState>
    /** Rejects if a benchmark is already running or the endpoint is not ready. */
    start(models: string[], settings: BenchmarkSettings): Promise<BenchmarkState>
    /** Cancels the requests in progress. */
    stop(): Promise<BenchmarkState>
    remove(id: string): Promise<BenchmarkState>
    onStateChanged(callback: (state: BenchmarkState) => void): () => void
}

export const benchmarkApi: IBenchmarkApi = {
    getState: () => invokeAndUnwrap<BenchmarkState>(ipcRenderer.invoke('benchmark:get-state')),
    start: (models, settings) =>
        invokeAndUnwrap<BenchmarkState>(
            ipcRenderer.invoke('benchmark:start', { models, settings })
        ),
    stop: () => invokeAndUnwrap<BenchmarkState>(ipcRenderer.invoke('benchmark:stop')),
    remove: id => invokeAndUnwrap<BenchmarkState>(ipcRenderer.invoke('benchmark:remove', { id })),
    onStateChanged: callback => {
        const handler = (_event: Electron.IpcRendererEvent, state: BenchmarkState) =>
            callback(state)
        ipcRenderer.on('benchmark:state', handler)
        return () => ipcRenderer.removeListener('benchmark:state', handler)
    }
}
