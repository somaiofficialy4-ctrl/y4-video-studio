# Y4 Video Studio

Y4 Video Studio is a desktop workspace for planning faceless Somali video projects. Phase 1 includes a dashboard, a project brief editor, a saved-project list, settings, and system diagnostics.

## Run Phase 1 on Kali Linux x86_64

Use Node.js 24, npm 11 or newer, and a graphical desktop session. From the repository root:

```sh
npm ci --engine-strict
npm start
```

Electron requires access to its Linux binary download on first installation or launch. Run the app as a normal desktop user with Chromium sandbox support enabled. If the desktop fails to open, check terminal output and the host's Electron system requirements.

Use **Create Video** to enter a title, category, and notes. Select a saved project from Dashboard or Projects, edit its brief, and choose **Save project**. Changes persist after a successful save. **System Health** reports local hardware, disk space, and dependency versions. Production mode and render concurrency are stored preferences for later phases.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run smoke
```

The desktop smoke test needs a graphical display. It launches the packaged frontend in Electron and uses an isolated temporary SQLite database.

## Architecture

- **Main** owns SQLite, startup, and local system probes. SQLite uses the Node.js runtime bundled with Electron, schema versioning, write-ahead logging, parameterized queries, and project revisions to detect stale saves.
- **Preload** exposes a fixed typed bridge. Main checks the requesting frame, validates project and settings payloads, and keeps database access outside the renderer.
- **Renderer** uses bundled React, a local-only content security policy, context isolation, and Chromium sandboxing. Hardware acceleration is disabled for Phase 1.
- Project data is stored in Electron's per-user data directory under `studio.sqlite`. Use a SQLite-aware backup tool or close the app before copying the database.
- The sidebar uses a text Y4 monogram until the original branding asset is supplied. Planned production screens display their current status.

See [MASTER_SPEC.md](MASTER_SPEC.md) for requirements and [ROADMAP.md](ROADMAP.md) for phase boundaries.
