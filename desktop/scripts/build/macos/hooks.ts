// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AfterPackContext, BuildResult } from 'electron-builder'

function findAppBundle(appOutDir: string): string {
    const entries = readdirSync(appOutDir, { withFileTypes: true })
    const app = entries.find(e => e.isDirectory() && e.name.endsWith('.app'))
    if (!app) {
        throw new Error(`No .app bundle found in ${appOutDir}`)
    }
    return join(appOutDir, app.name)
}

/**
 * extraResources directories holding loose Go binaries. One: `cli-bin` carries
 * the services workers, `nvpair-tui`, and the Inference Demo's
 * `inference-dispatcher`.
 */
const GO_BINARY_RESOURCE_DIRS = ['cli-bin']

/**
 * The `.dmg` has no installer step (unlike the old `.pkg` postinstall that ran
 * `chmod a+rx` as root), so the bundled Go subprocess binaries must carry exec
 * bits in the shipped bundle. The build scripts already chmod them, but we
 * re-assert it here so a copy that dropped the mode bit can never produce a
 * non-executable binary in a release.
 */
function ensureGoBinaryExecBits(appPath: string): void {
    for (const dirName of GO_BINARY_RESOURCE_DIRS) {
        const dir = join(appPath, 'Contents/Resources', dirName)
        if (!existsSync(dir)) continue
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (!entry.isFile() || entry.name.includes('.')) continue
            chmodSync(join(dir, entry.name), 0o755)
        }
    }
}

/** The Swift helpers in Contents/MacOS. Each file name is its signing identifier. */
const HELPER_BINARIES = ['io.github.jcam7044.switchyard.helper', 'nvpair-helper-ctl']

/**
 * electron-builder signs the main executable before the helpers beside it, and
 * codesign refuses to sign it while a neighbor is unsigned. The compiler signs
 * only the helpers' arm64 half, so sign both halves first. electron-builder
 * signs them again in its own pass.
 */
function signHelperBinaries(appPath: string): void {
    for (const name of HELPER_BINARIES) {
        execFileSync(
            '/usr/bin/codesign',
            ['--force', '--sign', '-', '--identifier', name, join(appPath, 'Contents/MacOS', name)],
            { stdio: 'inherit' }
        )
    }
}

/** App bundles packed by this run, for the signature check once it finishes. */
const packedApps: string[] = []

// Runs before electron-builder signs the bundle, so changes made here are sealed.
export async function macAfterPack(context: AfterPackContext): Promise<void> {
    if (context.electronPlatformName !== 'darwin') return
    const appPath = findAppBundle(context.appOutDir)
    ensureGoBinaryExecBits(appPath)
    signHelperBinaries(appPath)
    packedApps.push(appPath)
}

/**
 * Fail the build when a bundle's signature is invalid: macOS reports such an app
 * as damaged once it has been downloaded. This is not an `afterSign` hook because
 * electron-builder skips that hook when it skips signing, which is the failure
 * this check exists to catch.
 */
export async function macAfterAllArtifactBuild(buildResult: BuildResult): Promise<string[]> {
    for (const appPath of packedApps) {
        execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath], {
            stdio: 'inherit'
        })
    }
    return buildResult.artifactPaths
}
