<p align="center">
  <img src="assets/icon-source.png" alt="Subtitle Agent Icon" width="128">
  <h1 align="center">Subtitle Agent</h1>
  <p align="center">
    A local-first subtitle studio for SRT and ASS. Edit with deterministic operations, preview exact libass typesetting, and let a vision-capable agent inspect frames, edit batches, and typeset signs without ever bypassing the document model.
    <br>
  </p>

  <p align="center">
    <a href="https://github.com/FlamingWater35/subtitle-agent/releases/latest">
      <img src="https://img.shields.io/badge/Download-Latest%20Release-2ea44f?style=for-the-badge&logo=github" alt="Download Latest Release">
    </a>
  </p>

  <p align="center">
    <img src="https://img.shields.io/badge/Desktop-Tauri%20v2%20%2B%20Rust-24C8DB?style=flat-square" alt="Tauri v2 + Rust">
    <img src="https://img.shields.io/badge/UI-React%2019%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=white" alt="React 19 + Vite">
    <img src="https://img.shields.io/badge/Preview-libass%20%2F%20JASSUB-facc15?style=flat-square" alt="libass / JASSUB preview">
    <img src="https://img.shields.io/badge/Video-FFmpeg%20bundled-007808?style=flat-square&logo=ffmpeg&logoColor=white" alt="FFmpeg bundled">
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey?style=flat-square" alt="Platform: Windows, Linux, macOS">
    <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="License: MIT">
    <img src="https://img.shields.io/badge/Status-Active-success?style=flat-square" alt="Status: Active">
  </p>
</p>

---

<p align="center">
  <img src="docs/screenshots/workspace.png" alt="Subtitle Agent workspace with libass preview and agent dock" width="900">
  <br />
  <em>Subtitle Agent editing a positioned sign: libass preview, waveform, subtitle grid and agent templates in one workspace</em>
</p>

---

## 📑 Table of Contents

