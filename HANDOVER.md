# Y4 Video Studio handover

Development paused on 2026-11-28 at source commit `a2aba713b1eff162819fd3ce76d7c3dd754abb96` on `master`. The documentation checkpoint records the recovery drill and pause. The offline bundle preserves the exact source commit listed above. Further commits, feature work, pushes, provider operations, and publication require explicit owner authorization. Unified AI Studio is a separate project and must use its own repository, application profile, credentials and backups.

## Resume boundary

1. Read [AGENTS.md](AGENTS.md), [MASTER_SPEC.md](MASTER_SPEC.md), [ROADMAP.md](ROADMAP.md), and the relevant phase progress files. The updated roadmap opening is the status summary. The remaining phase requirements and acceptance tests continue to apply.
2. Confirm the checkout commit and verify the backup manifest. Start with staged recovery and local, fixture-based verification. The production path, project history, approval gates, original assets and branding are preservation requirements.
3. Ask the owner to authorize a named phase and scope before implementation. The pause does not authorize Phase 7 rework, Phase 11B rollout, or Phase 12. Phase 11B remains planned. The master specification retains manual publication as the baseline. The existing YouTube queue remains approval-gated. Resolve that scope boundary with the owner before publishing changes.

## Architecture and invariants

- [Electron main](src/main/index.ts) owns filesystem access, subprocesses, provider calls, credentials, IPC validation and constrained media protocols. [Preload](src/preload.ts) exposes typed allowlisted calls to the sandboxed React/TypeScript renderer. Keep context isolation, disabled renderer Node integration, and CSP.
- [Studio SQLite](src/main/database.ts) is schema 23 with WAL and foreign keys. Keep version history and additive migrations. Store private owner analytics separately, honor the 28-day cache and access rules, and keep it out of ordinary app restores and AI input. OS-backed provider credentials stay on the original machine. Use owner reauthorization on another machine.
- Core entry points include [Create Content](src/renderer/project-workspace.tsx), the [Director](src/main/director/service.ts), the [timeline](src/main/timeline/service.ts), [design](src/main/design), [export](src/main/export), [publishing](src/main/publishing), [operations](src/main/operations), and [growth](src/main/growth). The app uses pinned npm dependencies, Remotion, HyperFrames, FFmpeg and Chromium/Playwright. Keep the conservative CPU-first budget and single active render default.
- Preserve the original Y4 logo, white background, Sky Blue `#38BDF8`, Light Blue `#E0F2FE`, and the exact “Follow Me” visual outro from second 58 through 60. Preserve 30 FPS and 1,800 frames in each H.264/AAC master, 1080×1920 portrait and 1920×1080 landscape, with shared approved narration and cut timing. Require the narration audio to finish by second 58. Keep the four manual destination packages and original footage provenance.
- Strict Free Mode, owner-selected provider and explicit request consent remain required. Preserve exact-revision fact, rights, narration, design, orientation review, export and publishing approvals. Retain superseded versions and original audio. Gemini Charon remains the preferred tested voice and Muuse remains the explicit fallback. No automatic paid activation.

## Implementation and open work

- Phases 1–6.1 and the Phase 7A/7B.1 core workflows are available. The local Somali production path includes source import, cited research, reviewed scripts, Charon and Muuse voices, licensed media and public capture, Flow browser handoff, edit timeline and previews.
- Phase 7B.2 local proposals and a subset of automatic operations are implemented. Shot-specific footage selection and placement, overlay tooling and full orchestration remain incomplete. Phase 7B.3 registers 1,000 templates across the two engines. Later recipe analysis found 462 distinct Remotion and 467 distinct HyperFrames signatures after removing labels and categories. The requirement remains **1,000 genuinely distinct templates**. Opening proofs and representative typography evidence do not cover every full-duration render. See [Gallery progress](PHASE_7B3_PROGRESS.md) and [Typography progress](PHASE_7C_PROGRESS.md).
- Phase 8 has Director plans, draft preparation, automated technical checks and both orientation reviews. Batch 04B assisted Deep Research and revision-bound claim review are implemented and verified. Richer timestamped video analysis and full gated orchestration remain open. Phase 9 delivers two masters and four manual packages. Phase 10 provides local encrypted archives, Drive transfer and staged restore, subscription and quota ledgers, and provider controls. Additional operational acceptance and target-device testing remain open. See [Director](PHASE_8_PROGRESS.md), [Export](PHASE_9_PROGRESS.md) and [Operations](PHASE_10_PROGRESS.md) progress.
- Phase 11 includes local analytics imports, growth tools, reporting, and unified owner analytics. Prior records describe owner-confirmed live reads from YouTube, Facebook and Instagram, and TikTok Sandbox authorization; TikTok production remains pending in the available record. This checkpoint made no live capability checks. Meta token expiry can require owner reconnection. Retention, reporting windows, long-history coverage, revenue and additional provider fields remain conditional or open.
- Phase 11B Automatic Publishing and Scheduling retains its roadmap requirements. There is a distinct authorized YouTube queue with local scheduling and restart review. Live upload/scheduling, processing-status tracking, eligible TikTok and Meta publishing routes, native scheduling, and multi-platform handling remain open. Keep read-only analytics grants separate. The progress file records an unpublished disclosure-site commit `b007f329e28d70a1efdeb163512e9f1229d09f4d`. The recorded temporary checkout was absent, so locate an independent copy before promising recovery or deployment. See [Phase 11 progress](PHASE_11_PROGRESS.md) and [TikTok review](TIKTOK_APP_REVIEW.md).
- Phase 12 remains pending for the Kali x86_64 installer, clean install and upgrade, hardware profiling, full-duration typography and release sign-off. The prior audit estimated 85% implementation across roadmap units. This checkpoint adds recovery evidence, with no feature credit.

