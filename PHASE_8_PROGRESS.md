# Phase 8 progress

Phase 7C was manually approved at `c41a855`. Phase 8 is in progress. Phase 9 requires manual approval. Full-duration typography renders and EliteBook timing and memory benchmarks remain Phase 12 checks.

## Checkpoint · Approval-gated AI Director

- The Director opens a project-scoped production plan for a custom topic, a trending topic, imported content, or a complete supplied script. The plan shows the current stage, blockers, proposed local work, and links to the existing production modules. Short Somali and English correction requests resolve to a stage locally. The raw request is not stored as memory.
- SQLite schema 15 stores plan revisions, current status, in-flight operations, voice-attempt guards and review fingerprints. The Director requires plan approval, then a current step token for each action. A restart marks interrupted work for review. The current project state determines which steps remain. Narration retries after a Director attempt are handled explicitly in Voice Studio.
- Script and footage review use the existing content, research and licensing safeguards. The Director preserves the existing import and wording review. For other approved scripts, it requires a human factual and reuse-rights confirmation and checks cited claims against project research. Narration generation uses the existing approved provider settings and free-tier guards. An explicit button identifies Gemini or Edge before the request, and the resulting take still requires Voice Studio review.
- Local actions build the Storyboard, import it into Timeline Editor and propose scene looks. The recommender draws from the existing dual-engine template and typography catalogs, respects project and scene overrides, and records explicitly accepted or rejected template suggestions in editable AI Memory. The scene-look action saves one Undo/Redo revision.
- Video Preview adds scene navigation, correction handoff and a separate low-resolution production review at exactly 60 seconds and 30 FPS. Draft preview keeps its dynamic duration. The production review checks encoded frame count, dimensions and audio stream metadata. Final approval requires separately rendered and manually reviewed landscape and portrait copies bound to current script review and production inputs.
- This checkpoint contains no publishing, export queue, account access or credit allocation changes.

## Verification

- Type checking, lint, build and the strict catalog regression suite passed. The suite recorded 118 passing tests and three skipped tests. Both legacy and new SQLite upgrade fixtures passed, and the existing 1,000-template catalog and verified posters passed their release gates.
- Director tests covered approval and stale-action rejection, interruption recovery, pause/resume, cancellation, scene look preservation, a mocked Gemini narration request with replay protection, and fingerprint invalidation after both orientation reviews.
- Electron smoke with `Y4_VERIFY_DIRECTOR=1 npm run smoke` exercised an approved imported Somali script, both preview orientations, the Director page, local scene typography application, pause/resume and invalidation of the previously approved design. Provider calls were mocked. Verification used zero real Gemini requests and zero Flow credits.

## Remaining Phase 8 work

- The local request field recognizes production intents. Open-ended dialogue still uses the existing AI Assistant. The Director hands off trend selection, claim review, script generation and footage discovery/authorization to their existing modules. End-to-end coordination of provider discovery and generation beyond the explicit narration action remains open.
- Advanced Deep Research ingestion, per-claim evidence mapping for non-imported scripts, and automated frame-level QC for black/frozen frames, audio continuity, safe areas, provenance and brand checks remain open. The current review combines existing project guardrails, file metadata and human inspection.
- Automated tests cover the final review state machine with mock render evidence. End-to-end manual playback and review of both complete Phase 8 review proxies remain to be checked. Phase 12 retains native full-duration typography and target-device performance verification.

## Manual verification

1. Run `npm start` and open **AI Director** for an existing project. Choose a starting point, propose a plan and approve it. Check the next recommended action before applying it.
2. For a complete supplied script, import it through **Content Import** and finish factual and reuse review. Use an approved take and licensed moving footage. Check scene look proposals and confirm that manual overrides still appear after applying and undoing the timeline revision.
3. Approve the current design, open **Video Preview**, and generate a production review in each orientation. Inspect scene cuts and the original logo and ending before marking each orientation reviewed. Approve production, then change a timeline or design setting and confirm that approval becomes outdated.
