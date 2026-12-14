# Batch 07 — Linux Installer & Final Release

Date: 2026-12-14
Version: 0.1.0
Status: Local release candidate; acceptance pending.

## Completed

- Reusable AMD64 Debian packaging script.
- Pinned Electron 45.4.1 runtime.
- Local Remotion and HyperFrames dependencies.
- Desktop launcher and application menu entry.
- SHA256 release checksum.
- Explicit build asset allowlist.
- Exclusion of local media-live directory.
- Release and temporary staging Git ignore rules.
- Chromium sandbox permissions preserved.
- Broken Electron development symlinks removed.
- Package dependency simulation passed.
- Required package files verified.
- 200 bundled fonts and matching license files.
- Preliminary Git history secret scan:
  1326 text blobs checked, zero pattern matches.

## Automated verification

- TypeScript: PASS
- ESLint: PASS
- Tests: 233 total, 229 passed, 0 failed, 4 skipped.
- Production build: PASS
- Debian package build: PASS
- SHA256 verification: PASS
- Git diff validation: PASS

## Release artifact

release/y4-video-studio_0.1.0_amd64.deb

Approximate download size: 307 MiB.
Approximate installed size: 880 MiB.

## Build instructions

From the project directory:

    npm run build
    npm run package:linux

Verify:

    cd release
    sha256sum -c y4-video-studio_0.1.0_amd64.deb.sha256

## Installation

Back up the existing workspace before installation.
Close the development application.

    sudo apt install ./release/y4-video-studio_0.1.0_amd64.deb

Launch from the desktop application menu or:

    y4-video-studio

Do not run the application as root.

## Upgrade

Back up the workspace and close the application.
Install the verified replacement Debian package.
Confirm database migrations and approved assets survive.

Actual upgrade acceptance remains pending.

## Removal

    sudo apt remove y4-video-studio

The package does not intentionally remove user workspaces.
Verify data retention during acceptance testing.

## External dependencies

- FFmpeg and FFprobe.
- Python 3 and applicable typography dependencies.
- Compatible sandboxed Chrome.
- Edge TTS on PATH for the optional online voice.
- Optional providers require separate authorization.

## Remaining acceptance

- Installed application startup and clean installation.
- Existing workspace compatibility and migration.
- Phase 6.1 fixture upgrade and recovery.
- Complete production workflow in both orientations.
- Full 60-second 1080p masters and resource measurements.
- Advanced Flow and Video Analyzer manual verification.
- Four skipped website recording tests.
- Backup, restore, cancellation and restart verification.
- Remaining Batch 01-06 acceptance requirements.
- Safe cache accounting and cleanup requirements.
- Live provider eligibility and policy checks.
- Package dependency minimization.
- Application-specific icon.
- Full redistribution license review.
- Remotion licensing eligibility.
- LGPL/libvips redistribution obligations.
- Broader secret and personal-data review.
- Private GitHub repository and eventual approved release.

No public distribution until licensing and acceptance gates pass.
No automatic paid generation or publication authorization.

## Cost

Strict Free Mode.
No paid APIs, real Flow credits, Codex or Goose used
during this packaging batch.
