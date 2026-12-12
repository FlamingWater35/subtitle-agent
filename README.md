# Subtitle Agent

A local-first subtitle studio for **SRT** and **ASS**: deterministic editing, an exact
libass preview, and a vision-capable agent that can inspect the frame, edit lines, and
typeset signs without ever bypassing the document model.

![Launcher](docs/screenshots/launcher.png)

![Workspace](docs/screenshots/workspace.png)

## Why it exists

Most subtitle tools force a choice between a precise typesetting surface and a chat
assistant that can only see text. Subtitle Agent keeps both in one workspace:

- **ASS is the source of truth.** Styles, layers, override tags, and unknown script
  sections round-trip through a typed AST. SRT is a deliberately limited mode with a
  one-click, checkpointed upgrade path.
- **The preview is the render.** JASSUB (libass compiled to WASM) paints the demo stage
  and real video in a WebGL canvas. A typographic DOM overlay is the fallback if WebGL or
  workers are unavailable.
- **The agent is bounded.** It gets a narrow, Zod-validated tool schema. Every batch runs
  through the sanitizer, creates a checkpoint, and can be reviewed line by line.
- **Everything local.** Media, fonts, source novels, projects, and keys stay on the
  machine. There is no account, cloud project, or telemetry.

The Vite app runs today in a browser with the reference web adapter. The Tauri v2 host
adds native dialogs, an OS keyring, a tokenized loopback media server, FFmpeg frame
inspection, system font resolution, and SQLite FTS5 source search.

## Quick start

Requirements: Node.js 22+, npm 10+, and (for the desktop host) Rust 1.77+ plus the
platform Tauri prerequisites. FFmpeg is optional for the demo and required for probing
and inspecting real media.

```bash
npm install
npx playwright install firefox   # once, for e2e
npm run dev            # http://localhost:5173 — web adapter + studio demo
npm run tauri:dev      # desktop shell (requires Rust + Tauri prerequisites)
```

Open **Open the demo project** to explore the full editing workspace without a video or
API key. The synthetic stage is 42 seconds long and uses a real ASS document, so the
subtitle canvas, timeline, diff review, glossary, export, and shortcuts all work.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm test` | Vitest domain, provider, adapter, and store tests |
| `npm run typecheck` | Strict TypeScript, no emit |
| `npm run check` | Typecheck + tests + production UI build |
| `npm run e2e` | Playwright flows against the Vite app |
| `npm run build:ui` | Production UI bundle |
| `npm run tauri:build` | MSI/NSIS or AppImage/deb, platform dependent |
| `cargo check --manifest-path src-tauri/Cargo.toml` | Rust host compile check |

## Using the agent

1. Open **Settings** and choose a provider: OpenAI, Anthropic, Google Gemini, OpenRouter,
   or any OpenAI-compatible endpoint (Ollama, vLLM, LM Studio).
2. Choose a vision-capable model and save an API key. Keys are stored through the
   platform secret store: the OS keyring on desktop, AES-GCM WebCrypto on web. Project
   JSON only carries a key reference.
3. Run **Test vision & tool call** to probe the endpoint with a tiny image and a no-op
   tool. The Send button is blocked before the first request if the model is not
   vision-capable.
4. Use a template or ask for a concrete change. The agent can query pages of lines,
   shift timing, inspect contact sheets, request a high-resolution frame, burn in the
   current ASS for verification, edit batches, and manage glossary entries and styles.

The demo project ships with two agent-touched sign lines so **Review 2 changes** and the
Diff inspector are available without a key. Provider calls are the only network requests
the app makes, and they happen only when you press Send.

## Architecture

```text
apps/desktop-ui/          React 19 + Vite + Zustand UI, stores, shortcuts, JASSUB
packages/core-domain/     Pure TS: ASS/SRT AST + parsers, sanitizer, SRT→ASS,
                          diff/patch undo, glossary matcher, mode capabilities, RAG chunker
packages/platform-ports/  Typed boundaries: files, media, fonts, documents, RAG, secrets, HTTP
packages/ai-orchestrator/ Provider adapters, capability registry, tools, ReAct loop,
                          compactor, frame planner
