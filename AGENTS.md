# AGENTS.md

Guidance for anyone (human or agent) changing Subtitle Agent. Keep this file short,
specific, and current. If a rule here is wrong, fix it in the same change that proves it.

## Product in one line

A local-first subtitle studio for SRT and ASS: deterministic editing, JASSUB-accurate
preview, and an AI agent that can inspect video, edit subtitles, and typeset signs
without ever bypassing the document model.

## Repository map

```text
packages/core-domain/     Pure TS: parsers, sanitizer, converter, undo, glossary, modes
packages/platform-ports/  Typed port interfaces only; no implementations (includes UpdaterPort)
packages/ai-orchestrator/ Providers, tool schemas, agent loop, frame planning, RAG chunking
packages/adapter-web/     Browser adapters (Blob URLs, canvas frames, ffmpeg.wasm remux, IndexedDB)
packages/adapter-tauri/   Desktop adapters (invoke into src-tauri)
apps/desktop-ui/          React 19 + Vite + Zustand UI; the only place DOM lives
src-tauri/                Rust host: local media server, FFmpeg, fonts, SQLite, keyring
tests/                    Cross-package tests and fixtures
e2e/                      Playwright flows against the built web app
.github/workflows/        release (v* tags or manual dispatch) and manual desktop builds
.agents/skills/           Workspace-pinned agent skills (frontend, Tauri, Vitest, React)
```

## Non-negotiable boundaries

1. `core-domain` and `ai-orchestrator` are pure TypeScript: no DOM, no `window`,
   no Node built-ins, no Tauri imports, no network calls. They take ports and plain data.
2. React components never import `@tauri-apps/api`, `@tauri-apps/plugin-*`, call `invoke`,
   touch FFmpeg, or call provider SDKs. Everything goes through `PlatformPorts` or the
   orchestrator. Updates use `UpdaterPort`, never plugin APIs from the UI.
3. Adapters translate only. Business rules belong in `core-domain`; retry,
   backoff, token budgeting, and tool execution belong in `ai-orchestrator`.
4. The Rust host owns native media, fonts, keyring, and SQLite. It must not contain
   subtitle parsing or conversion rules.
5. `tests/architecture.test.ts` enforces rule 1 and scans UI imports. Update it
   intentionally, never by weakening the pattern.

## Commands

```bash
npm install              # npm workspaces; local cache configured in .npmrc
npm run dev              # Vite UI at http://localhost:5173 (web adapter + studio demo)
npm test                 # Vitest unit/integration tests
npm run typecheck        # strict TypeScript, no emit
npm run check            # typecheck + tests + production UI build
npm run check:rust       # cargo check for the Tauri host
npm run e2e              # Playwright (install browsers first if needed)
npm run tauri:dev        # desktop app (requires Rust + Tauri prerequisites)
npm run tauri:build      # MSI/NSIS, AppImage/deb, or macOS bundle
npm run package:portable # portable directory + zip (Windows) or tar.gz (Linux/macOS)
npm run changelog -- --version=1.2.0  # add commits to CHANGELOG.md + release-changes.md
npm run ffmpeg:ensure    # fetch gitignored FFmpeg/FFprobe sidecars for this target
npm run ffmpeg:manifest -- --version=9.1 --base-url=…  # release manifest
npm run fonts:sync       # regenerate apps/desktop-ui/src/data/google-fonts.json
```

A change is done only when `npm run check` passes and any new user-visible path has
either a component test or an e2e assertion. Rust changes additionally require
`cargo check --manifest-path src-tauri/Cargo.toml`.

## Coding conventions

- TypeScript strict mode. Prefer discriminated unions and `readonly` data. Avoid `any`;
  use `unknown` plus a narrow parser at boundaries.
- IDs are stable UUIDs. Never use array indices as React keys or patch identities.
- Time is integer milliseconds internally. Serialize SRT/ASS only at the edge.
- Subtitle mutations go through `applyOperations` / the project dispatcher so every
  change produces inverse patches, a checkpoint-able document, and a dirty flag.
- Parsers report issues instead of throwing on a single malformed line. Fatal errors
  are reserved for unreadable files.
- ASS is the lossless source of truth. SRT import is an explicit lossy upgrade;
  preserve unknown ASS sections in `preservedSections`.
- Match the existing visual language: graphite surfaces, hairline borders, yellow used
  for active cues only, mono for timecodes. No new component library.
- User-facing copy is sentence case, active voice, and specific about recovery
  ("Check API key", not "Something went wrong").

## Testing rules

- Pure domain functions: table-driven Vitest tests, including malformed input.
- Agent/provider code: mock `fetch`; assert request shape, retry, abort, and tool errors.
- Browser adapters: jsdom + fake-indexeddb, or pure functions extracted from adapters.
  ffmpeg.wasm command/caching tests use an injected fake runtime, never a network core.
- UI: Testing Library for interactive invariants; e2e for the full demo project.
- Updater: mock `UpdaterPort` for check/progress/restart/link states; release scripts
  have standalone tests for exact asset names and updater signatures.
- Never delete a test to make a change pass. If behavior intentionally changes,
  update the test name and assertion together and explain why in the commit.

## Security and secrets

- API keys are never written into project JSON or logs. Web uses WebCrypto-backed
  IndexedDB; desktop uses the OS keyring via `src-tauri`.
- Provider base URLs may be local (Ollama/vLLM). Do not add telemetry or remote logging.
- Treat model output as untrusted: validate every tool call with Zod, run the
  sanitizer before commit, and cap destructive batches.
- Media is served from a loopback-only server with a per-session token, strict
  Range handling, and no directory traversal. Never bind to `0.0.0.0`.
- FFmpeg/FFprobe binaries are build inputs and are gitignored. The app may only execute
  them from the managed app-data copy, an explicit env path, the bundled sidecar, or PATH.
  Never download an update without a full SHA-256 and size check.
- Playback proxies live under the app cache and are disposable. Never write a proxy next
  to the source media or into the bundle.
- Final-video exports are user-confirmed: the save dialog chooses the path, the source
  file is never overwritten, and agents may prepare an export plan but never write media.
- Web media is processed in the tab. The ffmpeg.wasm core may be fetched from the pinned
  CDN or a same-origin copy; never upload source media to a relay or logging service.
- The desktop window uses Tauri's normal configuration in `tauri.conf.json` and builds
  into the workspace `src-tauri/target`; do not reintroduce a custom dev target or
  Rust-side window creation.
- App updates are signed with the Tauri updater key. The private key is kept in the
  `TAURI_SIGNING_PRIVATE_KEY` GitHub secret and the maintainer's local `~/.tauri` folder;
  never commit it. Installed NSIS Windows builds and Linux AppImages self-update through
  `latest.json`; portable, dev, deb/rpm, web, and macOS builds show a link to the latest
  release instead. Keep the updater's Windows install mode quiet and never add a
  console window to the update/relaunch path.
- The release workflow (`release.yml`) runs only on `v*` tags or manual dispatch. It adds
  commits since the previous tag to `CHANGELOG.md`, builds signed installers and portable
  archives for Windows and Linux, fails if a required artifact/signature is missing, and
  publishes the release, `latest.json`, `CHANGELOG.md`, and `SHA256SUMS.txt`.

## Git and commits

- Work on a branch for multi-step changes. Keep commits coherent: domain, adapters,
  UI, tests, docs. Do not commit `.cache`, build output, keys, or sample media.
- Commit messages: `feat(core): ...`, `fix(agent): ...`, `docs: ...`, `test: ...`.
- Before pushing, run `npm run check`, inspect `git diff --stat`, and confirm no
  generated files are staged.
