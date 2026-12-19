# DESIGN.md

Subtitle Agent is a local-first subtitle studio: open a video, edit SRT or ASS with
deterministic tools, preview the result exactly, and hand the repetitive parts to a
vision-capable agent. It must feel like an editing bay, not a chat wrapper.

This document records the architecture and the design decisions behind it. It is a
living document: update it when a decision changes, and record why.

## 1. Product principles

1. **The timeline is the source of truth.** Every AI action still lands in a normal
   subtitle document that a human can inspect, diff, undo, and export without the agent.
2. **Local first.** Media, fonts, source novels, project files, and keys stay on the
   machine. There is no account, cloud project, or telemetry. Network access happens
   for agent turns, update checks against public GitHub release metadata, and
   user-requested font downloads.
3. **Deterministic before generative.** Timing shifts, overlap repair, conversion,
   cleanup, and export are local commands with zero token cost. The agent is for judgment,
   not for arithmetic.
4. **ASS is a first-class format.** Fansub typesetting depends on exact ASS semantics:
   styles, layers, `\pos`, clipping, transforms, and font resolution. SRT is a
   deliberately limited mode with a clear upgrade path.
5. **No surprise edits.** Agent runs create checkpoints, destructive batches pause for
   approval, and every changed line can be reviewed before/after.
6. **Two hosts, one product.** Desktop and browser share the domain, agent, and UI.
   Native capabilities sit behind narrow ports; no business logic lives in Rust or React.

## 2. Architecture

```
┌──────────────────────────── apps/desktop-ui (React) ────────────────────────────┐
│ Launcher · Workspace · Agent dock · Glossary · Export · Shortcuts               │
│        │ PlatformPorts (context)           │ AgentRuntime facade                │
│        ▼                                   ▼                                    │
│ adapter-tauri / adapter-web        ai-orchestrator (pure TS)                     │
│        │                                   │                                    │
│        ▼                                   ▼                                    │
│ Rust host / browser primitives      core-domain (pure TS)                       │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Packages

| Package | Responsibility | May depend on |
| --- | --- | --- |
| `core-domain` | Document AST, SRT/ASS parse/serialize, sanitize, SRT→ASS, diff/patch undo, glossary matching, mode capability filters, RAG chunking | nothing |
| `platform-ports` | Interfaces for files, media, fonts, RAG, secrets, HTTP, dialogs, updates | core types |
| `ai-orchestrator` | Provider adapters, capability registry, Zod tool schemas, ReAct loop, context compaction, frame planning | ports, core |
| `adapter-web` | File System Access / `<input>` fallback, Object URLs, canvas frame extraction, IndexedDB RAG, WebCrypto secrets | ports, core |
| `adapter-tauri` | Invoke-based implementations of the same ports | ports, core, `@tauri-apps/api` |
| `src-tauri` | Loopback media server, FFmpeg/FFprobe, font database, SQLite FTS5, keyring | — |
| `apps/desktop-ui` | Presentation, stores, keyboard model, platform wiring | everything above |

### 2.2 Key decisions

**Hexagonal ports, single DI root.** `PlatformProvider` receives one `PlatformPorts`
object and exposes it through React context. The UI never branches on `isTauri`. The only
host-specific selection lives in `apps/desktop-ui/src/App.tsx`.

**Stateless Rust where possible.** The Rust host does not own subtitle state. It exposes
media/font/rag/secret commands; the project document lives in the UI store and is saved
by the filesystem adapter. This keeps a web migration honest and prevents two sources
of truth.

**JASSUB + loopback media server on desktop.** WebView2 and WebKitGTK cannot reliably
demux MKV or range-seek `asset://` URLs. Rust binds `127.0.0.1:0`, serves byte ranges
with a per-session token, and prepares a seekable MP4 only when needed. Before that
step, the frontend probes the actual WebView decoder (`canPlayType` plus
`navigator.mediaCapabilities.decodingInfo` for HEVC 8/10-bit) and passes a
`PlaybackCapabilities` object to Rust. Direct play wins for safe MP4/WebM; otherwise
Rust uses `-c:v copy` (tagging HEVC as `hvc1`) when the WebView can decode the source
video, and only falls back to a 1920-wide `libx264 -preset ultrafast` proxy when it
cannot. Proxies are written to a `.partial` file and renamed after FFmpeg succeeds, so a
cancelled run never becomes a cached video. JASSUB renders through libass/WASM/WebGL2,
so Windows and Linux see the same typesetting. The player component uses a
`SubtitleRenderer` port-like interface and falls back to a DOM overlay if JASSUB cannot
initialize.