## Backup set and recovery

The private local directory is `.y4-checkpoint-20261128/` under the original checkout. The root manifest and `SHA256SUMS` identify the artifacts and evidence. Keep the unlock passphrase in the owner's password manager. The hidden local prompt supplied it only to the encryption and decryption processes. Copy the sealed artifacts and checksums together to authorized offline storage and confirm the passphrase is independently retrievable. No off-device copy or verification was performed here.

- `y4-source-a2aba71.bundle` holds every source ref and complete history. Run `git bundle verify /absolute/path/y4-source-a2aba71.bundle` from a Git repository, clone the bundle into a new directory, run `git fsck --full`, and verify HEAD. The handover and updated roadmap are also in the checkpoint's `documentation/` directory.
- `y4-studio-portable.y4archive` uses Y4's scrypt and AES-256-GCM encryption. Use **Drive & Backups → Restore local backup**, choose a new staging location and enter the passphrase locally. Use **Open restored workspace** for review. The app validates the archive and asset hashes, checks SQLite, rewrites delivery paths, and clears selected approval fingerprints, operational settings and provider confirmations. Recheck the current exports, thumbnails, and approvals before new delivery.
- `y4-project-supplement.tar.gpg` holds the unreset studio SQLite snapshot, originals and sidecars, profile assets, both dated export folders, the four packages and package master copies, a Drive-spool copy, and the previous Y4 archive. Its internal `inventory.json` records original locations and hashes. The supplement is intended for isolated file recovery or inspection. Its database preserves original paths and settings, so review or relocate references in staging before any application launch. Never overwrite the live profile with this snapshot. The GPG archive can be decrypted interactively into a private staging directory with `gpg --output supplement.tar --decrypt y4-project-supplement.tar.gpg`; inspect the listing before extracting.
- `y4-owner-analytics.sqlite.gpg` is an owner-only encrypted snapshot kept outside the portable Studio archive and supplement. Review account authorization and provider retention rules before any reuse. It is for controlled recovery inspection, with no automatic reinsertion into the active cache. Credentials, browser session state, OAuth grants and publishing upload URLs are excluded. The publishing queue was empty at the checkpoint.

## Verification and known limits

- Runtime observed on Kali x86_64 was Node 24.22.2, npm 12.2.0, FFmpeg 9.0.2 and Git 2.53.0. Electron 45.4.1 and project dependencies are locked. Staged verification reused the installed dependencies with the checkpoint's unchanged lockfile. Clean dependency installation remains a separate release check.
- The bundle passed verification and a full Git object check in an isolated clone. Fresh exact-source typecheck, lint and build passed. The initial sandboxed test run encountered fixture socket denials. The authorized socket-capable rerun finished with 194 passed, 0 failed and 3 skipped. Earlier build and extended desktop receipts cover both orientations, exports, four packages and offline restore. A separate earlier run passed two mocked capture tests. Live public capture remained skipped.
- The actual encrypted portable archive was decrypted, authenticated, and restored through the application's restore implementation. The supplement and analytics snapshot were decrypted and hash-checked. Three SQLite copies passed integrity and foreign-key checks. The portable restore matched all rows in 48 tables outside the documented reset list, and the unreset studio snapshot is in the encrypted supplement.
- Actual recovered data includes 3 projects, 2 original Y4 logos, 16 narration assets, 19 linked media records, and 9 timeline revisions. A separate Electron launch confirmed it was using the staged profile, resolved both logos, loaded all timeline history and media records, and read an approved narration in each project. The historical pending recording uses an original `page@*.webm` filename and was recovered under that filename.
- FFprobe verified both historical export pairs as H.264/AAC at 30 FPS and 1,800 frames, with correct dimensions and 60.000-second containers. The four recovered packages' video hashes match the recovered masters and they have readable metadata and covers. Each saved master has an AAC stream duration of 58.020208 seconds. These archived deliveries predate the current audio-end check and should be revalidated under the current export gate before reuse. The original files were preserved.
- Recovery was verified locally on the same machine. No independent off-device copy, cloud download, account reconnection, live publish, or Phase 12 target-machine release test was performed.

