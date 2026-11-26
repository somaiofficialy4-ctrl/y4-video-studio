# Phase 7B.3 progress

Status is in progress. Start from commit `4a6665b` for the original dual-engine baseline. Phase 8 requires manual approval after this phase is complete.

## Registered functional templates

| Category | Remotion | HyperFrames |
| --- | --- | --- |
| Technology News | 2 · `news`, `morning-brief` | 1 · `hf-tech-dispatch` |
| AI News and Updates | 2 · `release-desk`, `implication-fold` | 3 · `hf-update-wire`, `hf-context-sheet`, `hf-research-update` |
| AI Product Showcase | 2 · `showcase`, `product-isolation` | 1 · `hf-product-gallery` |
| Website Demonstration | 2 · `demo`, `browser-dossier` | 2 · `hf-browser-story`, `hf-interface-walkthrough` |
| Mobile App Showcase | 1 · `phone-vertical` | 2 · `hf-mobile-notebook`, `hf-phone-review` |
| Software Comparison | 2 · `comparison`, `alternatives-bench` | 1 · `hf-counterpoint` |
| Cybersecurity Alerts | 2 · `alert`, `incident-strip` | 1 · `hf-advisory` |
| Technology Explainers | 2 · `explainer`, `principle-diagram` | 2 · `hf-inner-workings`, `hf-depth-explainer` |
| Cinematic Technology | 1 · `wide-reveal` | 1 · `hf-film-matinee` |
| Minimalist Professional | 1 · `quiet-focus` | 1 · `hf-paper-cut` |
| Futuristic Technology | 1 · `orbit-deck` | 1 · `hf-signal-grid` |
| Animated Infographics | 3 · `evidence-index`, `process-ribbon`, `data-storyboard` | 2 · `hf-linked-stages`, `hf-compare-sheet` |
| 3D Motion Graphics | 1 · `depth-library` | 1 · `hf-parallax-matte` |
| Gaming News | 1 · `match-report` | 1 · `hf-game-scan` |
| Documentary Technology | 2 · `documentary`, `field-notebook` | 1 · `hf-documentary-margin` |
| Breaking News | 1 · `live-dispatch` | 2 · `hf-breaking-board`, `hf-rapid-corrections` |
| Product Reviews | 2 · `review-card`, `progressive-inspection` | 1 · `hf-review-folio` |
| Step-by-Step Tutorials | 1 · `guided-columns` | 1 · `hf-tutorial-rail` |
| Social Media Technology | 1 · `signal-for-social` | 1 · `hf-post-study` |
| Data Visualization | 1 · `comparison-matrix` | 1 · `hf-metrics-pane` |
| Digital Business | 1 · `business-workflow` | 1 · `hf-commerce-rail` |
| Programming and Development | 2 · `terminal`, `engineering-board` | 1 · `hf-dev-inspector` |
| Open Source Software | 1 · `open-changelog` | 1 · `hf-open-log` |
| Technology History | 2 · `archive-ledger`, `artifact-shelf` | 2 · `hf-archival-fold`, `hf-history-rail` |
| Experimental Motion Design | 1 · `experimental-mask` | 1 · `hf-motion-cutaway` |

The catalog now registers 38 Remotion and 33 HyperFrames designs. All 25 categories have entries in both engines. The remaining target is 462 Remotion and 467 HyperFrames designs. This session authored 30 designs per engine and verified both orientations for all 60. The existing 11 retain the prior proof evidence below.

## Implementation

- A scene template is an optional field in the existing SQLite timeline revision payload. Legacy revisions omit it. Manual assignment, recommendation, reset, Undo and Redo use the same revision history. The all-scene controls each save one revision. Reimport retains overrides for the same scene identity and script revision.
- The shared renderer partitions the timeline by template at exact frame boundaries, runs the selected local engine sequentially, rejoins the visuals on the 30 FPS frame grid, and muxes the narration WAV once. The final scene design carries through the brand sequence. A change to another design on a scene that starts during the outro is rejected with a reason.
- Whole-video and scene selection retain stable IDs. The gallery shows actual registered counts. Local ranking combines the existing topic/script recommendation with assigned footage, orientation, template framing, recent use, favorites, and a preference for lightweight preview on constrained devices.
- Content Import and Script Editor accept a publication headline stored with the script revision. Compositions use the approved headline, a suitable legacy on-screen line, or approved narration wording. Drafts without approved headline material display neutral Y4 branding. The internal project name stays in workspace navigation.

## Verification ledger

- The authored expansion passed 120 eight-frame orientation checks at 30 FPS through the registered engines. The resumed pass reused 80 receipts, rendered the remaining 40 checks and reported zero failures. The [committed verification ledger](CATALOG_VERIFICATION.json) records the ID, engine, format, frame count, recipe fingerprint and actual poster checksum for each new check. The gallery now ships 142 locally rendered posters across 71 templates. Type checking, lint, build, the Electron catalog smoke flow and regression tests passed with 109 tests passing and 3 skipped.

- Baseline at `4a6665b` rendered an opening proof for each of the seven registered templates in both orientations. HyperFrames also rendered both outro proofs and full Draft Previews of an isolated Content Import Test copy.
- The Electron fixture rendered a three-second mixed-engine proof crossing an actual HyperFrames-to-Remotion cut in both orientations at 30 FPS. Frame checks found footage on both sides of the cut. Undo, Redo, and project timing held across two Electron launches on an isolated copy of Content Import Test.
- FFprobe measured the mixed landscape master at 1920×1080, H.264, 30 FPS, 1,800 frames and 60.000 seconds. Its single AAC track retained the 59.000-second fixture narration. Sampled frames on both sides of both engine cuts contained moving-footage colors, and audio analysis detected no silent interval of 40 ms or longer at −45 dB in the tone fixture.
- The HyperFrames-only landscape master also passed at 1920×1080, 30 FPS, 1,800 frames and 60.000 seconds with the branded ending. Reproduce both native landscape masters with `Y4_VERIFY_DUAL_MASTERS=1 npm run smoke`.
- The active catalog matrix rendered all 11 IDs in the table in both orientations. Each opening proof was 90 frames at 30 FPS, 768×432 or 432×768. The smoke suite also checked the original HyperFrames design’s outro in both orientations.
- The 22 gallery posters are WebP frames extracted from those approved fixture renders. Together they occupy 69,070 bytes. Electron loaded all 11 lazy posters in each orientation and the HyperFrames filter returned exactly three designs. Reproduce them with `Y4_TEMPLATE_THUMBNAILS_DIR` set to an existing empty directory when running `npm run smoke`. Each registered ID needs a distinct landscape and portrait poster.

## Remaining work and next step

Author the next balanced batch in categories with one entry per engine, starting with **Cinematic Technology**, **Minimalist Professional**, **Futuristic Technology**, and **3D Motion Graphics**. Add one new structural primitive, such as a multi-panel reveal that preserves provenance, then author explicit portrait and landscape geometry in `src/design/editorial-recipes.ts`. Keep published metrics out of visual accents unless the script supplies approved data. Run the resumable renderer and install only successfully validated posters, then update this inventory.

After the full catalog expansion, run the release registration gate `Y4_REQUIRE_COMPLETE_CATALOG=1 npm test`. Extend the native-master fixture in `src/main/design/smoke.ts` to select portrait and verify both the mixed-engine and HyperFrames-only master profiles at 1080×1920, exactly 1,800 frames, with a continuous narration track. The prior full-size landscape results remain the evidence for those master profiles.

Also open are catalog-scale device benchmarking and cross-engine transitions during the active outro. Phase 8 remains outside this phase.