libmpv is deliberately not the primary player: WebView2 on the target Windows machine
hardware-decodes HEVC 10-bit MP4, so a lossless one-pass remux is enough and keeps the
single React/JASSUB canvas. `libmpv-wasm` cannot hardware-decode multi-gigabyte 4K
episodes, and native libmpv would have to own or overlay the WebView surface and input
handling. The `MediaEnginePort` boundary leaves room for a native libmpv plugin on
platforms whose WebView lacks the required decoder.

The desktop video element is `crossOrigin="anonymous"` because the media server runs on
an ephemeral `127.0.0.1` port separate from the app origin; without a CORS-clean video,
JASSUB's `VideoFrame` path throws a tainted-source error. The preview guards manual
renders until JASSUB is ready and `readyState >= HAVE_CURRENT_DATA`. Video playback is
driven by `requestVideoFrameCallback` when available (rAF fallback) and deduplicated by
video time, so a 165 Hz display does not repaint the same 24 fps frame repeatedly. Seeks
and pauses repaint once; document edits call the worker's `setTrack` to replace the
libass track in place, preserving the warm worker and loaded fonts. Font-list changes
still rebuild the worker.

**Playback stays off the render hot path.** Only `TransportTime`, `VideoScrubber` and the
waveform playhead subscribe to the 22 Hz `currentMs` updates. `PlayerStage` uses a store
subscription for external seeks, and `SubtitleGrid`/`Timeline` subscribe to the active
cue id so they re-render at cue boundaries instead of every tick.

Both scrub surfaces share one seek path in `PlayerStage`: each drag updates the preview
time and hides the libass canvas plus position/drawing handles while the frame catches
up. At most one decoder seek stays in flight; the `seeked` handler immediately applies
the latest drag target, so fast dragging never queues a backlog of stale seeks. Releasing
the pointer applies the exact position and resumes only if playback was running before
the drag. The drag owns window-level pointer listeners (not just element capture), so
leaving the bar vertically or horizontally neither stops the seek nor changes the cursor
to a no-drop state. A pending seek is reapplied after metadata and retried once if the
decoder lands far from the requested frame, so a slow WebView2 seek cannot leave the
player frozen.

**Long media never floods the timeline or saturates the host.** Display waveform
extraction picks a sample rate from the video duration (2–60 samples/s, targeting about
4,800 peaks) and the cue map downsamples that to 200 bars, keeping the loudest peak per
bucket. A 25-minute video previously produced ~92,000 DOM bars and could block the
WebView for many seconds; the timeline now stays under 200 bars. Scene/speech indexing is
deferred until playback has been idle for 12 seconds, runs on a below-normal-priority
FFmpeg process with two threads on Windows, and skips video decoding for the audio
silence pass (`-vn`). Results are cached per source and duration, so reopening the same
video does not repeat the decode. Drag sessions also clean up on window blur, visibility
change, Escape, page hide and lost pointer capture, so a missed release cannot leave the
scrub cursor or seeking state behind.

Opening a video probes metadata, detects WebView capabilities, and prepares the playback
source. Embedded font extraction starts alongside that work instead of blocking it; one
FFmpeg invocation dumps every font attachment with `-map 0:t -c copy`, avoiding a full
video decode per font. The workspace appears as soon as the playback source is ready,
and fonts join the FontStore when extraction finishes. `OpeningOverlay` covers the wait
with an indeterminate progress card, and the stage keeps a loader until the first
decoded frame; `onError` replaces that loader with a recovery message instead of leaving
an unexplained black stage.

On Windows Chromium, JASSUB's desynchronized WebGL surface can promote the underlying
video to a DirectComposition overlay that turns black after a seek. `.stage` therefore
carries `filter: opacity(0.999)`, a visual no-op that keeps the video/JASSUB subtree on
the normal compositor path.

**Browser adapter as the reference implementation.** The Vite app runs without Tauri,
using File objects and Blob URLs. That path is what e2e tests drive. Desktop-specific
behavior is tested in Rust and by mocked invoke tests.

