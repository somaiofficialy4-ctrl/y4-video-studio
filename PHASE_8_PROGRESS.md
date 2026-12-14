# Phase 8 progress

Phase 7C was manually approved at `c41a855`. Phase 8 is in progress. Phase 9 requires manual approval. Full-duration typography renders and EliteBook timing and memory benchmarks remain Phase 12 checks.

## Checkpoint · Approval-gated AI Director

- The Director opens a project-scoped production plan for a custom topic, a trending topic, imported content, or a complete supplied script. The plan shows the current stage, blockers, proposed local work, and links to the existing production modules. Short Somali and English correction requests resolve to a stage locally. The raw request is not stored as memory.
- SQLite schema 15 stores plan revisions, current status, in-flight operations, voice-attempt guards and review fingerprints. The Director requires plan approval, then a current step token for each action. A restart marks interrupted work for review. The current project state determines which steps remain. Narration retries remain explicitly authorized. Batch 04A also supports fresh Director authorization after failure, cancellation or interrupted execution.
- Script and footage review use the existing content, research and licensing safeguards. The Director preserves the existing import and wording review. For other approved scripts, it requires a human factual and reuse-rights confirmation and checks cited claims against project research. Narration generation uses the existing approved provider settings and free-tier guards. An explicit button identifies Gemini or Edge before the request, and the resulting take still requires Voice Studio review.
- Local actions build the Storyboard, import it into Timeline Editor and propose scene looks. The recommender draws from the existing dual-engine template and typography catalogs, respects project and scene overrides, and records explicitly accepted or rejected template suggestions in editable AI Memory. The scene-look action saves one Undo/Redo revision.
- Video Preview adds scene navigation, correction handoff and a separate low-resolution production review at exactly 60 seconds and 30 FPS. Draft preview keeps its dynamic duration. The production review checks encoded frame count, dimensions and audio stream metadata. Final approval requires separately rendered and manually reviewed landscape and portrait copies bound to current script review and production inputs.
- This checkpoint contains no publishing, export queue, account access or credit allocation changes.

## Verification

- Type checking, lint, build and the strict catalog regression suite passed. The suite recorded 118 passing tests and three skipped tests. Both legacy and new SQLite upgrade fixtures passed, and the existing 1,000-template catalog and verified posters passed their release gates.
- Director tests covered approval and stale-action rejection, interruption recovery, pause/resume, cancellation, scene look preservation, a mocked Gemini narration request with replay protection, and fingerprint invalidation after both orientation reviews.
- Electron smoke with `Y4_VERIFY_DIRECTOR=1 npm run smoke` exercised an approved imported Somali script, both preview orientations, the Director page, local scene typography application, pause/resume and invalidation of the previously approved design. Provider calls were mocked. Verification used zero real Gemini requests and zero Flow credits.

## Checkpoint · Conversation, evidence and quality review

Manual testing at `111b1bd` confirmed plan creation, approval, pause and resume, and both draft preview orientations.

- The Director embeds the existing project-scoped Somali and English Assistant. Conversation history and explicit memory preferences remain in their existing SQLite stores. A user message can populate the proposed production plan. The Assistant's existing typed actions and free-tier approval boundaries carry through. The model sees bounded plan, script and timeline status along with existing approved memory and research context.
- The active plan can request public-source research, claim evidence for imported scripts and scene-specific moving footage discovery. These user-approved operations reuse existing sources, searches, caches and licensing gates. The panel flags unconfirmed claims, missing or old dates, and similar claims with different years or percentages for human comparison. It shows title, attribution and reuse information on footage proposals. Automatic Storyboard planning penalizes source repetition after relevance and priority scoring.
- Video Preview reports black intervals, frozen visuals and long silence based on FFmpeg thresholds. It reports weak scene relevance from footage metadata and estimates fitting, readability and footage overlap for editorial templates using shared title metrics. Frame size, aspect ratio, timing, AAC stream presence and 60-second output remain enforced by the production review. Findings link to playback intervals and remain with orientation-review history.
- A selected preview scene can open a focused correction request. Review history retains older input fingerprints, and final approval requires both orientations on the current inputs. Draft preview stays available when the formal production review is gated.