packages/adapter-web/     File handles, Blob URLs, canvas frames, IndexedDB RAG, WebCrypto
packages/adapter-tauri/   invoke-based implementations of every port
src-tauri/                Tauri v2 host: loopback media/font server, FFmpeg, SQLite, keyring
tests/                    Architecture and cross-package invariants
e2e/                      Playwright flows
.agents/skills/           Workspace-pinned frontend, Tauri, Vitest and React guidance
```

The React tree never imports `@tauri-apps/api`, calls FFmpeg, or touches a provider SDK.
`PlatformProvider` injects one `PlatformPorts` object. `core-domain` and
`ai-orchestrator` are pure TypeScript and run unchanged in a future web host.

### Desktop media path

- Rust binds Axum to `127.0.0.1:0` and requires a per-session token in every path.
- Video bytes are served with `Accept-Ranges` and `206 Partial Content`; media IDs are
  registry lookups, never caller-supplied filesystem paths.
- Font files resolve from the system font database and are exposed through the same
  tokenized server.
- FFprobe supplies resolution, FPS, codecs, duration, and embedded font names. FFmpeg
  extracts frames, composes contact sheets, detects scenes/silence, samples colors, and
  burns in the current ASS for closed-loop verification.
- If a container/codec is not WebView-native, `needsProxyRemux` is reported in metadata.
  Automatic remux/transcode is the next desktop hardening step; the current build serves
  the source file and labels the condition in the UI.

### Agent token funnel

1. Local scene-change and silence index (zero model tokens).
2. Up to 12 frames tiled into one contact sheet, with timestamps and frame metadata.
3. A single timestamped crop with optional 10% coordinate grid and color sample.
4. Burn-in verification capped at three retries per sign.

Old image payloads are compacted out of long sessions while their text summaries remain.

## Testing

```bash
npm run check
npm run e2e
cargo test --manifest-path src-tauri/Cargo.toml
```

- Domain tests cover ASS/SRT round-trips, malformed lines, sanitizer repairs, conversion
  invariants, patch undo/redo/coalescing, glossary conflicts, mode filters, and chunking.
- Provider tests mock `fetch` and assert wire format, retry/backoff, abort, tool errors,
  and context compaction.
- Browser adapter tests run in jsdom with fake-indexeddb.
- Playwright covers launcher → demo → libass canvas → line edit/undo/redo → export →
  settings → transport and keyboard focus.
- Rust unit tests cover HTTP Range parsing. `cargo check` verifies every command.
- `tests/architecture.test.ts` fails if core/agent code imports DOM, Node, or Tauri, or if
  React reaches around the ports.

Test artifacts and local traces are gitignored. Screenshots in `docs/screenshots/` are
regenerated by `node scripts/shot.mjs` against the dev server.

## Configuration and privacy

- Provider base URLs may be local; no telemetry or remote logging is added.
- API keys are never written to project JSON or logs. Web uses an AES-GCM key in
  IndexedDB; desktop uses the OS keyring.
- The media server binds only to loopback and shares no directory listing.
- Media and source documents are read only when you open or index them.
- Fonts are resolved by family name; no font files leave the machine.

## Status

This is the initial vertical slice, and it is deliberately honest about its edges:

- Implemented: lossless SRT/ASS domain, checkpointed conversion, virtualized editor,
  libass preview, browser and Tauri adapters, OpenAI/Anthropic/Gemini/OpenRouter/custom
  providers, the bounded tool loop, glossary locking, source ingestion and hybrid RAG,
  desktop keyring/media/font/RAG commands, Playwright coverage.
- Requires local FFmpeg: probing media, frame extraction, contact sheets, waveform,
  scene analysis, and burn-in verification.
- Next: automatic remux/proxy for non-WebView containers, full ASS vector drawing (`\p`)
  editing, karaoke timing UI, interactive `\pos` drag handles, installer signing, and the
  `adapter-web` ffmpeg.wasm pipeline.

See [DESIGN.md](DESIGN.md) for the deeper decisions and [AGENTS.md](AGENTS.md) for the
repository's change rules. Licensed under MIT.