**Deterministic edit engine.** All mutations are `SubtitleOperation[]` applied to an
immutable document. The dispatcher records inverse operations, coalesces rapid typing
into one undo entry, and returns before/after pairs for the diff UI. No direct JSON
mutation from components.

**Agent tools are narrow and typed.** The model can query pages of subtitles, inspect
frames/contact sheets, read audio activity, snap or shift timing, resolve overlaps,
edit batches, manage glossary entries and ASS styles, and convert SRT to ASS. Each tool
returns compact JSON or an image content block. Tools that require ASS are absent from
the schema in SRT mode—not just rejected at runtime—and the SRT-only conversion tool
disappears after the upgrade.

**Token economics are a product feature.** Stage 0 (scene/VAD indexing) is local, contact
sheets deduplicate nine frames into one image, queries paginate at 50 lines, glossary
injection is batch-scoped, frame images are JPEG-capped at a 1280 px long edge by
default, earlier-turn images are pruned before each new request, and long runs compact
old tool payloads. Anthropic requests cache the system prompt and tool schema. The agent
footer shows total tokens, output token speed (output tokens over accumulated successful
request time, excluding retry waits), and prompt-cache hit percentage (cached input
tokens divided by reported input tokens, with Anthropic cache reads/writes folded into
input; a dash means the provider did not report cache usage).

**Updates are a port, not a UI special case.** `UpdaterPort` has one desktop adapter
and one browser adapter. The browser always reports "not self-updatable" and links to
the latest GitHub release. The desktop adapter asks the Rust host whether this install
can self-update: installed NSIS Windows builds and Linux AppImages can; portable
builds, dev builds, `.deb`/`.rpm` installs, and macOS builds link to the release instead.
The Tauri adapter checks the signed `latest.json`, downloads with progress into the
plugin's resource, and waits for the user's restart confirmation before installing and
relaunching. Windows uses the updater's quiet install mode, so no console or installer
window appears. The release pipeline signs NSIS and AppImage artifacts with a key that
exists only in a GitHub secret, and fails the release if any required installer,
portable archive, or signature is missing.

## 3. Domain model

The canonical types live in `packages/core-domain/src/subtitle/ast.ts`.

- `SubtitleDocument` keeps `scriptInfo`, typed `AssStyle` records, `SubtitleEvent[]`,
  and `preservedSections` for unknown ASS blocks. Event IDs are UUIDs, stable across
  reordering and serialization.
- Times are integer milliseconds. ASS centiseconds and SRT commas are handled at parse
  and serialize boundaries only.
- `rawText` is the lossless text payload: override tags in ASS, basic inline markup in
  SRT. Structured editing helpers build valid tags; they do not regex-rewrite user text.
- `category` and `lastModifiedBy` are editorial metadata, excluded from file output.
- `sanitizer` repairs unclosed braces, backslash-less ASS override blocks such as
  `{an8}`/`{pos(205,175)}`, brace-wrapped `{N}` line breaks, invalid style references,
  inverted/overlapping timing, raw newlines, and illegal SRT markup while returning a
  list of issues. Repair is idempotent and valid override blocks are left untouched.
- `SRT → ASS` maps PlayRes to the video, creates a proportionally scaled `Default` style,
  translates `<i>/<b>/<u>` to ASS tags, and creates a checkpoint. It never claims to be
  reversible.

### Undo and checkpoints

`EditHistory` stores `{ forward, inverse, label, at }` operation batches. Consecutive
user edits with the same `mergeKey` inside 750 ms coalesce. Agent runs use one batch per
tool call so a run can be reverted as a unit. `Checkpoint`s are full document/glossary
snapshots at named boundaries (pre-conversion, pre-agent-run, manual), because snapshots
are simpler and safer than replaying long histories.

## 4. Agent pipeline

### 4.1 Provider layer

Adapters normalize three wire formats to one internal message/content-block model:

- OpenAI-compatible (`/chat/completions`, tools, `image_url` data URLs) for OpenAI,
  OpenRouter, LM Studio, vLLM, Ollama, and custom endpoints.
- Anthropic Messages (`/v1/messages`, tool_use/tool_result blocks, base64 images).
- Gemini `generateContent` (`functionCall/functionResponse`, inlineData images).

