# Y4 Video Studio master specification

## Platform and purpose

Build a production-quality AI-assisted desktop application for professional faceless Somali technology, AI, cybersecurity, software, and gaming videos. Target Kali Linux x86_64 on an Intel Core i5-4300U (2 cores, 4 threads), 16 GB RAM, 12 GB swap, and 73 GB available storage. Target Node.js v24.22.2, npm 12.2.0, FFmpeg 9.0.2, and Git 2.53.0. Keep resource use conservative and assume CPU rendering unless acceleration has been tested successfully.

Use Electron, React, TypeScript, SQLite, Google Gemini API, Remotion, FFmpeg, Edge TTS, Playwright, yt-dlp for authorized downloads, and Git. Verify compatibility before installing stable open-source dependencies. Deliver a Linux x86_64 .deb installer in Phase 10.

## Desktop workspace

Provide a responsive, lightweight, premium dark interface with Sky Blue accents. Include Dashboard, Create Video, AI Assistant, Trending Topics, Projects, Research Center, Script Editor, Media Library, Voice Studio, Storyboard, Timeline Editor, Video Preview, Thumbnail Studio, Export Center, AI Memory, API Usage, System Health, and Settings. Clearly mark unfinished functionality.

## Gemini assistant and Strict Free Mode

Gemini is the sole AI provider. Support natural Somali and English conversations, idea descriptions, questions, research requests, website links, image/document/audio/video uploads, editing instructions, changes to individual scenes, and approvals and rejections. Assistant actions must use validated structured tools. Keep the API key out of renderer processes, logs, source, and Git history. Never run AI-generated shell commands.

Prioritize local processing and free services. Strict Free Mode requires a free-tier Gemini project without paid billing. No paid integrations, automatic paid fallback, or billing activation. Monitor observed API usage, cache requests, deduplicate requests, and enforce configurable conservative limits. Handle rate limits and quota exhaustion, save progress, allow later resume, and regenerate only rejected components. Gemini limits may change. Distinguish measured usage from estimated remaining quota and support an unknown remaining quota.

## Research and Somali script

Cover AI, cybersecurity, technology news, gaming news, and software and applications. Suggest up to 10 relevant trends daily on request or when the cache needs refreshing. Accept arbitrary custom topics through AI Chat. Prioritize official and reliable sources. Persist source URLs, publication dates, research notes, and factual claims. Never fabricate research, sources, or verified facts.

Generate original, natural Somali narration for a 60-second video beginning with “Ma ogtahay...”. Use natural grammar, accessible vocabulary, accurate English technical terminology, and natural pacing without awkward pauses. Avoid plagiarism. Match spoken duration to the final video and support script preview and editing. Voice generation requires script approval.

## Voice and footage

Use the Somali-capable Gemini TTS model in Strict Free Mode after a user approves a test. Keep Edge TTS `so-SO-MuuseNeural` as the manual fallback. Support a pronunciation dictionary, supported pronunciation corrections, natural speaking speed, duration measurement, preview, scene-level regeneration, and automatic synchronization. Aim for natural Somali and accurate English technical terms. Verify pronunciation by testing before making accuracy claims. Mute source footage by default. Use no background music or automatic bottom subtitles.

Support web media discovery, browser automation, website screen recording, authorized downloads, local media import, metadata inspection, and AI-assisted selection. Use real moving footage when required. Record actual authorized website or application demos for tutorials and comparisons where technically feasible. Prefer official or authorized gameplay and trailers. Respect authentication, DRM, access controls, and download restrictions. Store source URLs, permission records, and attribution requirements. Inform the user when suitable footage is unavailable. Avoid unrelated replacements and fabricated demonstrations.

## Motion design and editing

Compose and render with Remotion and FFmpeg. Combine Floating Interface Design, Cinematic Showcase, Fluid Motion Design, and Dynamic Comparison. Use Sky Blue #38BDF8, Light Blue #E0F2FE, White #FFFFFF, green and black accents, and red for meaningful warnings. Use the original user-supplied Y4 logo. End every video with branded animated “Follow Me” text.

Use animated gradient backgrounds, floating video frames, smooth shadows and depth, cinematic movement, smooth zoom and pan, subtle 3D perspective, premium transitions, dynamic scene layouts, animated website demos, and split-screen comparisons. Keep text minimal and moving footage central. Avoid static slide presentations and repetitive scene layouts.

Support a manual timeline and an AI editing assistant. Select, trim, reorder, and replace footage by scene. Edit text, adjust animation, synchronize audio, regenerate individual scenes, undo and redo, and access project version history. Scene edits must avoid whole-video regeneration.

## Production workflow

Approval Mode is the default. Also offer optional Fully Automatic and Manual modes. Provide Approve, Edit, Regenerate, Pause, Resume, and Cancel where appropriate. Enforce each required checkpoint before advancing.

1. Topic and research.
2. Script approval.
3. Storyboard, footage, and design approval.
4. Voiceover preview and approval.
5. Low-resolution video preview and approval.
6. Final rendering.
7. Thumbnail approval.
8. Platform-specific export.

## Thumbnails and exports

Produce exactly 60 seconds at 30 FPS (1,800 frames) in H.264 MP4 with AAC audio. Render two compositions where possible, with identical narration, content, scene timing, and footage. Adapt layouts for each aspect ratio.

| Platform | Dimensions | Aspect ratio |
| --- | --- | --- |
| TikTok | 1080 × 1920 | 9:16 |
| YouTube Regular | 1920 × 1080 | 16:9 |
| Facebook Regular | 1920 × 1080 | 16:9 |
| Instagram Regular | 1920 × 1080 | 16:9 |

Reuse the landscape render for the three landscape channels. Provide separately labeled platform files, titles, descriptions, hashtags, and thumbnails. Exclude dedicated Shorts and Reels exports. Platforms may independently classify uploads. Publishing is manual and the application never connects social accounts or uploads automatically.

Select thumbnail design by topic using authorized footage frames, local graphics, Y4 branding, minimal compelling text, and platform-appropriate dimensions. Avoid misleading clickbait and paid image generation APIs. Require thumbnail approval before final export.

## Data, performance, and setup

Store user-approved branding, preferred and rejected styles, narration, pronunciation, editing, project-specific instructions, and permanent production rules in local SQLite memory. Provide review, edit, and delete. Memory is stored preference data independent of model training.

Support autosave, crash recovery, resumable stages, project and conversation histories, media caching, safe temporary cleanup, multiple projects, hardware detection, sequential render jobs, and conservative CPU and RAM usage. Default to 480p previews and 1080p finals. Start with a maximum render concurrency of two and reduce under resource pressure. Use hardware acceleration only after successful tests. Preserve original media during cleanup.

The first-launch wizard initializes the database and project folders, inspects hardware, disk and dependencies, requests the Gemini API key, and tests Gemini connectivity, the Muuse voice, FFmpeg, and rendering. Request explicit permission for system package installation. Provide actionable diagnostics and a system health dashboard.

## Development and delivery

Inspect the repository before changes, protect unrelated files and existing projects, avoid unnecessary global installs, and obtain explicit permission before sudo or system package installs. Avoid paid services, fabricated test results, and fake features. Use modular code, automated tests, secure IPC, validated external inputs, context isolation, renderer sandboxing, and disabled renderer Node integration. Document decisions and maintain Git version control. Follow the ten phases in ROADMAP.md and pause for user authorization after each.
