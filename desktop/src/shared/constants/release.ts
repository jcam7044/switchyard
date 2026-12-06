// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

/**
 * Where Switchyard releases are published. electron-builder writes this into
 * the packaged app's update feed (app-update.yml), and the updater reads the
 * release's latest*.yml files from it. The repository must be public: the
 * updater reads releases without a token.
 */
export const RELEASE_REPOSITORY = { owner: 'jcam7044', repo: 'switchyard' } as const

/** The GitHub release page for a version, where its installers are listed. */
export function releasePageUrl(version: string): string {
    const { owner, repo } = RELEASE_REPOSITORY
    return `https://github.com/${owner}/${repo}/releases/tag/v${encodeURIComponent(version)}`
}

/**
 * Whether the platform can install an update from inside the app. macOS only
 * installs an update into a code-signed app, and Switchyard's macOS builds are
 * unsigned, so on macOS the updater reports a new version and opens its release
 * page instead. Set this to true for macOS once builds are signed and notarized.
 */
export function canInstallUpdatesInApp(platform: string): boolean {
    return platform !== 'darwin'
}
