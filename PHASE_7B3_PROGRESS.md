# Phase 7B.3 progress

Status is in progress. Start from commit `4a6665b` for the original dual-engine baseline. Phase 8 requires manual approval after this phase is complete.

## Registered functional templates

| Category | Remotion IDs | HyperFrames IDs |
| --- | --- | --- |
| Technology News | `news` | — |
| AI News and Updates | — | — |
| AI Product Showcase | `showcase` | — |
| Website Demonstration | `demo` | `hf-interface-walkthrough` |
| Mobile App Showcase | — | `hf-phone-review` |
| Software Comparison | `comparison` | — |
| Cybersecurity Alerts | `alert` | — |
| Technology Explainers | `explainer` | — |
| Cinematic Technology | — | — |
| Minimalist Professional | — | — |
| Futuristic Technology | — | — |
| Animated Infographics | — | — |
| 3D Motion Graphics | — | — |
| Gaming News | — | — |
| Documentary Technology | `documentary` | — |
| Breaking News | — | — |
| Product Reviews | — | — |
| Step-by-Step Tutorials | — | — |
| Social Media Technology | — | — |
| Data Visualization | — | — |
| Digital Business | — | — |
| Programming and Development | `terminal` | — |
| Open Source Software | — | — |
| Technology History | — | `hf-history-rail` |
| Experimental Motion Design | — | — |

The registered inventory is 8 Remotion and 3 HyperFrames, with 15 empty categories. The remaining target is 492 Remotion and 497 HyperFrames designs.

## Implementation

- A scene template is an optional field in the existing SQLite timeline revision payload. Legacy revisions omit it. Manual assignment, recommendation, reset, Undo and Redo use the same revision history. The all-scene controls each save one revision. Reimport retains overrides for the same scene identity and script revision.
- The shared renderer partitions the timeline by template at exact frame boundaries, runs the selected local engine sequentially, rejoins the visuals on the 30 FPS frame grid, and muxes the narration WAV once. The final scene design carries through the brand sequence. A change to another design on a scene that starts during the outro is rejected with a reason.
- Whole-video and scene selection retain stable IDs. The gallery shows actual registered counts. Local ranking combines the existing topic/script recommendation with assigned footage, orientation, template framing, recent use, favorites, and a preference for lightweight preview on constrained devices.
- Content Import and Script Editor accept a publication headline stored with the script revision. Compositions use the approved headline, a suitable legacy on-screen line, or approved narration wording. Drafts without approved headline material display neutral Y4 branding. The internal project name stays in workspace navigation.

## Verification ledger

- Baseline at `4a6665b` rendered an opening proof for each of the seven registered templates in both orientations. HyperFrames also rendered both outro proofs and full Draft Previews of an isolated Content Import Test copy.
- The Electron fixture rendered a three-second mixed-engine proof crossing an actual HyperFrames-to-Remotion cut in both orientations at 30 FPS. Frame checks found footage on both sides of the cut. Undo, Redo, and project timing held across two Electron launches on an isolated copy of Content Import Test.
- FFprobe measured the mixed landscape master at 1920×1080, H.264, 30 FPS, 1,800 frames and 60.000 seconds. Its single AAC track retained the 59.000-second fixture narration. Sampled frames on both sides of both engine cuts contained moving-footage colors, and audio analysis detected no silent interval of 40 ms or longer at −45 dB in the tone fixture.
- The HyperFrames-only landscape master also passed at 1920×1080, 30 FPS, 1,800 frames and 60.000 seconds with the branded ending. Reproduce both native landscape masters with `Y4_VERIFY_DUAL_MASTERS=1 npm run smoke`.
- The active catalog matrix rendered all 11 IDs in the table in both orientations. Each opening proof was 90 frames at 30 FPS, 768×432 or 432×768. The smoke suite also checked the original HyperFrames design’s outro in both orientations.
- The 22 gallery posters are WebP frames extracted from those approved fixture renders. Together they occupy 69,070 bytes. Electron loaded all 11 lazy posters in each orientation and the HyperFrames filter returned exactly three designs. Reproduce them with `Y4_TEMPLATE_THUMBNAILS_DIR` set to an existing empty directory when running `npm run smoke`. Each registered ID needs a distinct landscape and portrait poster.

## Remaining work and next step

The next authoring batch should target **AI News and Updates** and **Animated Infographics** for both engines. Implement an update sequence separating the announcement and its implications, and a second design for data comparison using supplied data. Avoid invented statistics. Register responsive layouts and thumbnail geometry, render both orientations on approved local fixtures, and record the exact IDs here. Use `src/design/catalog.ts` for registration, `src/design/composition.tsx` and `src/design/visuals.ts` for Remotion, and `src/design/hyperframes.ts` for HyperFrames.

Still open are the remaining authored catalogs, verification and rendered thumbnails for the missing entries, catalog-scale device benchmarking, richer template capability ranking, and cross-engine transitions during the active outro. Before release, run `Y4_REQUIRE_COMPLETE_CATALOG=1 npm test` to enforce the 500/500 and 20-per-engine category requirements, then run the actual render matrix. Phase 8 is outside this phase.
