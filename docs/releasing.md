<!--
SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
SPDX-License-Identifier: Apache-2.0
-->

# Releasing Switchyard

A release is a GitHub release on
[jcam7044/switchyard](https://github.com/jcam7044/switchyard/releases) holding the
installers and the `latest*.yml` files the in-app updater reads. GitHub Actions
builds it from a version tag; you review the draft and publish it.

The updater reads releases without a token, so the repository must be public
and GitHub Actions enabled for it.

## Cut a release

1. Set the version in `desktop/`, then commit and push it to `main`:

   ```bash
   npm --prefix desktop version 1.2.1 --no-git-tag-version
   git commit -s -am "Release 1.2.1"
   git push origin main
   ```

   Each release needs a higher version than the last: the updater offers only a
   newer version.

2. Tag that commit and push the tag:

   ```bash
   git tag v1.2.1
   git push origin v1.2.1
   ```

   The **Release** workflow checks that the tag matches `desktop/package.json`,
   builds Linux and Windows installers for x64 and arm64 and a macOS installer
   for Apple Silicon, and creates a **draft** release with them and with release
   notes generated from the merged pull requests.

3. Open the draft on the releases page, check the notes and the files, and
   select **Publish release**. Installed copies find the update at their next
   check: at startup, every six hours, or from **Settings → Service → Check for
   updates**.

A draft is invisible to the updater, so a broken build can be deleted before
anyone is offered it. Once published, fix a bad release by publishing a newer
version rather than deleting it.

## What each platform does

| Platform       | Update                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Linux (`.deb`) | Downloads in the app and asks for an administrator password to install.                                                                                                  |
| Windows        | Downloads and installs in the app. The installer is unsigned, so Windows SmartScreen warns on a first install.                                                           |
| macOS          | The app reports the new version and **Open download page** opens the release; replace the app with the new `.dmg` by hand. In-app updates need a Developer ID signature. |

Only one build per platform can publish the updater's file for that platform,
so the feed carries Linux x64 and arm64, Windows x64 and Apple Silicon macOS.
Windows on Arm installs the x64 update.

Version 1.2.0 was the last with an installer for Intel Macs. A copy of it on an
Intel Mac may still report newer versions, but they do not run there.

## Installs that predate the update feed

Builds made before version 1.2.0 have no update feed and never see a release.
Install 1.2.0 or later on those machines by hand once; later releases then
arrive through the updater.

## Signing

Releases use no signing certificate. Windows installers are unsigned. The macOS
app is signed ad hoc, which needs no Apple account: it makes the app's signature
valid, so macOS does not report a download as damaged, but it does not identify
the developer. Users must still allow the app once under **System Settings →
Privacy & Security → Open Anyway**, and may have to again for each new version.
The build fails if the app's signature is invalid.

The privileged firewall helper does not work in these builds, because it accepts
only Developer ID signatures from the team set in
`desktop/native/Shared/HelperProtocol.swift`.

A certificate removes the Windows SmartScreen warning and the macOS approval
step, and is required for in-app updates on macOS. To add one later:

- **macOS:** join the Apple Developer Program, add the Developer ID certificate
  and notarization credentials as repository secrets, and sign and notarize in
  the release workflow with the hardened runtime on (`identity` and
  `hardenedRuntime` in `desktop/electron-builder.config.ts`). Set
  `teamIdentifier` in `HelperProtocol.swift` to your own Team ID, and make
  `canInstallUpdatesInApp` in `desktop/src/shared/constants/release.ts` return
  true for macOS.
- **Windows:** use a code-signing certificate or Azure Trusted Signing in the
  Windows build steps.
