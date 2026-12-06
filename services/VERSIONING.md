<!--
SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
SPDX-License-Identifier: Apache-2.0
-->

# Versioning

`services/versions.json` is the single source of truth for service version
numbers. Build scripts read it and stamp every binary at build time via Go's
`-ldflags "-X main.Version=..."`. Nothing else hardcodes a component version.

```
services/versions.json
├── services           # the services suite as a whole
└── components.*       # per-binary versions (independent SemVer)
```

Do not add or edit `services/changelog.md`.

## Three numbers, three jobs

| Number | Lives in | Stamps | Bumped |
| ------ | -------- | ------ | ------ |
| release | `desktop/package.json` `version` | The app users install, the update feed, the GitHub release tag | By the maintainer when cutting a release; see [Releasing](../docs/releasing.md) |
| `services` | `services/versions.json` | The standalone services installer and Go `main.Version` | By the maintainer, from the impact described in the pull request |
| `components.*` | `services/versions.json` | Each binary's own `--version` | By the maintainer, from the impact described in the pull request |

Only the last two carry SemVer meaning a human has to judge. The release version is a counter: it answers "which build is
this?", not "how compatible is it?".

Set the release version with `npm version <version> --no-git-tag-version` in
`desktop/`, which also moves the two copies in `desktop/package-lock.json`. The
release tag must match it: see [Releasing](../docs/releasing.md).

The release version and `services` are **not** held equal, and no attempt is
made to align them. They version different artifacts.

## Bumping rules (SemVer meaning)

We follow [SemVer](https://semver.org/) (`MAJOR.MINOR.PATCH`).

### Component versions (`components.*`)

| Change | Component bump |
| ------ | -------------- |
| Source-only formatting, comments, dead-code removal — byte-identical compiled output | none |
| Bug fix, internal refactor, log message | PATCH |
| New feature visible over IPC/HTTP, additive | MINOR |
| Breaking IPC/HTTP change (rename, removal) | MAJOR |

Ask: would a user reading `--version` learn something useful? If not, leave it
`none`.

### Services suite version (`services`)

| Change | `services` bump |
| ------ | --------------- |
| No release | none |
| Only PATCH-level component bumps | PATCH |
| At least one MINOR component bump, or user-visible change | MINOR |
| At least one MAJOR component bump, or breaking UX/data change | MAJOR |

`services` must be at least as severe as the highest component bump; CI rejects
a block where it is not.

## Declaring a version change

Describe in your pull request which components your change affects and whether
each is a patch, minor or major change, using the tables above. The maintainer
updates `services/versions.json` and `CHANGELOG.md` when cutting a release; do
not edit them by hand.

## Verifying

Every binary supports `--version`:

```powershell
.\build\bin\nvpair-proxy.exe --version
```

```bash
./build/bin/nvpair-proxy --version
```

A binary built outside `build.bat` / `build.sh` reports `dev` by design.