## Follow-up verification

- The strict regression suite passed with 122 tests and three skips. It covered quality interval parsing, estimated title warnings, source triage, scene corrections, review history and stale approvals. The existing 1,000-template release gates passed.
- `Y4_VERIFY_DIRECTOR=1 Y4_VERIFY_DIRECTOR_REVIEWS=1 npm run smoke` rendered and scanned two 60-second mixed Remotion/HyperFrames proxies at 30 FPS. The smoke recorded both orientation reviews and final approval. Quality history, evidence triage and editorial text estimates also have regression coverage.
- Tests used mocked providers with zero real Gemini API requests and zero Flow credits.

## Checkpoint · Project context and claim retrieval fixes

- The earlier Gemini prompt carried basic script, plan and timeline metadata. It omitted live voice, Storyboard, approved assets, design and blockers. Chat now obtains a bounded current snapshot from the existing project services using the conversation’s stored project ID. It distinguishes saved material, accepted takes and production readiness. Project-scoped prompts exclude unrelated projects and implicit general research. Credentials and local media paths are absent from the snapshot.
- The research client now separates the 2 MB wire cap from the 8 MB decoded cap and decodes gzip, Brotli, wrapped and raw deflate, and up to two stacked encodings asynchronously. It reports malformed content separately from limit failures, tries a second validated IPv4 address for transient connection failures, and keeps public HTTPS, redirect validation, address pinning and robots rules.
- Imported Somali claim searches translate recognized concepts into targeted English queries. Claim research ranks passages and official feature documentation, tries bounded public fallbacks, and skips cached trending feeds. Candidate excerpts still require manual verification. Searches on an approved import can display new leads without editing its saved claim review or approvals.
- A consistent read-only SQLite backup of **Content Import Test** confirmed imported Somali script revision 2, an accepted 38.60-second take, four Storyboard scenes, two approved footage assets, timeline revision 8 and one scene typography override. A mocked Gemini call received these facts and the duration blocker. The original project was left untouched.
- The live client retrieved Gemini Apps Help and a publisher fallback. The Help page decoded to 1,653,111 characters, beyond the earlier 1.5 MB decoded limit. The isolated claim run returned candidates for all seven queries from the copied script and left all seven verdicts unverified. [Gemini Apps Help](https://support.google.com/gemini/answer/13275745)
- Typecheck, lint, build, focused Electron smoke and strict regressions passed. The suite recorded 126 passed and three skipped tests. Verification used zero real Gemini API requests and zero Flow credits.

## Checkpoint · Somali and mixed-language status routing

- The reported request fell into saved-research lookup because the drafting pattern matched the noun `qoraalka` and the report reference pattern treated `kaydsan` as a research reference on its own. Report lookup now requires a research reference, and script drafting distinguishes the Somali writing verb and English draft instructions from nouns.
- Read-only project-status requests in Somali, English and mixed language now use the linked SQLite production snapshot before research and action routing. Replies report the saved script, accepted narration, storyboard and footage, timeline, design and production blockers in the detected language. Known timing blockers are localized. Other diagnostics retain their recorded text. Unlinked conversations ask for a project.
- Replayed the reported wording against the isolated **Content Import Test** snapshot. The Somali response included the accepted 38.60-second narration, four scenes, revision 8 and the production duration blocker. The reply saved chat history and created no research report, proposed action or Gemini request. The original project was untouched.
- Typecheck, lint, build and the strict regression suite passed. The suite recorded 128 tests passed and three skipped. Focused tests cover alternate Somali and mixed phrasings, English status, real research references and production-change routing. Verification used zero real Gemini requests and zero Flow credits.

## Checkpoint · Batch 04A — AI Director and Automation

- Failed, cancelled and interrupted Director narration requests can be explicitly authorized again.
- Recovery clears the obsolete attempt guard while preserving revision checks, provider approval and existing take protections.
- Background automation does not automatically retry narration.
- Director displays production milestone progress, current operation, recovery errors and approval blockers.
- Project state refreshes every five seconds while visible and idle.
- Stopping automatic production prevents new background steps; active narration cancellation remains separate.
- Added three regression tests covering failure, cancellation and simulated restart recovery.
- Typecheck, lint, build and strict catalog tests passed: 214 total, 210 passed, zero failed and four skipped.
- Electron smoke passed with Y4_VERIFY_DIRECTOR=1, including progress display and live revision refresh.
- No paid services, real Gemini generation or Flow credits were used.

See [BATCH_04A.md](BATCH_04A.md) for verification details and remaining boundaries.

## Review boundaries

- Human review covers actual speech-to-shot meaning, visual relevance, glyph rendering and overlays, branding and outro wording, and factual disputes. Metadata overlap and related numeric differences are signals. Legacy title layouts still require visual inspection. Batch 04B delivers assisted Deep Research ingestion and revision-bound review of extracted claims for standalone scripts. Human review remains necessary because automatic claim extraction is heuristic.
- Publication remains manual. Native full-duration typography and target-device performance are Phase 12 checks.

## Manual verification

1. Run `npm start` and open **AI Director** for an existing project. Choose a starting point, open the project conversation if needed, propose a plan and approve it. Check the next recommended action before applying it.
2. For a complete supplied script, import it through **Content Import** and finish factual and reuse review. Use an approved take and licensed moving footage. Check scene look proposals and confirm that manual overrides still appear after applying and undoing the timeline revision.
3. Approve the current design, open **Video Preview**, and generate a production review in each orientation. Inspect the technical findings, scene cuts, text, original logo and ending before marking each orientation reviewed. Approve production, then change a timeline or design setting and confirm that approval becomes outdated.


## Checkpoint · Batch 04B — Deep Research and Fact Checking

Completed 2026-12-14. See [BATCH_04B.md](BATCH_04B.md).

- Manual Gemini Deep Research browser handoff and local report import.
- Explicit consent bound to report contents and research scope.
- Imported findings remain unverified until independently reviewed.
- Standalone and imported script claim review.
- Revision-bound evidence tokens and stale review rejection.
- Atomic transfer of unchanged draft claim reviews on script approval.
- Director factual approval includes current claim and source evidence.
- Strict regression: 221 tests, 217 passed, zero failed, four skipped.
- Electron Research smoke and existing regression workflows passed.
- Next scope: Batch 04C — Video Analyzer and Quality Control.


## Checkpoint · Batch 04C — Video Analyzer and Quality Control

- Implemented at `2fda319`.
- Source footage QC supports intervals beyond the production outro.
- Manual Gemini video analysis with approved local proxy export.
- Bounded timestamped advisory findings and playback navigation.
- Automated verification: 227 tests, 223 passed, zero failed,
  four skipped.
- Build and general Director Electron smoke passed.
- Dedicated Analyzer UI, native dialog and live provider
  verification remain pending.

See [BATCH_04C.md](BATCH_04C.md).

## Checkpoint · Batch 04D — Advanced Flow and Integration

- Seven Flow operations with project-scoped source validation.
- Explicit browser compatibility, rights and credit confirmation.
- Local credit reservation and settlement.
- Staged source export with overwrite protection.
- Generated output provenance and stale review protection.
- Automated verification: 231 tests, 227 passed, zero failed,
  four skipped.
- Typecheck, lint, build and Director Electron smoke passed.
- Advanced UI, native dialog and live browser verification remain pending.
- No real Flow credits or paid API requests used.

See [BATCH_04D.md](BATCH_04D.md).

Batch 04 implementation is complete within the recorded scope.
Manual acceptance remains pending.
Next planned batch: Batch 05 — Analytics and Publishing,
subject to explicit owner authorization.
