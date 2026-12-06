// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    canInstallUpdatesInApp,
    RELEASE_REPOSITORY,
    releasePageUrl
} from '@/shared/constants/release'

const autoUpdater = Object.assign(new EventEmitter(), {
    logger: null as unknown,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async () => undefined),
    quitAndInstall: vi.fn()
})

vi.mock('electron', () => ({
    app: { isPackaged: true },
    BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('electron-updater', () => ({ default: { autoUpdater } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/electron/connector', () => ({ destroyConnector: vi.fn() }))
vi.mock('@/electron/updater/update-notification', () => ({ notifyUpdateAvailable: vi.fn() }))
vi.mock('@/electron/updater/pending-update-store', () => ({
    clearPendingUpdate: vi.fn(),
    readPendingUpdateVersion: () => null,
    writePendingUpdateVersion: vi.fn()
}))
vi.mock('@/electron/open-external', () => ({ openExternalSafe: vi.fn() }))

const realPlatform = process.platform

async function updaterOn(platform: NodeJS.Platform) {
    Object.defineProperty(process, 'platform', { value: platform })
    vi.resetModules()
    const updater = await import('@/electron/updater/index')
    const { openExternalSafe } = await import('@/electron/open-external')
    updater.initializeUpdater()
    return { updater, openExternalSafe: vi.mocked(openExternalSafe) }
}

beforeEach(() => {
    vi.useFakeTimers()
    autoUpdater.removeAllListeners()
    autoUpdater.downloadUpdate.mockClear()
})

afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    vi.useRealTimers()
})

describe('release feed', () => {
    it('points at the Switchyard repository', () => {
        expect(RELEASE_REPOSITORY).toEqual({ owner: 'jcam7044', repo: 'switchyard' })
        expect(releasePageUrl('1.2.0')).toBe(
            'https://github.com/jcam7044/switchyard/releases/tag/v1.2.0'
        )
    })

    it('installs in the app everywhere but unsigned macOS', () => {
        expect(canInstallUpdatesInApp('linux')).toBe(true)
        expect(canInstallUpdatesInApp('win32')).toBe(true)
        expect(canInstallUpdatesInApp('darwin')).toBe(false)
    })
})

describe('application updater', () => {
    it('on macOS offers the release page instead of downloading', async () => {
        const { updater, openExternalSafe } = await updaterOn('darwin')

        autoUpdater.emit('update-available', { version: '1.2.1' })

        expect(updater.getUpdateStatus()).toMatchObject({
            phase: 'available',
            latestVersion: '1.2.1',
            manualDownloadUrl: 'https://github.com/jcam7044/switchyard/releases/tag/v1.2.1'
        })
        await updater.downloadUpdate()
        expect(openExternalSafe).toHaveBeenCalledWith(
            'https://github.com/jcam7044/switchyard/releases/tag/v1.2.1'
        )
        expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('on Linux downloads the update in the app', async () => {
        const { updater, openExternalSafe } = await updaterOn('linux')

        autoUpdater.emit('update-available', { version: '1.2.1' })

        expect(updater.getUpdateStatus().manualDownloadUrl).toBeNull()
        await updater.downloadUpdate()
        expect(autoUpdater.downloadUpdate).toHaveBeenCalledOnce()
        expect(openExternalSafe).not.toHaveBeenCalled()
    })
})
