# Y4 Video Studio

Y4 Video Studio is a local-first desktop workspace for faceless Somali Tech & AI video production on Kali Linux. The roadmap extends it into a social media production and growth studio for TikTok, YouTube, Facebook and Instagram.

## Current release and roadmap

Phases 1–6.1 ship secure local projects and SQLite, Gemini chat and memory, public research and claim review, Somali script versions, measured voice takes, Media Library and Storyboard, assisted Google Flow and credit tracking, and Design Studio with short landscape and portrait proofs. Gemini Charon is the user-tested preference, with Muuse available as a manual fallback. Phase 7A adds locally calibrated narration estimates and the versioned Timeline Editor. Phase 7B.1 adds Content Import, reviewed ready-script handoff, and playback of the saved approved composition.

Automatic editing and the expanded Design Gallery are the next Phase 7 milestones, followed by advanced production review and preview in Phase 8 and manual publishing packages in Phase 9. Cloud backup, subscription management, Growth Intelligence, connected analytics, and the installer follow. The first usable publishing release will rely on local features and manual upload. [Phase status and acceptance criteria](ROADMAP.md#existing-repository-audit) · [Product specification](MASTER_SPEC.md)

Google AI Plus is an optional browser entitlement. Strict Free Mode uses a separate no-billing Gemini project. The roadmap covers assisted Deep Research and Flow, account-specific credit limits, regional and rights checks, and Drive backup with a local restore path. Local projects, approved media and takes remain usable after expiry. [Google capability matrix](ROADMAP.md#google-integration-decisions)

Analytics is planned with authoritative provider data when an OAuth connection is permitted and CSV/manual entry on all four platforms. One original can have multiple posts. Period views and lifetime totals for a publication cohort will have separate labels. [Dashboard implementation plan](ROADMAP.md#phase-11--growth-intelligence-and-social-media-analytics)

Phase 7B.1 is implemented. Advanced automatic editing, the Design Gallery and Phase 8 each require authorization.

## Run on Kali Linux x86_64

Use Node.js 24, npm 11 or newer, and a graphical desktop session. From the repository root:

```sh
npm ci --engine-strict
npm start
```

Electron requires access to its Linux binary download on first installation or launch. Run the app as a normal desktop user with Chromium sandbox support enabled. If the desktop fails to open, check terminal output and the host's Electron system requirements.

Use **Create Video** to enter a title, category, and notes. Select a saved project from Dashboard or Projects, edit its brief, and choose **Save project**. Changes persist after a successful save. **System Health** reports local hardware, disk space, and dependency versions. Production mode and render concurrency are stored preferences. The Design Studio proof renderer runs one job at a time.

## Configure Gemini

1. Create or select a Gemini Developer API project with no paid billing in Google AI Studio.
2. In **Settings → Gemini**, choose **Add Key**. Type the key in the masked native dialog or use **Paste key**. The studio trims surrounding whitespace and stores the key securely. Use **Replace Key** or **Remove Key** to manage the saved key. Replacing a key requires confirming the new project's billing status and reselecting a model.
3. Confirm the project has no paid billing and save Gemini settings. Choose **Test Connection** to authenticate and discover available models. The test reads the model catalog without generating content.
4. Select a model and save. **AI Assistant** can create a general conversation or link one to a saved project.

Key entry uses the system Python GTK 3 bindings (`/usr/bin/python3`, PyGObject and GTK 3). Key encryption uses Electron safeStorage with an unlocked Secret Service or KWallet backend. If secure storage is unavailable, the app refuses to save or use the key. The protected file is separate from SQLite, and the renderer receives only key presence and backend availability.

Chats and approved preferences are stored locally in SQLite. Sending a message transmits its bounded recent context, applicable project brief and production mode, and up to five approved relevant memories to Google. AI Memory seeds nine editable production preferences for review. Review Google's data-use terms before sharing sensitive material. Uploads, voice, footage, and rendering are scheduled separately. Markdown is rendered without raw HTML, external images, or active links.

## Strict Free Mode

Strict Free Mode is always enabled. The Gemini model catalog does not expose billing or quota balances. The no-billing confirmation is a user attestation. The app intersects the live model catalog with the free standard text models reviewed against Google’s pricing documentation. The reviewed list may need updating as Google changes eligibility. Project eligibility and access may differ by region and account.

The app defaults to 20 requests per UTC day and 3 per rolling minute, with configurable local caps. Both chat and catalog checks count. Identical chat requests within the same context can reuse a successful response from the 24-hour local cache. A single in-flight request prevents concurrent duplicates. No paid fallback, SDK retries, or automatic continuations are enabled. Rate-limit or quota responses pause further provider requests locally. Stopped or failed replies retain recovered text and may be retried manually. Stopping the local stream does not guarantee cancellation on Google’s server.

**API Usage** shows local request counts and provider-reported token counts when returned. Its totals cover this app’s requests only. Google AI Studio is the source for account quotas. [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing.md) · [Google Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

## Research, trending topics, and scripts

- **Trending Topics** reads publisher RSS and Hacker News on demand and caches up to ten suggestions for 24 hours. **Refresh feeds** requests fresh feed data. A front-page label identifies activity on Hacker News. The other cards are recent publisher suggestions. Feed dates and community submission dates are identified separately. Select **Create project** to save a topic with its source links.
- **Research Center** searches public news and software indexes (GDELT, Hacker News, and GitHub), follows matching publisher and category links, and fetches the actual article or product page before using it as evidence. Enter a Somali or English topic by itself, or optionally supply up to three public HTTPS links. Open **Retrieval diagnostics** to inspect discovery, redirects, and exclusions. **Research again** reruns an older or empty report without deleting it. Review source excerpts, provenance, and claims, and mark a claim checked only after verifying it yourself. **Analyze with Gemini** is optional and produces a separate citation-checked synthesis. A missing publication date is shown as unknown.
- **AI Assistant** can find saved General Research and project reports by title, topic, Research ID, or a reference such as “baaritaankii hore” or “the previous research.” Saved findings and source citations appear with the report. Ask “Generate a Somali script using the saved Google Gemini AI research” to propose a draft without running research again. Approve the action to reuse the owning project or create and link one when needed. After the draft saves, open **Script Editor** and approve the script separately.
- **Script Editor** supports opening, body and closing sections, citations outside narration, minimal on-screen notes, whole-draft and section-only AI revisions, approval/rejection, and version history with restore-as-draft. Generated scripts always enter as drafts. Each script targets a 60-second video with the branded Follow Me outro. The editor shows an estimate for the current draft and the actual duration of the recorded approved take separately.

Feed downloads and public search use no Gemini quota. Optional synthesis, script generation, and conversations use the selected model and share the existing local limits, cache, and quota pause. Y4 does not silently change the selected model. Source dates and claims are limited to the evidence retrieved. Marked verification records the editor’s check. AI analysis and draft citations are validated against saved source IDs, and the editor still reviews whether each source supports the wording.

Before analysis, the studio checks saved excerpts for topic relevance and keeps excluded sources available for manual review. An empty findings list means the submitted excerpts did not support a conclusion. Research analysis and script drafts request a single structured JSON response. API Usage shows the operation and sanitized diagnostics such as HTTP status, finish reason, safety blocking, and JSON or citation validation failures when available. Old usage rows retain their original messages.

Research uses credential-free HTTPS requests pinned to validated public IPv4 addresses. Redirects are revalidated. The app checks robots.txt and access-denial responses, caps redirects, link traversal, and compressed and decompressed response sizes, and extracts text without executing page scripts. It does not sign in, follow article assets, or bypass restrictions. Pages that require JavaScript, private addressing, IPv6-only access, or a paywall may be unavailable. External excerpts are untrusted evidence and are sent only in tool-free generation calls when explicitly requested.

## Voice Studio

Install the optional synthesis dependency in the repository:

```sh
python3 -m venv .voice-venv
.voice-venv/bin/python -m pip install -r requirements-voice.txt
```

An existing `edge-tts` executable on PATH also works. Voice Studio requires FFmpeg with `libmp3lame` and FFprobe. **Check Muuse and audio tools** queries the Edge catalog without submitting narration. Edge TTS uses the Microsoft Edge Read Aloud service with `so-SO-MuuseNeural`. The existing pronunciation dictionary, speaking rate, and assistant Muuse proposals apply to Edge. Microsoft’s published guidance leaves redistribution and monetization rights for third-party Edge TTS output unconfirmed. [Edge TTS documentation](https://github.com/rany2/edge-tts) · [Microsoft licensing clarification](https://learn.microsoft.com/en-us/answers/questions/6073502/commercial-licensing-clarification-edge-read-aloud)

### Gemini TTS and Strict Free Mode

Y4 uses the Gemini Developer API’s unary Interactions endpoint with `gemini-3.8-flash-tts`, the dedicated model whose official language table includes Somali. It uses the existing encrypted API key and requires the existing no-billing confirmation. The text model `gemini-3.8-flash` remains separate. Google lists standard input and audio output as free for eligible projects. Flash-Lite TTS omits Somali in the language table, and the project uses the dedicated Flash TTS model throughout. The supported voice selection uses Google’s prebuilt male voices Charon, Iapetus, Orus and Puck. [Speech generation and languages](https://aistudio.google.com/docs/speech-generation) · [TTS pricing](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts) · [Prebuilt voice presentation](https://docs.cloud.google.com/text-to-speech/docs/gemini-tts)

**API Usage** records test and narration attempts, provider-reported tokens when present, cache hits, and local cooldowns. TTS shares the local Gemini caps, defaulting to 20 requests per UTC day and 3 per rolling minute. Google’s request and token quotas are project- and model-specific, with daily request resets at midnight Pacific. Live limits and remaining capacity are unknown in Y4. AI Studio shows the active limits for your project. Google documents an 8,192 input and 16,384 output token ceiling per request for the model, separate from rate quotas. The app honors provider retry delays within a bounded cooldown and submits each authorized request once. [Model limits](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts) · [Rate limits](https://aistudio.google.com/docs/rate-limits)

Only the verbatim narration and delivery guidance go to Gemini. Requests use `store=false`; Google’s free-tier data-use terms still apply. Pronunciation instructions go in speech metadata, where they guide delivery without changing the written script. Cached audio and take metadata stay in the local SQLite and audio stores. **Generate Voiceover** reuses matching audio when available. **Regenerate Voiceover · 1 request** explicitly requests a new rendition. Failed Gemini requests leave approved takes intact and offer Muuse as a manual choice. [Google data retention](https://aistudio.google.com/docs/interactions-overview#data-storage-retention)

**Test connection** checks access to the Google model catalog. Speech synthesis has a separate request deadline of 80 seconds for an audition and 180 seconds for a full take. Voice Studio reports DNS, TLS, connection and download failures, request deadlines, provider HTTP errors and invalid audio separately. **API Usage** records the sanitized diagnostic. After an interrupted request, check Gemini usage before retrying because the provider may already have processed it.

### Audio Duration & Speed Control

In **Voice Studio**, select a saved take for the approved script. **Fit to 58 seconds** creates a local preview using FFmpeg’s pitch-preserving tempo filter. **Apply target** and **Apply speed** offer a custom duration or a 0.75×–1.25× multiplier. The WAV duration is measured with FFprobe. Target fitting allows up to 0.04 seconds of processing variance and keeps production-window targets within 58–60 seconds.

Use **Compare Original & Adjusted** to audition both recordings, then confirm that you listened and choose **Approve Voiceover**. For a previously planned Storyboard, scene timings and assigned footage inherit from the original at the new duration, capped by available footage. Review coverage in Storyboard, reimport it in Timeline Editor, then review the current design and both production previews. Existing timeline revisions are available through history. **Restore Original** reselects and approves the original recording. The saved adjusted take remains available for review. Adjustments use no provider requests and leave the script and its reviews intact.

### Manual Gemini TTS verification

```sh
cd /home/kali/Projects/y4-video-studio
npm ci --engine-strict
npm start
```

1. In **Settings → Gemini**, save an API key from a project with no paid billing, and save the Strict Free Mode confirmation. The TTS model is separate from the chat model selection.
2. In **Voice Studio**, select the project and **Gemini TTS**, choose Charon, and optionally enter style and pronunciation guidance. Select **Generate Gemini test** and listen for clear Somali, the glottal stop in da’da, and English pronunciation of Google Gemini, API, and GitHub. Use **Generate Muuse test** for comparison. Choose **Approve Gemini test and prefer voice** to save the tested settings for this project.
3. Approve a script beginning “Ma ogtahay”. Return to Voice Studio, authorize one Gemini request if needed, and choose **Generate Voiceover**. Play it, compare it with another take if available, and check the measured duration. Design Studio accepts 58–60 seconds, with the branded outro starting at 58 seconds. If the measured take falls outside that window, use the local duration controls below or audit the script and delivery settings.
4. Approve the take, open **Storyboard**, and plan the scenes for the new narration. Prior saved assignments can be restored by reapproving their take. Open **Design Studio**, review and approve the updated design, and play the opening in both orientations. You can create a three-second proof with the approved WAV. **API Usage** shows the test and narration records.
5. To exercise fallback, select **Edge TTS · Muuse Neural**, then explicitly choose **Generate Voiceover**. Gemini quota and access errors offer a button to make the same provider selection. No other provider runs automatically.

## Footage and Media Library

Voice approval unlocks **Plan scenes** in Media Library and Storyboard. The plan divides the measured voice duration using narration sections and word counts. Segment boundaries are estimates. The studio saves a sequence of relevant approved moving clips per scene in SQLite. The same cuts serve landscape and portrait. Storyboard previews center cropping when the source is close to the frame shape and fits the full image when cropping would remove substantial content. Coverage shows assigned, partial, or missing footage. “Plan footage” in a project-linked assistant chat creates an approval action. Planning, matching, recording, and discovery use zero Gemini calls.

- **Find footage for all scenes** uses the current approved script and voice take to generate local English searches. It tries product and demo terms, simplifies them into scene-specific visual keywords, and stages a sequence of relevant moving clips for each scene. Search results list the keywords and any uncovered time. Wikimedia Commons, Pixabay, and Pexels use the existing cached searches, rate limits, and free API configuration. A run uses up to 36 provider lookups and 16 acquisition attempts overall with up to six per scene, and skips manual scene sequences.
- **Feature matching** uses the narrated action to filter software demos, including fallback results. When a scene and project title omit the software name, a user-verified claim from a source cited in that approved section can supply one unambiguous product name for the same action. Only the recognized product and feature terms enter the generated query. Automatic planning reserves manual selections first, then assigns approved clips in scene order and skips repeated IDs, normalized titles and source URLs. A gap can remain when the available footage lacks a suitable match. Review the footage visually before approving the edit.
- **Official sources and reuse permission** lists matching official pages from project research and built-in publisher links. Confirm capture and reuse permission, including any attribution, for the selected pages. The app prioritizes these sources and can record scrolling and follow one suitable same-origin public demonstration or documentation link. A separate checkbox covers promotional downloads. The app checks for explicitly offered same-origin direct video links and keeps the source page, direct video URL, and permission with the clip. Sites without accessible public demo content fall back to licensed providers.
- **Feature recordings** use the approved scene and the same verified research rules as footage matching. For recognized software actions the recorder looks for a matching heading, then considers up to three same-origin public links and opens at most one. It frames the section at 120% zoom when it fits, scrolls within a limited range, and rejects missing sections and insufficient movement. Review the recorded page URL and heading alongside the original permission. A help page can illustrate a feature without showing the software in use.
- **Review recommended clips** shows source, license, footage classification, playback, and potential scene coverage. Select the clips you reviewed and choose **Approve selected and assign** or **Reject selected**. Approval saves the relevant sequences across both formats in SQLite. Third-party demo labels come from provider metadata and need visual review. The local keyword vocabulary and official-source list are finite, so sparse metadata or limited permission can leave scenes partially covered or missing.

- **Discover footage** searches Wikimedia Commons for relevant videos and supported reuse licenses. Choose a scene to search its narration together with the project topic. The studio tries product names first, then broader English visual terms from a local Somali/English vocabulary. It checks Wikimedia, Pexels, and Pixabay as available, skipping providers on cooldown. Enter **Manual English keywords** to override automatic terms. **Search diagnostics** shows each attempted provider and query, cache hits, and reasons for rejected results. Possible demos and product mentions are labeled from source metadata and need visual verification. Stock clips remain labeled as generic footage. Searches are cached for 24 hours. For Wikimedia use, set `Y4_WIKIMEDIA_CONTACT` to your public operator email or HTTPS contact page before launching. [MediaWiki image information API](https://www.mediawiki.org/wiki/API:Imageinfo) · [Wikimedia API usage guidelines](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines/en)
- Open **Settings → Media Providers**, choose **Save Pixabay Key** or **Save Pexels Key**, then enter a key from the provider’s free API program in the masked native dialog. Use **Replace**, **Remove**, or **Test Connection** in the same section. Keys are encrypted separately through Secret Service or KWallet and sent only to the corresponding official API. A successful connection test can be reused for 24 hours for the same saved key and shows when the test ran. Tests share the provider cooldown and quota with discovery. Keys supplied through `Y4_PEXELS_API_KEY` or `Y4_PIXABAY_API_KEY` remain supported. Saved keys take priority. Remove a launch-environment key from the launch configuration to keep it disabled after restarting. The API lookup uses the project and scene search terms. Stock footage has provider-specific terms, including restrictions on standalone distribution. Review the source, attribution, and any rights covering people, trademarks, or property before approving. [Pexels API](https://www.pexels.com/api/documentation/) · [Pexels terms](https://www.pexels.com/terms-of-service/) · [Pixabay API](https://pixabay.com/api/docs/) · [Pixabay Content License](https://pixabay.com/service/license-summary/)
- **Import video** copies local MP4, MOV, MKV, or WebM without changing the original. **Authorized direct download** accepts a public video file and a note documenting permission to download and reuse it. Streaming watch pages, manifests, signed URLs, cross-origin redirects for direct files, DRM, and logged-in sources are outside this workflow.
- **Record a public website** records real scrolling video with sandboxed Chrome and Playwright. Choose landscape or portrait and confirm capture permission. An optional exact tab label can demonstrate a visible public tab. Credential-free requests honor robots rules, pin public addresses, and block private networks, sign-in paths, and cross-origin navigation. Enter separate reuse permission before approving a recording. Public visibility alone supplies no reuse rights.
- The library keeps source and rights notes and a muted H.264 preview. FFprobe validates dimensions and duration. FFmpeg uses one encoding thread and samples the first eight seconds for motion. Clips must be 1–120 seconds and at most 4096 pixels per side. Local imports are limited to 200 MB and downloads to 50 MB.

Downloads show the provider, transfer size, retries, and preview preparation. A repeat download can reuse the verified local copy for that project and provenance. The app applies a persisted exponential backoff after HTTP 429, honors `Retry-After` and available provider reset headers, and retries once at most when the wait is short. Wikimedia discovery and downloads share a cooldown. Stock downloads use the exact MP4 links supplied by the official search API. Direct user-supplied links and Commons downloads also check robots rules.

When a selected discovery clip is throttled or unavailable, the studio can download one alternative per configured provider for the same project or scene search and preserves the requested orientation when the metadata supplies it. A newly saved alternative waits for clip review and keeps its own license, attribution, and source. A download from a scene search gives that scene priority when the approved clip has matching narration evidence. Short relevant clips can contribute to a scene. User-entered direct URLs keep their exact source. All footage operations use zero Gemini requests.

Website recording uses sandboxed system Google Chrome and FFmpeg. Public recording preflight allows up to 64 KiB of response headers per request, with DNS pinning, HTTPS, robots.txt and redirect checks preserved. Sign-in walls, obstructing consent dialogs, soft error pages and unreadable shells fail without saving an asset. Choose an accessible publisher product or help page and confirm capture and reuse permission. Media Library reports checking access, capturing, encoding and validating the clip. The headless viewport and saved source are 1920 × 1080 in landscape or 1080 × 1920 in portrait. Capture starts after readable content appears and gives page assets a bounded time to load. FFmpeg encodes after Chrome closes, uses one encoding thread, and writes a 30 FPS source. If Chrome produces frames more slowly, the source holds the latest frame to preserve timing. The Media Library uses a smaller playback preview.

Approving a clip shows local suggestions for matching scenes. If approved narration has no scene plan yet, approval prepares the scene timings so suggestions are visible immediately. Use **Plan scenes** to save automatic matches, or **Use suggested footage** to apply a single suggestion. Storyboard lets you choose, add, replace, and remove approved clips. Replanning preserves manual sequences for the current approved voice take. Rejecting a clip removes it from the plan and updates coverage.

Automatic planning fits approved footage to the measured narration at 30 FPS. When a scene describes distinct software actions, matching clips follow the order of the spoken clauses. Their word counts estimate relative timing. Cuts shorten to fit available source frames and unused time moves to longer shots. Recordings and product demonstrations keep their opening action, while other ordinary footage uses a centered excerpt. Missing coverage remains visible.

Both orientations share the same cuts. Each engine fits screen demonstrations inside the available stage, uses restrained pan and zoom on compatible moving shots, and cuts directly to short inserts and demonstrations. Longer shots use a brief fade within a scene or the selected transition at a scene boundary. Disable scene motion to stop these effects. The fixed branding and silent final two seconds remain separate. Automatic reconciliation fills untouched empty slots only. Existing timeline edits remain in their saved revision until you explicitly import a replacement or edit them.

Matching uses saved titles and descriptions, scene narration, individual keywords and Somali/English visual synonyms. Search combines Wikimedia and every available configured free stock provider before ranking results. Matching device terms can yield labeled generic illustrations, while actual branded demo cues rank higher. Clearly conflicting subjects such as factories, underwater wildlife or military classrooms are filtered from unrelated technology scenes. Review the actual clip before approving it. Rejected source pages stay out of project search results. Use the suggested retry queries beneath the search field when relevance is poor. Review each suggestion for visual relevance. Import the planned sequence into Timeline Editor for frame-accurate adjustments.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run smoke
```

Run `Y4_VERIFY_RECORDING=1 npm test` on a host with sandboxed Chrome, FFmpeg, and FFprobe to verify both native recording sizes, frame rate, opening frames, and preview preparation. The fixture supplies public-page responses locally and makes no network requests.

Set `Y4_VERIFY_PIXABAY=1` when running the tests to download the video listed in the official Pixabay API example and verify it with FFprobe. The search response is a fixture and needs no API key.

The desktop smoke test needs a graphical display. It launches the packaged frontend in Electron and uses an isolated temporary SQLite database. Automated tests use mocked provider and research responses and local FFmpeg fixtures. No real Gemini key or online Edge voice is required. The desktop smoke test checks local audio playback and seek, footage playback, all-scenes discovery, and batch approval and assignment using isolated fixtures.

## Architecture

- **Main** owns SQLite, startup, and local system probes. SQLite uses the Node.js runtime bundled with Electron, schema versioning, write-ahead logging, parameterized queries, and project revisions to detect stale saves.
- **Preload** exposes a fixed typed bridge. Main checks the requesting frame, validates project and settings payloads, and keeps database access outside the renderer.
- **Renderer** uses bundled React, a local-only content security policy, context isolation, and Chromium sandboxing. Hardware acceleration is disabled for Phase 1.
- Project data is stored in Electron's per-user data directory under `studio.sqlite`. Use a SQLite-aware backup tool or close the app before copying the database.
- The sidebar uses a text Y4 monogram until the original branding asset is supplied. Planned production screens display their current status.

See [MASTER_SPEC.md](MASTER_SPEC.md) for requirements and [ROADMAP.md](ROADMAP.md) for phase boundaries.

## Google Flow Studio

Google Flow Studio is an assisted workflow for an existing Google AI Plus subscription. It prepares video, scene illustration, and thumbnail prompts locally from the latest approved script. It uses the same scene splitting as Storyboard and can prepare prompts before voice approval. Approved narration supplies Storyboard timing. Authentic, authorized website recordings and product demonstrations take precedence. A generated clip is labeled as an AI illustration and can fill a gap in its intended scene. Its clip ID and trim are shared across both orientations.

Google documents the [Flow web application](https://labs.google/fx/tools/flow) and [supported regions](https://support.google.com/flow/answer/16353544?hl=en), including Uganda. We found no documented public API for generating with a consumer Flow subscription, fetching its balance, or collecting its downloads. Gemini Developer API media pricing applies separately. Google has retired the Veo preview models in that API. The app uses the official Flow browser page, an ordinary clipboard handoff and a local file picker. Strict Free Mode continues to govern the existing Gemini API. Flow Studio never calls a generation endpoint or initiates a purchase. [Gemini API pricing](https://aistudio.google.com/docs/pricing) · [Gemini API lifecycle](https://aistudio.google.com/docs/deprecations)

### Google AI Plus estimates

Verified November 25, 2026. Costs are per output. The Flow prompt box is the source of truth for charges and availability. [Flow credits](https://support.google.com/flow/answer/16526234?hl=fr-ca) · [Flow models](https://support.google.com/flow/answer/16352836?hl=en) · [Flow image quotas](https://support.google.com/flow/answer/16729550?hl=en)

| Flow model | Supported in Studio | Estimated credits |
| --- | --- | --- |
| Nano Banana 2 Lite | Image or thumbnail, default | 0 |
| Nano Banana 2.1 | Image or thumbnail | 0 |
| Nano Banana Pro | Image or thumbnail | 0 |
| Gemini Omni 1.2 Flash | 3–15 seconds, 360p or 720p | 1 or 3 per second through 10 seconds, then 2 or 6 per additional second |
| Veo 3.1 Lite | 4, 6 or 8 seconds | 10 |
| Veo 3.1 Fast | 4, 6 or 8 seconds, retires December 5, 2026 | 20 |
| Veo 3.1 Quality | 8 seconds, retires December 5, 2026 | 100 |

Google documents a daily credit pool and 200 additional credits per billing cycle for Plus. Images have separate daily limits. Local allowances use UTC calendar days and months and start at 20 daily and 200 monthly. They are shared across local projects. A positive-cost approval reserves its estimate until recorded as used or released. The available balance starts unknown. Recording a generation deducts the estimate locally. Settle outstanding approvals first, then enter a fresh balance whenever the provider changes it. The credit manager cannot see or control what the user does independently in the browser. Estimates cover basic generation only. Flow edits and upscaling can have different costs.

### Manual verification

1. Open a project, approve its Somali script, and use Voice Studio to create and approve its narration. Plan scenes in Storyboard and look for authorized real footage first.
2. In **Google Flow Studio**, choose a scene video, scene illustration, or project thumbnail. Start with Nano Banana 2 Lite for a zero-credit thumbnail. For video, read the current credit balance from the Flow profile and enter it in the Credit Manager. Set daily and monthly allowances.
3. Prepare a prompt, review one output's estimated cost, explicitly approve it, then choose **Copy prompt and open Flow**. Sign in to the Plus account in the browser. In the standard prompt box, choose the reviewed model, duration and resolution where applicable, set the output count to one, and paste the prompt. Compare the displayed cost before selecting Generate. If the cost differs, release the unused approval and leave generation unsubmitted. An approval can be released without ever generating.
4. After generation, choose **Record generation**, confirm reuse permission, and import the downloaded file. Choose the correct approval for the file you downloaded. Open **Media Library** to preview and approve or reject it. Use **Prepare regeneration** to make a new prompt and approval for another attempt. PNG, JPEG, and WebP images up to 20 MB and MP4, MOV, WebM, and MKV video up to 200 MB are accepted subject to local validation. Original downloads are preserved.
5. For a generated video, check the intended scene in Storyboard and compare landscape and portrait framing. Automatic assignment preserves authentic footage priority and manual clip assignments. Scene illustrations and thumbnails are reviewed assets and stay out of the moving-footage sequence.

Automated Flow verification uses isolated local fixtures and a stubbed handoff. Flow prompts preserve the white, faceless style and specify silent visuals for approved Somali narration without music or bottom subtitles. Approved Flow clips can fill gaps in the Design Studio composition.

## Phase 6 · Design Studio

Design Studio recommends a template locally from the brief, approved Somali script, and assigned demonstration footage. It includes six layout previews and controls for template, transition, motion, brand accents, and logo placement. Saving a design records its settings in the project database. Approval is tied to the current design, logo, script, narration and ordered footage. For projects with a timeline, the active timeline and its editing history also govern approval. A change to those production inputs requires fresh review.

Local previews run at 30 FPS in 1920 × 1080 landscape or 1080 × 1920 portrait. Design Studio, Storyboard, Timeline Editor, and Video Preview display the same runtime and outro position for the active composition. Preview plays the entire measured take and its placed footage. A standalone final spoken “Follow Me” starts the animated outro at its estimated scene boundary. Otherwise the outro follows the later of the narration and scene sequence. The outro remains visible for at least two seconds. Uncovered frames display a missing-footage diagnostic.

Phase 7B.3 adds the **Interface Walkthrough** template powered by the pinned [HyperFrames CLI](https://github.com/heygen-com/hyperframes). Choose it in Design Studio, save, select an orientation, and choose **Render HyperFrames preview**. This creates a temporary, seekable MP4 using sandboxed local Chrome and FFmpeg at 40% resolution. Use **Cancel render** to stop the job. Preview requires a current accepted take and an imported original logo. The render uses one worker and shares the local rendering slot with Remotion. A successful preview can be reused until another successful job replaces it. The gallery uses lazy-loaded WebP posters captured from local template renders. It can filter by engine or category, search by name, and show a random match, favorites, recent selections, or the local recommendation. A saved design updates recently used templates. Favorites and recent selections persist across restarts. Use **Typography, framing and background** to save a local font, headline scale, frame sizing and corners, footage focus, camera zoom, graphics and background. **Reset to Default** restores layout controls for the selection. The full catalogs and mixed-engine scene selection are still planned.

For a per-scene override, use **Timeline Editor → Scene design**. Select a named template, ask for the local recommendation, or reset to **Project default**. Undo and Redo include these edits. **Recommend designs for all scenes** and **Use project design for all scenes** save their changes as a single timeline revision. If a timeline uses overrides, Design Studio and Video Preview offer an encoded **Timeline design** preview. A render uses one engine at a time and adds the original narration after joining visual segments. Use one template across scenes that begin during the closing sequence. Run `Y4_VERIFY_DUAL_MASTERS=1 npm run smoke` for native landscape verification on an isolated approved fixture. Progress and registered IDs are tracked in [PHASE_7B3_PROGRESS.md](PHASE_7B3_PROGRESS.md).

From Storyboard, use **Open Timeline Editor** to carry the selected project into the editor. A playable take accepted for the current Draft Preview revision and its planned scenes are enough to import a draft timeline. The import control explains any missing prerequisite. Production checks still apply when approving the design or rendering.

Production compositions use exactly 1,800 frames at 30 FPS with the outro beginning at second 58. Production requires a verified and approved script, an approved 58–60 second take, complete approved moving footage outside the dedicated branding scene, the original Y4 logo, and current design approval. Any assigned footage extending into the production outro continues behind the branding until it ends. After both orientation reviews and final approval in Video Preview, open Export Center and choose an output folder. It renders landscape and portrait MP4 masters locally and saves them together in a new Y4 folder after FFprobe verifies both. See [Phase 9 progress](PHASE_9_PROGRESS.md) for the export workflow and verification.

The interactive preview plays the existing FFmpeg proxies. The three-second motion proof uses the original approved opening footage, Remotion for visuals, and system FFmpeg to mux the approved narration. It renders at 768 × 432 landscape or 432 × 768 portrait in sandboxed Chrome or Chromium. Only one proof renders at a time, using CPU encoding, one Remotion worker, one video extraction thread, an 80 MiB frame cache, and two encoder threads. Clip timing is editable in Timeline Editor. The full final export workflow and production preview approvals are reserved for later phases. [Remotion Free License eligibility](https://www.remotion.dev/docs/license/faq)

### Launch and test

```sh
cd /home/kali/Projects/y4-video-studio
npm ci --engine-strict
npm start
```

Use the project’s pinned Node and npm versions. FFmpeg and FFprobe are needed for logo import and media preparation. The motion proof also requires an installed sandbox-capable Google Chrome or Chromium at a standard Linux path. The automated smoke test needs a desktop display.

1. Open a project with a script beginning “Ma ogtahay”. Approve a 58–60 second narration take, then plan and assign enough approved moving footage in Storyboard. Assign at least two clips to one scene to check order and cuts.
2. Open **Design Studio**. Select your project, compare the six gallery choices, and try a manual template, motion setting and transition.
3. Select **Import original Y4 logo** and choose the original PNG, JPEG or WebP. Choose upper left or right, then use **Opening** and **Outro** in both orientation previews to inspect logo placement, narration, frame adaptation, and the closing text.
4. Choose **Save design** and **Approve design**. Choose **Render three-second proof** in each format to verify the local encoder. Return to Storyboard and change an approved clip, then reopen Design Studio to see the approval become outdated.

```sh
npm run typecheck
npm run lint
npm test
Y4_VERIFY_RECORDING=1 npm test
npm run build
npm run smoke
```

Run the resumable local catalog verifier for the authored templates. It checks eight moving frames per template and orientation through the registered engine, creates a WebP poster, and writes a consolidated `report.json` plus per-orientation receipts. Receipts are reused when the renderer and recipe fingerprints and poster checksum match. The committed verification ledger and posters can seed a fresh cache.

```sh
Y4_CATALOG_BATCH_DIR=/tmp/y4-editorial-batch Y4_CATALOG_INSTALL=1 npm run catalog:batch
```

To bound a session, set `Y4_CATALOG_LIMIT` to the maximum number of new orientation jobs, or select one engine with `Y4_CATALOG_ENGINE=Remotion` or `Y4_CATALOG_ENGINE=HyperFrames`. Set `Y4_CATALOG_INCLUDE_LEGACY=1` to include the original designs. The full-size production checks use separate smoke options so catalog authoring can reuse existing master evidence.

Optionally run `Y4_VERIFY_FULL_DESIGN=1 npm run smoke` to encode and verify the complete 60-second Full HD landscape fixture. It uses local test media, takes longer than the normal smoke suite, and discards the fixture video afterward.


## Phase 7A · Narration timing and Timeline Editor

Script Editor targets about 58 seconds of natural speech. Its estimate uses the median of up to nine recent measured, approved full Charon takes with the same synthesis model and delivery/pronunciation guidance. It prefers at least two project matches and otherwise looks for compatible recordings in the local library. If fewer than two qualify, it labels the 126 words/minute fallback. Auditions, rejected takes, duplicate assets and outliers are excluded. The measured take remains linked to its original script revision. Existing voice preferences, audio and the manual Muuse fallback are preserved.

Timeline Editor saves integer frames at 30 FPS in SQLite. Each Storyboard import captures the script revision, the approved narration, and the scene and clip sequence. Undo and redo survive restart. A new edit after undo starts a new branch, and earlier revisions remain in history. An unchanged reimport leaves the current editing revision in place. Changes to Storyboard leave the saved timeline intact and offer explicit reimport. Projects without an imported timeline continue to use Storyboard for Design Studio.

The four tracks show approved narration, editable moving footage, per-scene motion, and branding. Scene-length changes shift later scenes and their clips. Clip start frames are measured from the start of the project. Source in-points are measured from the start of the source file. The playhead seeks the approved audio and a single muted video proxy. Both orientations use the same timing. The proxy view is for source inspection. Design Studio shows the motion template and original logo, with “Follow Me” at frame 1740. Missing footage, gaps, overlaps, invalid source bounds and narration mismatches must be resolved before approval. Saving an edit, undoing or redoing it requires fresh Design Studio approval.

### Manual verification with existing local media

```sh
cd /home/kali/Projects/y4-video-studio
npm start
```

1. Open **Script Editor** for an existing approved Charon project. Check the words/minute, sample count, draft estimate and measured take. Edit wording locally to see the estimate change toward 58 seconds. Use saved recordings to avoid provider requests.
2. In **Storyboard**, use the existing approved 58–60 second narration and assign enough approved moving footage for full coverage. Include two clips in one scene. Save or approve a design with the original Y4 logo in **Design Studio**.
3. Open **Timeline Editor**, select the same project and choose **Import Storyboard**. Check the four tracks and the order of both clips. Click a clip or move **Timeline playhead** and check the source proxy and audio seek. Switch **Orientation** and confirm the frame stays the same.
4. Select a clip, increase **Clip start frame** by one, then choose **Save clip**. Inspect the gap, overlap or bounds diagnostics. Choose **Undo**, then **Redo**. Close and relaunch the app to confirm the revision and history persist. Undo again to restore the valid sequence.
5. Toggle **Enable scene motion graphics** and save. Open **Design Studio**. Confirm the previous design approval is outdated, reapprove, and use **Opening** and **Outro** in both orientations. Check that the original logo and “Follow Me” appear at 58 seconds. Render a three-second proof in each orientation if desired.

Advanced automatic editing, the full production preview and export remain at later checkpoints.

## Phase 7B.1 · Content Import and ready-script production

Open **Content Import** from the sidebar, an existing project, or **Create Video**. Start from **Trending Topics**, create a **Custom Topic** project, or import **External Content** or a **Ready-to-Use Script**. A source can be Somali or English, pasted plain text or Markdown, or a UTF-8 TXT, MD or MARKDOWN file. Save the source before editing the narration. SQLite keeps the original text separately from every draft. Optional source links are public HTTPS URLs, one per line, with up to three per import.

**Use Original Script** saves the source wording as a draft without a Gemini text-generation request. Clicking it again with the same wording, source and language reuses the current revision. When applicable, explicitly check the opening option to add “Ma ogtahay?” before the chosen wording. The visual outro remains “Follow Me”. Edit the narration independently with **Save Edited Draft**. Markdown is kept as literal source text. Remove any markup you would not want read aloud from the edited narration. English material can be edited or translated to Somali for production.

**Improve with AI**, **Translate to Somali** and **Summarize for a 60-second video** send the visible narration editor text only after confirmation. They use the configured Strict Free Mode model and return editable proposals. The source remains unchanged. Local source storage supports up to 64,000 characters, Gemini proposals accept up to 16,000 characters, and saved narration drafts fit within 8,000 characters and the editor's section limits.

**Fact Check** opens Research Center with candidate factual sentences from the saved script revision. Each claim has editable public-search keywords, related source excerpts and a manual source form. The Gemini FAQ uses the public help center, and claim searches can start from the official page for the relevant feature. If a page is unavailable, paste a public HTTPS link, title and the passage you checked. Search and source entry never change the verdict for you. [Gemini Apps Help](https://support.google.com/gemini/) · [Gemini Apps limits](https://support.google.com/gemini/answer/16275805) · [Gemini Apps Privacy Hub](https://support.google.com/gemini/answer/13594961)

Save each claim as **unverified**, **partially verified**, **verified**, or **disputed**. Select at least one checked source for a verdict other than unverified. You can also exclude non-factual wording with an explanation. Local sentence and keyword matching can miss bundled claims or flag non-factual wording. Read the complete draft and compare each claim with its source context. **Return to Content Import** keeps unsaved edits and progress in the import form during that handoff. Saved verdicts, sources and rights notes survive restart. Any unresolved factual claim blocks production approval. Record reuse rights and attribution, confirm the saved wording, then save the review and approve the script. Changed wording or evidence requires fresh review.

**Continue in Draft Preview Mode** enables the saved Somali draft in Voice Studio, Storyboard, Media Library, Design Studio, Timeline Editor and Video Preview. The warning stays visible across those modules. Review a narration take for preview, plan scenes, and test the layout with approved footage. The mode is tied to the saved revision and does not run synthesis, search, or credit operations automatically. Design approval, motion proof rendering and narration export remain blocked. Final video export is a later phase and will use the verified production gate. Once you approve the script, review the narration for the approved revision before production. For unchanged wording and settings, the existing voice cache can reuse the preview audio.

**Generate Video from Content** saves the current narration as a draft or opens Voice Studio once that wording is approved. Voice generation and Google Flow have their own approval checkpoints. The production links use the same project throughout. Intelligent Footage is available in Storyboard. Video Preview plays the approved composition with the existing Remotion player and local proxies in either orientation. Final quality checks, final preview approval, delivery and publishing remain in later phases.

### Manual verification

```sh
cd /home/kali/Projects/y4-video-studio
npm start
```

1. Open **Content Import → Custom Topic** and create a project. Choose **Import Ready-to-Use Script**. Paste an original Somali narration beginning “Ma ogtahay” or load a TXT or Markdown file. Add a source name and optional public links. Click **Save original source**.
2. Click **Use Original Script**. Compare **Original imported text** and **Exact saved narration for review**. Check the word count and estimated duration. To verify hook consent, import a second source without the opening and save it once with the box clear, then save again with the box checked.
3. Click **Use Original Script** again and confirm the revision is unchanged. Open **Fact Check**, try **Find sources for this claim**, and add a source manually if needed. Select its passage and save **partially verified**. Use **Return to Content Import** and confirm production approval is blocked.
4. Choose **Continue in Draft Preview Mode**. Check the warning in Voice Studio, Storyboard, Media Library, Design Studio, Timeline Editor and Video Preview. Use the existing voice approval controls if you choose to synthesize a preview. Confirm that **Approve design**, **Render three-second proof** and narration export are unavailable.
5. Back in **Content Import → Fact Check**, finish checking every factual claim and save the verdicts. Record rights and attribution, confirm the wording and choose **Save factual and rights review → Approve imported script**. A draft with no factual claims has a separate review choice. Save a wording change to verify that the new draft requires review again.
6. Open **Voice Studio**, review the script revision and proceed using the existing TTS approval controls. Use a suitable approved take and moving footage, assign clips in **Storyboard**, and edit the sequence in **Timeline Editor** if needed. Approve the design with the original logo, then open **Video Preview**. Switch orientations and use **Opening** and **Outro** to inspect the shared composition. A live synthesis or optional Gemini rewrite uses the configured provider and requires your confirmation.

### Verify footage search and public recording

1. Launch with `npm start`. Open **Media Library**, choose a technology project, and search for `smartphone AI assistant`, `smartphone`, then `chatbot`. Check provider diagnostics, preview a selected download, reject an unsuitable clip, and use a suggested **Retry with** query.
2. Choose **Record a public website**, select **Landscape**, and enter an accessible public page for which capture and reuse are permitted. Confirm permission and click **Record website**. Check the progress and preview the pending asset. The public Gemini landing page can expose only sign-in or an unreadable shell for an anonymous recording. Use a public product or documentation page when this happens.
3. In **Storyboard**, check that a final narration scene containing only “Follow Me” has no footage picker. Import the timeline and check the branded close in Design Studio. Draft Preview remains available under its existing approval and export restrictions.

`Y4_VERIFY_RECORDING=1 npm test` exercises sandboxed Chrome against local fixtures. Adding `Y4_VERIFY_PUBLIC_RECORDING=1` also attempts capture of the public GNU GPL documentation page over HTTPS under the same robots and redirect rules.

## Thumbnail and Publishing Studio

After current production approval, Export Center can reuse same-session native orientation reviews. Thumbnail Studio saves project-specific landscape images and portrait covers with local Remotion and HyperFrames renders. Publishing Studio assembles platform packages from the two validated masters and records manually confirmed publication links. See [Phase 9 progress and manual checks](PHASE_9_PROGRESS.md).

## Drive, backups and subscriptions

Use **Drive & Backups** for local workspace snapshots, optional passphrase encryption, staged restoration and authorized Drive transfers. Use **Subscriptions & APIs** for manual plan dates, provider-reported quota snapshots, local usage, request limits and secure credential controls. See [Phase 10 setup and verification](PHASE_10_PROGRESS.md).