## Pending at the pause

- Verify an independently stored off-device backup with SHA-256 checks and an unlock test.
- Resolve the three capture skips in the standard suite. Full HD capture and restricted-page rejection passed in a separate mocked run. Live public website capture remains unverified.
- Revalidate the four archived masters before reuse. Their AAC streams measure 58.020208 seconds against the current 58.000-second limit.
- Locate and verify a recoverable copy of the separate disclosure-site commit before relying on it.


## Batch 04B checkpoint

Implementation and executed verification completed on 2026-12-14.
See [BATCH_04B.md](BATCH_04B.md).

Next planned scope: Batch 04C — Video Analyzer and Quality Control.
Preserve Strict Free Mode and explicit approval boundaries.
Resume only with explicit authorization for the named scope.


## Latest checkpoint · Batches 04C and 04D

Date: 2026-12-14.

Batch 04C implementation is recorded at `2fda319`.
Batch 04D implementation and executed automated verification
are complete. See [BATCH_04C.md](BATCH_04C.md) and
[BATCH_04D.md](BATCH_04D.md).

Latest regression result: 231 tests, 227 passed,
zero failed and four skipped.
Production build and Director Electron smoke passed.

The earlier pause and backup records above are historical.
The latest roadmap checkpoint defines the current resume boundary.

Remaining manual verification includes Analyzer UI, advanced Flow
UI, native save dialogs, live provider compatibility, source rights,
full production reviews and output quality.

Next planned scope: Batch 05 — Analytics and Publishing.
Audit the existing analytics and publishing implementation first.
Do not rebuild working features unnecessarily.
Preserve Strict Free Mode and manual publishing approval.
Resume only with explicit authorization for the named scope.


## Batch 05 checkpoint — 2026-12-14

Analytics and Publishing implementation and automated
integration verification are complete.

See [BATCH_05.md](BATCH_05.md).

- 232 tests: 228 passed, zero failed, four skipped.
- TypeScript, ESLint, production build and Git diff check passed.
- Growth Electron smoke passed.
- CSV approval and stale analytics protections implemented.
- YouTube upload acceptance history is transactional.
- Accepted uploads are not treated as confirmed public posts.
- No database migration required.
- No paid API calls, Codex or Goose usage.

Dedicated manual testing, live provider verification,
canonical post reconciliation and remaining provider
permissions are documented in BATCH_05.md.

Next planned scope: Batch 06 — Integration and Optimization.
Preserve Strict Free Mode and explicit approval boundaries.
Resume only with explicit authorization for the named scope.

## Batch 06 checkpoint — 2026-12-14

Shared render lock, verification protection, automatic production
coordination, transactional export receipts and backup scheduler
safety implemented.

Validation: 233 tests, 229 passed, 0 failed, 4 skipped.
Production build and Director/Growth Electron smoke passed.

See BATCH_06.md for limitations and pending acceptance tests.
Manual live testing deferred until the next testing session.
Next: Batch 07 — Installer & Final Release.
Strict Free Mode remains active.

## Batch 07 — Local release candidate

Date: 2026-12-14

- Linux AMD64 Debian packaging implemented.
- Installer: release/y4-video-studio_0.1.0_amd64.deb
- Tests: 229 passed, 0 failed, 4 skipped.
- Build and SHA256 verification passed.
- Preliminary Git history secret scan found zero matches.
- No installation or public distribution performed.
- See BATCH_07.md for all remaining acceptance requirements.
- Next session: back up existing workspace, install the
  Debian package, and perform manual live testing.