- [✨ About & Key Features](#-about--key-features)
- [⚙️ Settings Reference](#️-settings-reference)
  - [⌨️ Keyboard Shortcuts](#️-keyboard-shortcuts)
- [🚀 Quick Setup](#-quick-setup)
  - [📦 Pre-built Releases (Recommended)](#-pre-built-releases-recommended)
  - [💻 Development Setup (From Source)](#-development-setup-from-source)
  - [🔨 Building the Release](#-building-the-release)
- [🎯 Usage Examples](#-usage-examples)
- [⚡ Performance & Tuning](#-performance--tuning)
- [🛠️ Troubleshooting](#️-troubleshooting)
- [🙏 Credits](#-credits)
- [🪪 License](#-license)

---

## ✨ About & Key Features

> **Local first, with exact typesetting as the source of truth.** Subtitle Agent keeps the
> editing surface and the AI assistant in the same workspace, but the assistant never
> touches the file directly. Every change goes through the typed document model, the
> sanitizer, checkpoints and inverse patches.

Subtitle Agent is a desktop subtitle studio for **ASS** and **SRT**. It is built for
anime, film, donghua and other projects that need real typesetting, not just plain text
replacement. Open a video, bring your own vision model if you want agent help, and edit
with the confidence that what you see on the canvas is what libass will render.

- **ASS as the source of truth.** Styles, layers, `\pos`, `\clip`, transforms, karaoke
  timing, vector drawings and unknown script sections round-trip through a typed AST.
  SRT is a deliberately limited mode with a one-click, checkpointed upgrade path.
- **Exact libass preview.** JASSUB (libass compiled to WASM) paints the demo stage and
  real video in a WebGL2 canvas. Paused frames repaint on every seek, edit and playback
  tick. A typographic DOM overlay is the fallback when WebGL or workers are unavailable.
- **Real fonts, no tofu.** System fonts, embedded MKV attachments and the committed
  Google Fonts catalog are resolved to real font files. Static Noto Sans SC and KR
  subsets are bundled as the default CJK/kana/Hangul fallback, so Chinese, Japanese and
  Korean lines render as glyphs even when an ASS style names a Latin-only font.
- **A bounded vision agent.** OpenAI, Anthropic, Google Gemini, OpenRouter and any
  OpenAI-compatible endpoint (Ollama, vLLM, LM Studio) are supported. Vision and tool
  calling are required before the first request; every tool call is Zod-validated and
  every batch runs through the sanitizer.
- **Four-stage video inspection funnel.** Local scene/silence pre-indexing, tiled contact
  sheets, timestamped high-resolution crops with an optional PlayRes coordinate grid and
  color sampler, then closed-loop burn-in verification against the current ASS script.
- **Reviewable edits.** Agent runs create checkpoints, changed lines get a yellow gutter
  marker, and the Diff inspector shows before/after text with one-click revert. Large
  destructive batches pause for approval (more than 25 lines or 20% of the script).
- **Consistency tools built in.** A locked glossary, Aho-Corasick term matching and a
  local source-material RAG store (SQLite FTS5 + optional vectors, merged with RRF) keep
  character names, honorifics and source lore consistent across an episode.
- **Finishing without a second tool.** Import an embedded subtitle track or standalone
  ASS/SRT, extract or replace subtitle tracks, mux the edited ASS with selected font
  attachments into a new MKV, and export final video from the export dialog.
- **Desktop and web share one core.** The React UI talks only to typed `PlatformPorts`.
  The pure TypeScript domain and orchestrator run unchanged in the Vite web build with
  its browser adapter, while Tauri adds native dialogs, the OS keyring, a tokenized
  loopback media server, FFmpeg, font scanning and SQLite.
- **Private by default.** Media, projects, fonts, source novels and keys stay on the
  machine. There is no account, cloud project, telemetry or background provider call;
  provider requests happen only when you send an agent turn or run a capability probe.

The Vite app runs today in a browser with the reference web adapter. The Tauri v2 host
adds native file dialogs, an OS keyring, a per-session loopback media server, FFmpeg
frame inspection, system font resolution and SQLite source search.

---

## ⚙️ Settings Reference

Open **Settings** from the top bar. Provider settings are stored locally; the API key
lives in the platform secret store, never in project JSON or logs.

<details>
<summary><strong>📋 Click to expand the full settings table</strong></summary>

<br>

| Setting | Description | Tuning Tip |
| :--- | :--- | :--- |
| **Provider preset** | OpenAI, Anthropic, Google Gemini, OpenRouter, or Custom (OpenAI-compatible). | Choose Custom for Ollama, vLLM, LM Studio or any endpoint that follows the OpenAI Chat Completions shape. |
| **Base URL** | The endpoint root used for chat, model listing and capability probes. | Local HTTP endpoints are allowed; the desktop host routes provider requests through its native HTTP client. |
| **Model** | Type the model id this endpoint accepts, or press **Fetch models** to list its catalog. | No model list is bundled. Fetched models show vision and context hints when the endpoint provides them. |
| **Display name** | A label for the active provider configuration. | Useful when switching between a local model and a paid vision model. |
| **Context window** | Token budget used when estimating and compacting the conversation. | Keep it close to the model's real limit; the minimum is 8,000. |
| **Images per turn** | Maximum number of image blocks sent in one request. | Lower it if your provider has a strict image budget; 1–32 is accepted. |
| **Vision input supported** | Declares that the model can understand image blocks. | Required: the Send button is blocked before the first request when this is off. |
| **Tool calling supported** | Declares that the model can call tools. | Required for edits, inspection and typesetting; verify with the probe below. |
| **Key** | Provider API key stored through the OS keyring on desktop or AES-GCM WebCrypto on web. | Never written to project files or logs. Leave empty to keep an existing saved key. |
| **Test vision & tool call** | Sends a tiny 16×16 test image plus a dummy tool schema to the endpoint. | Run this after changing a model id, base URL or local server. It reports vision and tool-call support without spending a full turn. |
| **Max agent steps per run** | Hard step limit for a single agent run (1–100, default 25). | Raise it for long sign-heavy sequences; lower it to keep runs short and predictable. |
| **Auto-approve destructive edits** | When off, batches deleting more than 25 lines or 20% of the script wait for an approval card. | Keep this off unless you are working on a disposable copy. Undo and checkpoints still apply when it is on. |
| **Media engine update manifest** | A URL or local path to an FFmpeg/FFprobe update manifest. | Bundled FFmpeg is immutable; updates install into the app-data directory after full SHA-256 and size checks. Use it only with a manifest you trust. |

</details>

### ⌨️ Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Ctrl/Cmd+Z` | Undo the previous patch |
| `Ctrl/Cmd+Shift+Z` | Redo |
| `Ctrl/Cmd+K` | Focus the agent prompt |
| `Ctrl/Cmd+S` | Save the project |
| `Ctrl/Cmd+E` | Open the export dialog |
| `Space` or `K` | Play / pause |
| `←` / `,` / `J` | Step back one frame (hold `Shift`, or use `J`, for 1 second) |
| `→` / `.` / `L` | Step forward one frame (hold `Shift` for 1 second) |
| `Home` / `End` | Jump to the start / end |
| `Escape` | Close the active dialog |
| `Arrow keys` on a focused `\pos` handle | Nudge the sign by 1 px; hold `Shift` for 10 px |
| `Enter` on a focused subtitle row | Select the row and seek to its start |

Shortcuts are ignored while typing in an input, text area, select or content-editable
field, so normal editing never moves the playhead by accident.

---

## 🚀 Quick Setup

### 📦 Pre-built Releases (Recommended)

Get started from the [Releases page](https://github.com/FlamingWater35/subtitle-agent/releases):

| File | What it is |
| :--- | :--- |
| `Subtitle Agent_<version>_x64-setup.exe` | Windows NSIS per-user installer. No admin rights needed. |
| `Subtitle Agent_<version>_x64_en-US.msi` | Windows MSI installer. |
| `Subtitle-Agent-<version>-windows-portable.zip` | Windows portable folder. Unzip anywhere and run `Start Subtitle Agent.cmd`. |
| `Subtitle-Agent-<version>-linux-portable.zip` | Linux portable folder. Run `./start-subtitle-agent.sh`. |
| `*.AppImage`, `*.deb`, `*.rpm` | Linux desktop bundles produced by Tauri. |
| `*.dmg`, `Subtitle-Agent-<version>-macos-*.zip` | macOS installer and portable archive. |

The portable launchers set `SUBTITLE_AGENT_DATA_DIR` to the `data` folder beside the
application, so projects, settings, logs and cached media travel with the folder.
Installers use the normal platform app-data directory.

Each release also attaches `SHA256SUMS.txt` so you can verify every installer, portable
archive and bundle before running it.

**Requirements.** Windows 10/11 x64 with WebView2, a Linux desktop with WebKitGTK 4.1
and the Tauri runtime libraries, or macOS. FFmpeg and FFprobe are bundled with every
desktop release, so no separate media tools install is required.

**Data locations.**

| Path | What it holds |
| :--- | :--- |
| Desktop app-data folder (`studio.subtitleagent.app`) | Projects, drafts, recents, source-material RAG indexes and embedded font cache. Override with `SUBTITLE_AGENT_DATA_DIR`. |
| `%LOCALAPPDATA%\SubtitleAgent\logs\startup.log` (Windows) | Append-only startup log. Set `SUBTITLE_AGENT_LOG` to redirect it. |
| `data/` beside a portable launcher | The portable equivalent of the app-data folder. |
| Browser storage | The web build uses IndexedDB for project/secret state and handles media in the tab. |
| OS keyring / WebCrypto | Provider API keys, separate from project files. |

**Unsigned builds.** The installers are not code-signed. Windows SmartScreen may show a
warning; choose **More info → Run anyway** after verifying the download. macOS bundles
may require the usual unsigned-app confirmation.

**No background update checker.** The app does not phone home to GitHub. Media-engine
updates are explicitly checked from a manifest you provide in **Settings → Media
engine**; nothing is downloaded until you press **Check for updates** and **Install**.

### 💻 Development Setup (From Source)

*Requires **Node.js 22+**, npm 10+, **Rust 1.77+**, and the platform Tauri prerequisites.*

```powershell
git clone https://github.com/FlamingWater35/subtitle-agent.git
cd subtitle-agent
npm install
npx playwright install firefox   # once, for end-to-end tests
npm run ffmpeg:ensure            # fetch gitignored FFmpeg/FFprobe sidecars for this target
npm run dev                      # http://localhost:5173 — web adapter + studio demo
npm run tauri:dev                # desktop app with the normal Tauri window
```

The dev desktop builds into the standard `src-tauri/target` directory and creates the
window from `src-tauri/tauri.conf.json`.

FFmpeg and FFprobe are build inputs, not checked-in binaries. `npm run ffmpeg:ensure`
places the sidecars under `src-tauri/binaries/` for the host target; packaged builds
bundle them. For a clean development profile you can set:

```powershell
$env:SUBTITLE_AGENT_DATA_DIR = "$PWD\.cache\desktop-data"
$env:SUBTITLE_AGENT_LOG = "$PWD\.cache\desktop-startup.log"
npm run tauri:dev
```

Open **Open the demo project** to explore the full editing workspace without a video or
API key. The synthetic stage is 42 seconds long and uses a real ASS document, so the
subtitle canvas, timeline, diff review, glossary, export and shortcuts all work.

**Useful commands.**

| Command | What it does |
| :--- | :--- |
| `npm test` | Vitest domain, provider, adapter and store tests |
| `npm run typecheck` | Strict TypeScript, no emit |
| `npm run check` | Typecheck + tests + production UI build |
| `npm run check:rust` | `cargo check` for the desktop host |
| `npm run e2e` | Playwright flows against the built Vite app |
| `npm run tauri:dev` | Desktop app with Vite + Tauri development mode |
| `npm run tauri:build` | MSI/NSIS, AppImage/deb, or macOS bundle |
| `npm run package:portable` | Assemble the portable directory and `.zip` for this platform |
| `npm run ffmpeg:ensure` | Fetch FFmpeg/FFprobe sidecars for this target |
| `npm run ffmpeg:sources` | HEAD-check every supported platform's FFmpeg archive |
| `npm run ffmpeg:manifest -- --version=9.1 --base-url=…` | Hash sidecars into an update manifest |
| `npm run fonts:sync` | Regenerate the committed Google Fonts catalog |
| `npm run changelog -- --version=1.1.0` | Generate changelog/release notes from commits |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust host unit tests |

For Linux Tauri dependencies on Debian/Ubuntu:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libfuse2
```

### 🔨 Building the Release

The product version lives in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`
and their lockfiles. Keep them in sync.

```powershell
npm run check
npm run e2e
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build            # installers + native bundles
npm run package:portable       # portable directory and zip for this platform
node scripts/changelog.mjs --version=1.1.0
```

Outputs land under `src-tauri/target/release/bundle/` and `dist/`. Pushing a `vX.Y.Z`
tag that matches the checked-in version runs the `.github/workflows/release.yml`
workflow: it verifies versions, generates release notes, builds every platform and
attaches installers, portable archives and `CHANGELOG.md` to the GitHub release.

---

## 🎯 Usage Examples

### GUI Workflow

1. **Open a video** from the launcher, drop a video onto the card, or open a recent
   project. An optional `.ass`/`.srt` subtitle and optional source material
   (`.txt`, `.md`, `.epub`, `.pdf`) can be attached at the same time.
2. Use the subtitle grid to edit lines, timings, styles and raw tags. The inspector
   exposes text/tags, style properties, asset/font substitution and diff details.
3. In **SRT** mode the grid hides ASS-only columns and the agent omits typesetting tools.
   Press **⚡ Convert to ASS** to create a checkpointed upgrade and unlock positioning,
   fonts, shapes and sign verification.
4. Drag a positioned sign directly on the video canvas in ASS mode, or use the
   structured style editor for fonts, colours, borders, shadows and alignment.
5. Open **Settings**, choose a provider, fetch or type a model id, save the key and press
   **Test vision & tool call**. The capability contract must report vision and tool
   calling before Send is enabled.
6. In the **Agent** dock, describe the change or pick a template: *Fix timing and grammar*,
   *Translate with glossary*, *Typeset on-screen labels* or *Build glossary from context*.
7. Review changed lines in the Diff inspector. Accept or revert individual lines, or use
   **Review changes** / checkpoints to inspect and roll back a whole run.
8. Finish from **Export**: write `.ass` or `.srt`, import an embedded subtitle track, or
   mux the edited ASS plus font attachments into a new MKV. Final-video exports ask you
   for the save path and never overwrite the source file.

<p align="center">
  <img src="docs/screenshots/launcher.png" alt="Subtitle Agent launcher" width="46%">
  &nbsp;
  <img src="docs/screenshots/settings.png" alt="Subtitle Agent agent connection settings" width="46%">
</p>

### Agent Prompt Examples

- *"Fix timing and grammar for lines 40–80. Check speech and scene cuts, keep the wording."*
- *"Translate this episode with the locked glossary. Keep each line under 42 characters and
  preserve the current override tags and line breaks."*
- *"Scan 00:02:10–00:02:40 for untranslated signs. Typeset each one to match its panel,
  then burn in a verification frame and adjust until it aligns."*
- *"Build a glossary from these subtitles and the attached novel. Lock character and place
  names; leave honorifics editable."*

### Model & Capability Probe

The probe sends a tiny generated image and a no-op tool schema to the configured endpoint.
It is intentionally separate from a project turn so you can verify a local Ollama, vLLM or
LM Studio server before spending context on a full episode. Provider presets carry
capability metadata; Custom endpoints keep the **Vision input supported** and **Tool calling
supported** switches editable and require the probe or manual confirmation.

---

## ⚡ Performance & Tuning

### Agent token funnel

| Stage | What happens | Model cost |
| :--- | :--- | :--- |
| **Stage 0 — Local pre-index** | FFmpeg scene-change and silence passes populate scene boundaries and speech activity. | 0 LLM tokens; runs locally. |
| **Stage 1 — Contact sheets** | Up to 12 keyframes are downscaled, stamped with timestamp/index labels and tiled into one JPEG contact sheet with a frame table. | One image budget for many moments. |
| **Stage 2 — High-resolution crop** | A single timestamp can request a normalized crop, optional 10% PlayRes coordinate grid and a color sample at a pixel. | One close-up, only where needed. |
| **Stage 3 — Closed-loop verification** | The current ASS is burned over the frame with FFmpeg + libass so the agent can compare placement, contrast and overlap. | Bounded at three verification retries per sign. |
| **Compaction** | Old image payloads and long tool outputs are compacted while their text summaries remain. | Keeps long sessions inside the context window. |

### Video and media pipeline

- Rust binds a loopback-only Axum server to `127.0.0.1:0`; every media, font and stream URL
  carries a per-session token. Byte ranges use `206 Partial Content`; no directory listing
  or caller-supplied filesystem path is exposed.
- MKV/HEVC/AC3 sources are remuxed to a seekable H.264/AAC MP4 in the app cache, or
  transcoded only when the codec is not WebView-safe. Repeated opens reuse the cache and
  the cache is pruned to 1.5 GB. Playback proxies never sit next to the source file.
- The video element is CORS-clean (`crossOrigin="anonymous"`) so JASSUB's `VideoFrame`
  path works across the app and localhost media-server origins in WebView2 and WebKitGTK.
- On Windows Chromium, `.stage` carries `filter: opacity(0.999)` to keep JASSUB's WebGL
  surface out of the DirectComposition overlay path that can turn video black after a
  seek. Keep that near-identity filter when working on the player.
- FFmpeg and FFprobe are resolved from the managed app-data copy first, then the bundled
  sidecar, an explicit env path or `PATH`. Managed updates require a full SHA-256 and
  size check before install.

### Provider tuning

- Use a real vision model; text-only models are flagged and Send is blocked when vision is
  disabled. For custom endpoints, run the probe whenever the model id changes.
- Keep **Max agent steps per run** at the default 25 for most edits. Raise it for
  sign-heavy sequences or multi-step translations; lower it for guarded, quick fixes.
- Prefer small `batch_edit_subtitles` batches (the tool recommends up to 30 lines) and
  paginate with `query_subtitles` (maximum 50 lines per page). This keeps diffs reviewable
  and reduces context growth.
- Source RAG returns up to eight chunks (`top_k` default 5). Use local FTS5 search for
  proper nouns; optional embeddings help with paraphrased lore without replacing exact
  term matching.
- Keep **Auto-approve destructive edits** off while experimenting. The approval rule kicks
  in when a batch deletes more than 25 lines or more than 20% of the script.

### Font and preview tips

- The app ships static Noto Sans SC and KR subsets (plus their OFL license) under
  `apps/desktop-ui/public/fonts/` for CJK, kana and Hangul fallback. Google's variable CJK
  TTFs are intentionally not used as the fallback because JASSUB renders them as missing
  glyphs.
- Prefer system or embedded fonts for exact ASS fidelity. Selecting a Google Font
  downloads the full TTF once, registers it as an embedded font and passes its bytes to
  JASSUB; this is not an upload and the file stays local.
- If a heavy CJK font makes the first preview slow, the renderer rebuilds once the font
  bytes arrive. The bundled fallback keeps earlier frames legible while that happens.
- The web adapter lazily loads a pinned single-thread `@ffmpeg/core` build from a CDN for
  unsupported containers (or a same-origin copy if configured); source media is processed
  in the tab and never uploaded.

---

## 🛠️ Troubleshooting

- **"API key required" / Send is blocked** — open **Settings**, choose the provider, add
  a key, confirm **Vision input supported** and **Tool calling supported**, then run
  **Test vision & tool call**. A text-only model or missing key blocks the first request
  on purpose; use the one-click switch link in the banner instead of retrying.
- **401/403, rate limits or model refusals** — check the key, base URL and model id. The
  agent surfaces provider errors in a banner and retries 429/5xx responses with backoff
  where supported; a content-filter refusal is shown as a model refusal, not a crash.
- **FFmpeg or FFprobe is missing** — the desktop app looks for the managed copy, the
  bundled sidecar, a configured path or `PATH`. From source run `npm run ffmpeg:ensure`;
  for packaged builds reinstall or restore Settings → Media engine. A missing sidecar
  disables probing, frame inspection and final-video export.
- **Paused preview is blank or video turns black after seeking** — update WebView2 on
  Windows or WebKitGTK on Linux, then reload the project. The preview deliberately drives
  JASSUB's manual renderer on seeks and edits; the `.stage` `opacity(0.999)` filter must
  stay for WebView2 compositing. For blank CJK lines, confirm the bundled fallback fonts
  are present in `apps/desktop-ui/public/fonts/`.
- **Subtitle text renders as tofu or question marks** — the bundled Noto Sans SC/KR
  fallback covers Chinese, Japanese kana and Korean Hangul. If a style names a missing
  Latin font, choose an installed or downloadable font in the style editor. Do not point
  the bundled fallback at Google's variable CJK TTF; use a static TTF/OTF.
- **Text is imported as raw `{an8}` or `{pos(...)}`** — the sanitizer repairs malformed
  override braces and brace-wrapped `{N}` breaks on import, edit and draft restore. Valid
  ASS is untouched. If a custom file still looks wrong, check the import report warnings
  and repair the line in the inspector before exporting.
- **A project opens slowly** — MKV/HEVC sources may need a seekable remux or proxy before
  playback. The opening card reports probe/remux progress; repeated opens reuse the cache.
  Use a faster hardware encoder path (NVENC/VAAPI/QSV) if available; the original source
  is still used for frame inspection.
- **Linux dev or bundle fails** — install the Tauri dependencies listed in [Development
  Setup](#-development-setup-from-source), including `libwebkit2gtk-4.1-dev`, and make
  sure WebKitGTK is current. Most Linux failures are a missing WebKitGTK development
  package, not an app bug.
- **SmartScreen or macOS Gatekeeper warns on the installer** — release builds are not
  code-signed. Verify the release notes and SHA-256 before choosing **More info → Run
  anyway** on Windows or the equivalent Gatekeeper confirmation on macOS.
- **`rust-analyzer` shows stale Rust errors** — Cargo is the source of truth. Run
  `npm run check:rust` / `cargo check --manifest-path src-tauri/Cargo.toml` and restart
  the Rust Analyzer server if its model build is stale. See
  [docs/DESKTOP_DEBUGGING.md](docs/DESKTOP_DEBUGGING.md).

---

## 🙏 Credits

- **[JASSUB](https://github.com/ThaUnknown/jassub)** and **[libass](https://github.com/libass/libass)** —
  the WebGL2/WASM subtitle renderer and the ASS layout engine behind the exact preview.
- **[FFmpeg](https://ffmpeg.org/)** — decoding, probing, frame and contact-sheet extraction,
  waveform analysis, remuxing and final-video muxing, distributed via the BtbN builds.
- **[Tauri v2](https://tauri.app/)** — the desktop host, loopback media server integration
  and native dialogs/keyring commands.
- **[React](https://react.dev/)**, **[Vite](https://vite.dev/)** and
  **[Zustand](https://zustand.docs.pmnd.rs/)** — the UI, build tooling and state stores.
- **[Noto Sans SC](https://github.com/notofonts/noto-cjk)** and **Noto Sans KR** — bundled
  static CJK fallback subsets, licensed under the SIL Open Font License; see
  `apps/desktop-ui/public/fonts/NotoSansSC-LICENSE.txt`.
- **[Google Fonts](https://fonts.google.com/)** — the optional on-demand font catalog;
  downloaded font files remain local.
- **OpenAI, Anthropic, Google Gemini, OpenRouter and OpenAI-compatible servers** — the
  provider APIs the agent can talk to when you configure them.
- **[Playwright](https://playwright.dev/)** and **[Vitest](https://vitest.dev/)** — the
  end-to-end and unit/integration test tooling.

---

## 🪪 License

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Subtitle Agent is licensed under the **MIT License**; see [LICENSE](LICENSE). Bundled
Noto Sans SC/KR font files are under the SIL Open Font License (their license text ships
with the fonts), and bundled FFmpeg/FFprobe binaries retain their respective FFmpeg
licenses in `resources/ffmpeg`.
