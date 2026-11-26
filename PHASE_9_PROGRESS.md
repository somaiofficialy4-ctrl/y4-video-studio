# Phase 9A · Production Video Export Engine

Phase 8 manual testing was approved at `4de1800`. Phase 9A covers local MP4 export. Phase 9B was later authorized alongside the playback follow-up. Phase 10 remains outside this work.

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

### Thumbnail and publishing workflow

1. Approve the current script, audio, footage and design. In **Video Preview**, render both native production reviews and inspect the opening, middle, outro and technical findings. Review each orientation and approve production.
2. Export the master pair in **Export Center**. Completed validated files remain in their existing folders. New runs produce a new folder.
3. In **Thumbnail Studio**, select a destination and layout. Edit the approved publication headline only with factual wording. Choose a frame from approved footage or a verified master, add a licensed image, or bring in an approved Flow illustration through the existing Flow workflow. The crop guides are conservative Y4 planning guides. Review the crop in the destination UI before publishing.
4. Save a revision or alternative, render it, open the rendered preview, and explicitly approve it. The 300-layout catalog selects distinct static compositions from existing editorial designs. It has 150 Remotion and 150 HyperFrames layouts, six per engine in each of 25 categories. Each engine produces its own local output. The live editor uses shared layout and typography logic. Gallery posters illustrate the underlying video layouts.
5. In **Publishing Studio**, pick each destination, its approved cover, and the same verified master pair. Edit the local Somali metadata template, review the checklist, save and approve. Select **Export platform package** or **Export all four packages**. Each includes the video, cover, title, description, caption, hashtags, keywords, attribution, checklist and validation report. A batch shares the two masters using filesystem links when supported. An optional planned time is stored as local time.
6. Open the package folder and upload manually in the platform's own UI. Check visibility, account, cover crop and format classification. Verify the actual publication there before recording its URL in Y4. Recording a link does not verify it with the platform. AI Director provides the production gate, Export Center navigation and embedded local thumbnail and publishing tools.

### Official publication integration findings

- YouTube video upload requires OAuth authorization such as `youtube.upload` and an enabled Data API project. Channel eligibility controls custom thumbnail availability. A channel and authorized OAuth client are needed to test the real workflow. [YouTube upload](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert) · [YouTube thumbnails](https://support.google.com/youtube/answer/72431)
- TikTok Direct Post requires an approved and user-authorized `video.publish` scope, current creator capabilities and consent. Public visibility requires the client audit. TikTok also places branding conditions on API clients. [TikTok Direct Post](https://developers.tiktok.com/docs/en/content-posting-api-get-started) · [TikTok sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines)
- Facebook Page video publishing requires an eligible Page, Page access token and the relevant Page permissions. Meta can classify uploads differently from the Y4 preset. [Facebook Page Videos](https://developers.facebook.com/docs/graph-api/reference/page/videos)
- Instagram publishing requires an eligible professional account and an approved login and publishing scope. Media ingestion and placement depend on the chosen official route. [Instagram Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)

Y4's Phase 9 workflow uses manual publication and accepts no publishing OAuth credentials. Account eligibility and registered, authorized clients were unavailable for verification. The local metadata template makes no Gemini request. The optional Gemini draft uses the existing Strict Free Mode and requires explicit approval for the current headline and narration. Source files, script approvals, previews and publication records remain local.