The registry carries no model presets. A model arrives either as a typed id or from
`GET /models` on the configured endpoint (OpenAI/OpenRouter/custom), `/v1/models`
(Anthropic), or `/v1beta/models` (Gemini); OpenRouter and Gemini contribute context,
vision, and tool metadata when they expose it. The registry still carries `vision`,
`toolCalling`, `maxContextTokens`, and `maxImagesPerTurn`, with editable switches for
endpoints that do not describe capabilities. A turn is blocked before any network call
if vision is required and the selected model is not marked vision-capable. Every
endpoint can be checked with the "test vision & tools" probe (16×16 PNG + no-op tool).

Retries: 429/5xx/network with exponential backoff and jitter, max 4, abort-aware.
401/403 and content-filter refusals surface as actionable UI states, not crashes.

### 4.2 Tool set

All modes: `get_project_overview`, `inspect_video_range`, `inspect_frame`,
`query_subtitles`, `batch_edit_subtitles`, `shift_timing`, `get_audio_activity`,
`snap_timing_to_speech`, `fix_overlaps`, `glossary_lookup`, `glossary_upsert`,
`search_source_material` (only when sources exist),
`inspect_media_streams`, `load_embedded_subtitle`, `open_video_export`,
`create_checkpoint`.

ASS only: `manage_ass_styles`, `apply_ass_typesetting`, `draw_ass_shape`,
`clean_unused_styles`.

SRT only: `convert_to_ass` (creates the pre-conversion checkpoint and unlocks ASS tools
for the next run).

Audio activity is deliberately token-light: `get_audio_activity` returns silence-analysis
text when available, or derived speech edges from a 20 samples/second waveform fallback,
plus a range-limited normalized peak envelope (at most 400 bins, widened as needed).
`snap_timing_to_speech` and the local Snap to speech quick action share
`snapEventsToSpeech`, which only moves a boundary when a speech edge is within 400 ms
and never makes a cue shorter than 350 ms. The same deterministic operations are
available to users and to the agent: shift timing, snap to speech, fix overlaps, clean
unused styles, convert to ASS, add/change/delete lines, and create checkpoints.

Font selection is constrained to real files: the picker lists installed system families
and the generated Google Fonts catalog, downloads full TTFs on demand, registers them as
embedded fonts, and passes the bytes to JASSUB. See [docs/FONTS.md](docs/FONTS.md).

Latin-only display styles (Arial, etc.) often have no CJK glyphs. When visible text
contains CJK, kana, or Hangul, `JassubPreview` loads a bundled static subset OTF as the
libass default font (`Noto Sans SC` for Chinese/Japanese, `Noto Sans KR` for Hangul) and
rebuilds the renderer with that font available. The bundled files live in
`apps/desktop-ui/public/fonts/`; Google's variable CJK TTFs are deliberately not used as
the fallback because JASSUB does not render them reliably. If a bundled file cannot be
read, system candidates such as Microsoft YaHei, PingFang SC, or Noto Sans CJK are tried.

The loop runs up to `maxStepsPerRun` (150 default, 300 maximum), or without a step limit
when the user disables the run guard in Settings; Stop still aborts immediately. The
desktop host runs FFmpeg extraction, frame JPEG encoding, contact sheets, scene analysis
and waveform extraction on blocking worker threads so the workspace stays responsive
while the agent inspects media. Tool results are compact; image results
are returned as content blocks with metadata. Failed validation is returned to the model
as a structured error for self-correction (3 attempts), and destructive batches pause
for user approval.

`query_subtitles` searches both raw text and displayed text. Override tags, `\N` line
breaks, inline HTML, entities, full-width characters, punctuation and word order do not
hide a line; results include a display-text hint for tag-heavy lines and an explicit next
offset when more lines are available.

