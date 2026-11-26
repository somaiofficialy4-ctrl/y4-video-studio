# Phase 9A · Production Video Export Engine

Phase 8 manual testing was approved at `4de1800`. Phase 9A covers local MP4 export. Thumbnail Studio, publishing workflows and Phase 10 await authorization.

## Export workflow

1. Complete factual and reuse-rights review, approve the 58–60 second narration and footage, and approve the current design and timeline.
2. In **Video Preview**, render and review both orientations, then select **Approve production**.
3. In **Export Center**, choose the project and select **Choose folder and export**. The queue reports render and verification progress and supports cancellation.
4. Open the generated `Y4-<job ID>` directory for `landscape.mp4` and `portrait.mp4`.

Both files use H.264 video and AAC narration, are exactly 60.000 seconds and contain 1,800 frames at 30 FPS. Landscape is 1920 × 1080 and portrait is 1080 × 1920. The engine reuses the approved full-resolution render path, including original footage, typography, motion, logo, the “Follow Me” outro at second 58, and a single mux of the approved narration. Remotion and HyperFrames runs use the same frame-indexed timeline and production timing in both orientations.

SQLite schema 16 adds a single outstanding export job across projects. The queue retains job results, rechecks current approval and local asset identity, and restarts an interrupted job from the first master. Each new attempt stages its files inside the selected folder. FFprobe decodes and counts frames and checks video and audio metadata before the staging directory is renamed into place. A failed or cancelled job leaves prior exports intact. If the app stops immediately after publishing, the queue verifies the published pair on reopening. Encoding is sequential with existing single-worker CPU profiles. Export uses local Chrome, FFmpeg and FFprobe, with zero Gemini requests, zero Google Flow credits and no paid services.

## Verification

- Typecheck, lint and build passed. The test suite reported 130 passes and 3 skips, including export queue exclusivity, production approval invalidation, and strict FFprobe metadata validation.
- The first native run exposed FFprobe's `yuvj420p` label for full-range H.264 4:2:0. The validator now accepts both full-range and limited-range 4:2:0 and preserves the encoder's color range. The regression test still rejects 4:2:2 output.
- `Y4_VERIFY_DIRECTOR=1 Y4_VERIFY_DIRECTOR_REVIEWS=1 Y4_VERIFY_EXPORT=1 npm run smoke` passed in Electron with Chromium sandboxing enabled. The isolated fixture rejected draft export, reviewed both mixed-engine production previews, cancelled an active export, retried, and verified both native masters. The fixture checked resolution, 1,800 frames at 30 FPS, 60.000-second runtime, continuous approved narration and logo/lettering in the outro. It used mock provider responses, zero Gemini API requests and zero Flow credits.
- Full target-device CPU, memory and storage profiling remains a Phase 12 check.

## Phase 9 follow-up · Playback investigation and delivery

- Inspected the original Content Import Test masters and the saved project database read-only. Both files decoded as High Profile H.264 / AAC, 60.000 seconds, 1,800 frames, every presentation step 3,000 ticks, first frame a keyframe, with the MP4 index before media. Both used full-range 4:2:0. The affected project used one Remotion template and two assigned 30 and 29.97 FPS sources. The old reviewed files were temporary and unavailable after the application closed. Stationary intervals were detected in both masters, and some are also present in the source. Those observations cannot establish the affected player's playback root cause.
- The native review and export now share the same encoding path. Non-30 FPS inputs are resampled by timestamp, full-range rendered segments are converted to limited-range yuv420p, the final frame grid is rebased, the keyframe interval is bounded, and decoded presentation and fast-start are checked. The two latest native review artifacts can be reused during the current app session. Older proxy-only sign-offs need native review for this encoder revision.
- Thumbnail Studio and Publishing Studio use additive schema 18. Automated native delivery verification is in progress. See the verification updates below before treating development as complete.
