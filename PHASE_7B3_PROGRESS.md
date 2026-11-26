# Phase 7B.3 progress

Status is in progress. Start from commit `4a6665b` for the original dual-engine baseline. Phase 8 requires manual approval after this phase is complete.

## Registered functional templates

| Engine | Category | Template ID |
| --- | --- | --- |
| Remotion | Technology News | `news` |
| Remotion | AI Product Showcase | `showcase` |
| Remotion | Website Demonstration | `demo` |
| Remotion | Software Comparison | `comparison` |
| Remotion | Cybersecurity Alerts | `alert` |
| Remotion | Technology Explainers | `explainer` |
| HyperFrames | Website Demonstration | `hf-interface-walkthrough` |

The registered inventory is 6 Remotion and 1 HyperFrames, with 19 empty categories. The catalog target is 500 per engine and 20 per engine in each of the 25 categories.

## Implementation

- A scene template is an optional field in the existing SQLite timeline revision payload. Legacy revisions omit it. Manual assignment, recommendation, reset, Undo and Redo use the same versioned command. Reimport retains overrides for the same scene identity and script revision.
- The shared renderer partitions the timeline by template at exact frame boundaries, runs the selected local engine sequentially, rejoins the visuals on the 30 FPS frame grid, and muxes the narration WAV once. The final scene design carries through the brand sequence. A change to another design on a scene that starts during the outro is rejected with a reason.
- Whole-video and scene selection retain stable IDs. The gallery shows actual registered counts. Local ranking combines the existing topic/script recommendation with assigned footage, orientation, template framing, recent use, favorites, and a preference for lightweight preview on constrained devices.
- An approved on-screen headline takes priority over the project name when the script supplies a suitable line. The imported-script workflow currently saves only the CTA in this field.

## Verification ledger

- Baseline at `4a6665b` rendered an opening proof for each of the seven registered templates in both orientations. HyperFrames also rendered both outro proofs and full Draft Previews of an isolated Content Import Test copy.
- New regression checks exercise frame partitioning, local recommendation ranking, and assignment reset, Undo and reopen. The new Electron fixture exercises an actual engine cut in both orientations and valid native landscape masters through `Y4_VERIFY_DUAL_MASTERS=1 npm run smoke`. Update this ledger with observed results when those runs finish.

## Remaining work and next step

Author the first distinct catalog batch in **Documentary Technology** and **Programming and Development**. Register each new Remotion design with real portrait and landscape layouts and a content-specific reveal. Add a matching HyperFrames batch with authored HTML visual structures under **Mobile App Showcase** and **Technology History**. Use the geometry in the renderer for gallery thumbnails, run both orientations on the fixture, and record every rendered ID here before expanding the batch. Repeat until each category has 20 distinct designs per engine. Keep category coverage and frame diversity checks in the release verification rather than crediting an unrendered entry.

Still open are the full 494 Remotion and 499 HyperFrames additions, representative checks across the empty categories, broader capability metadata for ranking, catalog-scale thumbnail and render-batch benchmarking, and engine changes within the active outro.