`inspect_frame` accepts an optional normalized `crop_norm` (`[x, y, width, height]`, each
within 0–1 and contained in the frame) for partial-frame close-ups; the returned frame is
the composited source region, rendered with subtitles/grid before cropping. Desktop and
web adapters clamp to source pixel bounds. Its longest edge defaults to 1280 px and is
encoded as JPEG; the agent can pass `max_edge_px` (256–8192, never above the source or
crop's native size) when small text or fine detail genuinely needs more resolution.
`batch_edit_subtitles` update fields live in a
strict per-op `line` object (`text`, with `rawText` accepted as an alias, plus timing and
style fields); flattened top-level aliases are merged for compatibility. Empty or
unchanged updates return an error to the model instead of reporting a successful no-op.

### 4.3 Visual funnel

1. Local scene-change + silence analysis (free).
2. Contact sheet: up to 9 frames, 426×240 tiles, stamped timestamps, one 1280×720 JPEG.
3. High-res frame/crop with optional 10% coordinate grid and single source-pixel color sample.
4. Frame verification: FFmpeg + libass renders the live ASS over the frame; capped at
   3 retries per sign.

The demo/web adapter implements frame extraction with `<video>` + canvas; it cannot render
ASS over a frame, so verification is labeled "preview approximation" in web mode.

### 4.4 Finishing and embedded tracks

Video finishing is a user-confirmed command, not an agent write. `inspect_media_streams`
reads absolute ffprobe indexes; `load_embedded_subtitle` checkpoints and replaces the
document (image tracks are rejected); `open_video_export` prepares a review dialog. The
save dialog and FFmpeg mux live behind `MediaEnginePort` in the Rust host.

Softsub export stream-copies into MKV, can replace or retain individual subtitle tracks,
and writes selected fonts as `-attach` attachments. Final-video export never re-encodes
the picture; it preserves the source video and audio streams. See
[docs/MEDIA_EXPORT.md](docs/MEDIA_EXPORT.md).

## 5. UI and interaction design

### 5.1 Visual direction: "night-shift cue desk"

The reference is a physical editing bay: graphite surfaces, film-strip perforations,
china-marker yellow cue marks, and mono timecodes. It is dense, rectilinear, and calm.
We deliberately avoid the SaaS-card look, gradient glow, and dashboard chrome.

**Palette**

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#0B0D10` | App shell / void |
| `--panel` | `#13161C` | Panels, dock |
| `--raised` | `#1B1F27` | Inputs, selected cards |
| `--line` | `#272C36` | Hairlines, dividers |
| `--ink` | `#E8EAEE` | Primary text |
| `--muted` | `#8D96A6` | Secondary text |
| `--yellow` | `#FACC15` | Active cue, focus, primary action |
| `--yellow-dim` | `#EAB308` | Hover |
| `--ok` | `#22C55E` | Synced / verified |
| `--warn` | `#F97316` | Overlap / timing warning |
| `--danger` | `#EF4444` | Error / deletion diff |

Yellow is a **cue**, not a theme: active line, playhead, primary action, agent-modified
gutter. Large yellow fills are limited to one primary button per screen and the playhead.

**Type**

- UI: Inter variable, rem-based type scale on a 16.5–18 px adaptive root (13.8–15.5 px
  body), tight but generous line height; headings sentence case with slight negative
  tracking. Controls keep a 34 px primary hit target.
- Data: JetBrains Mono variable for timecodes, tags, token counts, hex colors, and IDs.
  Tabular numbers everywhere. No fake small caps or tracked-out eyebrow labels.
- Scale: 11 / 12 / 13 / 15 / 20 / 28 px. The product title is the only 28 px moment.

**Shape and depth**

- 2–3 px radii, 1 px hairlines, almost no shadows. Depth comes from surface steps and
  inset borders, not blur.
- Film perforation motif appears only on the timeline strip and section headers, never as
  decoration everywhere.
- Status dots and left gutters encode state; icons are 16 px stroke icons.
- **Mark.** A graphite rounded tile holding a yellow film gate, two caption lines, and a
  second cue below it. The same geometry is used at 27 px in `BrandMark` and at every
  installer icon size; no lettering that turns to mush at 32 px.

**Motion**

- One 160 ms fade/slide on workspace entry; active line scrolls into view smoothly.
- Playhead and waveform use direct frame updates, not React state at 60 Hz.
- `prefers-reduced-motion` removes non-essential transitions. No looping decoration.

### 5.2 Screens

**Launcher.** A focused work surface over the void: a large drop zone with a film-strip
edge, three explicit slots (video required, subtitle optional, source optional), format
choice, and a compact recent-projects rail. The provider health pill is honest: green
"Vision ready", yellow "Configure a vision model", red "Key rejected". A "Load studio
demo" link opens a fully populated project for evaluation. Recent sessions reopen the
saved desktop path directly; the browser asks for the file only after an explicit
"Choose video" action, because it cannot retain a local handle across reloads.

**Workspace.** Four zones:

```
┌ command bar: file · format pill · quick actions · undo/redo · export · provider ┐
├───────────────────────────────────────────────┬─────────────────────────────────┤
│ video stage + JASSUB overlay + transport      │ agent dock                       │
│ cue ruler / waveform / scene ticks            │  conversation + tool cards       │
├───────────────────────────────────────────────┤  diff previews                   │
│ subtitle grid (virtualized) │ inspector       │  prompt templates + composer     │
└───────────────────────────────────────────────┴─────────────────────────────────┘
```

- Grid columns adapt to mode. SRT hides layer/style/margins/effect. Active row gets a
  yellow cue tab and the video seeks on click. Agent-modified rows get a yellow gutter
  and an inline "review" affordance.
- The grid toolbar imports an ASS/SRT file in place. Import resets undo history but
  stores a checkpoint first, so the previous edit remains recoverable.
- Inspector edits the selected event's timing, style, and raw text, with a live tag
  parser hint. In SRT it becomes an upgrade explainer card.
- Agent dock streams steps as compact cards: thinking line, tool name + args summary,
  thumbnails, result summary, and before/after diffs. Stop leaves partial edits with
  "Keep" or "Roll back".
- Quick actions are deterministic and never call a model: shift ±100 ms, snap to speech,
  resolve dialogue overlaps, clear unused styles, convert, export. The bar wraps onto
  extra rows instead of hiding actions behind horizontal scrolling. Overlap resolution
  leaves layered signs, drawings and karaoke untouched. The timing, overlap, cleanup and
  conversion actions are also typed agent tools.
- Transport controls sit below the video canvas, not over it, so bottom-aligned libass
  subtitles and direct-position handles are never covered by the scrubber or buttons.
- The prompt panel is collapsible. It includes combined translation + typesetting,
  dialogue polish, and a timing/style audit alongside the original four prompts.

**Glossary.** Table with lock toggles, category filters, inline editing, and "used in
current range" highlighting. Locked rows reject agent writes and explain why.

**Source material.** Drop `.txt`, `.md`, `.epub`, `.pdf`; show chapter/chunk counts,
index status, and a searchable result list with source excerpts.

### 5.3 Keyboard model

`Space` play/pause · `,`/`.` step frame · `J/K/L` shuttle · `Ctrl/Cmd+Z` undo ·
`Ctrl/Cmd+Shift+Z` redo · `Ctrl/Cmd+K` focus agent · `Ctrl/Cmd+S` save ·
`Ctrl/Cmd+E` export · `Enter` edit active line · `Esc` close overlay/diff ·
`Alt+↑/↓` move selection.

Shortcuts are ignored while typing in inputs. The full map is in
`apps/desktop-ui/src/shortcuts/`.

### 5.4 Accessibility

Visible 2 px yellow focus ring, semantic buttons, labels on icon-only controls,
`aria-live` for agent status and save state, contrast ≥ 4.5:1 for body text, and a
non-color-only cue for warnings (icon + text). The grid is keyboard-navigable and
announces the active line's timecodes.

## 6. Failure handling

| Failure | Behavior |
| --- | --- |
| 429/503/network | Backoff with jitter (honors Retry-After); the agent dock shows the retry attempt and wait, then resumes; a final failure stays visible with a Retry button |
| Bad key / refusal | Banner names the provider and next action; session stays alive |
| Context overflow | Compact old tool outputs, shrink query page, retry once |
| Invalid tool call / ASS | Zod + sanitizer errors returned to model; 3 attempts; then stop |
| Mass deletion | Pause before commit when >20% or >25 lines deleted; explicit approve |
| Runaway loop | Step cap + Stop; choose keep partial or roll back checkpoint |
| Encoding weirdness | BOM/UTF-16/Shift-JIS/GBK/1252 detection; import report lists repairs |
| Unsupported codec | Desktop remux/proxy; web shows a clear compatibility notice |
| Missing font | Three-tier resolution; warning badge; bundled Noto fallback |
| Update check fails | Settings shows the error and keeps the check button; editing is unaffected |
| Update signature invalid | Tauri's updater refuses the install; app keeps running on the current version |
| Update unsupported | Portable, `.deb`/`.rpm`, dev, web, and macOS builds show **View release** |

## 7. Testing strategy

- **Domain**: round-trip and malformed fixtures for ASS/SRT, conversion invariants,
  sanitizer repairs, undo/redo/coalescing, glossary matching, mode filtering, chunking.
- **Agent**: mocked fetch for each provider, tool schema validation, retry/abort,
  compaction, frame-planning math, destructive-edit guard.
- **Adapters**: pure helpers (encoding, range parsing, frame math) and jsdom/IndexedDB
  integration for secrets/RAG.
- **Updates and releases**: mocked `UpdaterPort` tests for progress and restart
  confirmation, static panel tests for each state, Web adapter tests for the GitHub
  release check, and Node tests that verify the release-notes tables and signed
  `latest.json` output against fixture assets.
- **UI**: component tests for the editor invariants; Playwright e2e against the built
  app for launcher → demo project → edit → convert → export, and agent demo run.
- **Rust**: `cargo test` for range parser, font matching, RAG search; `cargo check` for
  Tauri commands.

## 8. Status and roadmap

The current implementation is the **initial vertical slice plus the desktop hardening
pass**:

- Complete domain core, 3 provider adapters, tool loop, browser adapter, Tauri host,
  web UI, docs, unit tests, and Playwright demo flows.
- JASSUB is the primary renderer: it attaches to real `<video>` elements and uses
  canvas-only manual rendering for the deterministic demo stage. Video mode repaints on
  seeks and pauses, drives playback with `requestVideoFrameCallback` (rAF fallback) with
  duplicate-time suppression, and updates the libass track in place on document edits
  without rebuilding the worker. The paused preview therefore matches the current ASS
  document. A typographic DOM overlay is the fallback when WebGL/workers/WASM are
  unavailable or a render fails.
- The Rust host implements tokenized range streaming, system/embedded font resolution,
  FFprobe metadata, frame/contact-sheet/waveform extraction, frame-render verification,
  OS keyring secrets, and SQLite FTS5 source search.
- Playback hardening: the WebView's codec support is probed first; MKV and supported
  HEVC/AC3 sources are remuxed losslessly into a cached, seekable MP4, while unsupported
  codecs get a faster 1920-wide H.264 proxy. Embedded fonts are demuxed without decoding
  video, and proxies are published atomically. The cache is pruned to 1.5 GB.
  FFmpeg/FFprobe are bundled sidecars and a managed copy can be updated from a
  SHA-256-pinned manifest in Settings.
- ASS editing: `\pos`/`\move` handles are draggable over the video, karaoke syllables
  have a structured duration editor, and vector drawings get a PlayRes preview,
  validation, scaling, and draggable path points.
- The desktop window is created from `tauri.conf.json` and builds into `src-tauri/target`;
  the earlier Rust-side window creation and `%LOCALAPPDATA%` build workaround were removed
  in 1.1.0.
- Application updates: Windows NSIS installs and Linux AppImages self-update from the
  signed `latest.json` manifest; Settings shows an update indicator, download progress,
  and restart confirmation. Portable and unsupported builds link to the release.
- Release automation: `release.yml` runs on `v*` tags or manual dispatch, adds commits
  since the previous tag to `CHANGELOG.md`, builds signed Windows NSIS/MSI + portable
  zip and Linux AppImage/deb/rpm + portable tar.gz, and publishes the release with
  generated download tables, `latest.json`, `CHANGELOG.md`, and `SHA256SUMS.txt`.
- Web RAG uses IndexedDB + BM25-style scoring. Vector embeddings are optional; the
  desktop host stores vectors and fuses with RRF when provided.
- Web playback uses the browser decoder first and lazily falls back to a single-thread
  `ffmpeg.wasm` remux/transcode for MKV, AVI, and unsupported codecs. The core is
  configurable with `VITE_FFMPEG_CORE_BASE_URL`; see [docs/WEB_MEDIA.md](docs/WEB_MEDIA.md).
- Not yet: collaborative editing, OS code-signing/notarization of installers, and a
  production CORS relay for web.
