<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Subtitle Agent icon" width="128">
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
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform: Windows, Linux">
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

Subtitle Agent is a desktop subtitle studio for **ASS** and **SRT**, built for projects that need real typesetting, not just plain text replacement. Open a video, bring a vision model if you want agent help, and edit with confidence that what you see on the canvas is what libass will render.

- **ASS is the source of truth.** Styles, layers, positioning, clipping, transforms, karaoke, vector drawings and unknown script sections round-trip through a typed document model. SRT has a one-click, checkpointed upgrade path.
- **Exact libass preview.** JASSUB renders the demo stage and real video in a WebGL canvas. Subtitle edits replace the libass track in place without rebuilding the warm worker, and a DOM overlay takes over if WebGL is unavailable.
- **Real fonts, no tofu.** System fonts, embedded MKV attachments and the Google Fonts catalog resolve to real files. Bundled Noto Sans SC and KR subsets cover Chinese, Japanese kana and Korean Hangul by default.
- **A bounded vision agent.** Use OpenAI, Anthropic, Google Gemini, OpenRouter, or a local OpenAI-compatible endpoint such as Ollama, vLLM or LM Studio. Vision and tool calling are verified before the first request, and every edit passes through the sanitizer.
- **Inspect without flooding context.** The agent can review local scene cuts, audio speech activity, contact sheets, high-resolution crops with coordinate grids and color sampling, and rendered burn-in frames to verify its own typesetting. Frame images default to a 1280 px long edge, and the agent can request more detail only when a small sign or line needs it.
- **The same tools, local or agentic.** Snap to speech, fix overlaps, clean unused styles, shift timing, convert SRT to ASS, add lines and create checkpoints are deterministic quick actions and typed agent tools. Audio timing uses compact speech segments and a waveform envelope, never raw audio sent to the model.
- **Agent work stays legible.** Retrying provider requests show the attempt and wait before resuming, final failures keep a Retry action, and the quick-prompt panel can collapse when you want more chat room. The agent footer reports total tokens, output token speed and prompt-cache hit percentage for the current run. Seven prompts cover translation, typesetting, dialogue polish, and a timing/style audit; **Translate and style everything** handles dialogue and on-screen labels together.
- **Reviewable edits.** Runs create checkpoints, changed lines get a gutter marker, and the Diff inspector supports one-click revert. Large destructive batches wait for approval.
- **Built-in updates.** Installed Windows and Linux builds check GitHub automatically, show a dot on the Settings icon when a release is newer, download with a progress bar, and ask before restarting to install. Portable and browser builds link straight to the release instead.
- **Consistency tools.** A locked glossary, term matching and local source-material search keep character names, honorifics and lore consistent across an episode.
- **Finishing included.** Import an embedded subtitle track, edit it, and export ASS/SRT or mux a new MKV with selected font attachments. Final video export uses a save dialog and never overwrites the source.
- **Private by default.** Media, projects, fonts, source documents and keys stay on the machine. There is no account, telemetry or background provider call; update checks fetch only public release metadata from GitHub.

---

## ⚙️ Settings Reference

Open **Settings** from the top bar. Provider settings are stored locally; the API key lives in the platform secret store, never in project JSON or logs.

<details>
<summary><strong>📋 Click to expand the settings table</strong></summary>

<br>

| Setting | Description | Tuning Tip |
| :--- | :--- | :--- |
| **Provider preset** | OpenAI, Anthropic, Google Gemini, OpenRouter, or Custom (OpenAI-compatible). | Choose Custom for Ollama, vLLM, LM Studio or another compatible endpoint. |
| **Base URL** | Endpoint root for chat, model listing and capability probes. | Local HTTP endpoints are supported. |
| **Model** | Type a model id or press **Fetch models**. | No model list is bundled; choose a model with image and tool support. |
| **Display name** | Label for the active configuration. | Useful when switching between local and paid models. |
| **Context window** | Token budget used for conversation compaction. | Keep it close to the model's real limit; minimum 8,000. |
| **Images per turn** | Maximum image blocks sent in one request. | Lower it if your provider has a strict image budget. |
| **Vision input supported** | Declares that the model understands images. | Required; Send is blocked when this is off. |
| **Tool calling supported** | Declares that the model can call tools. | Required for edits and inspection; verify with the probe. |
| **Key** | API key stored in the OS keyring on desktop or encrypted browser storage on web. | Never written to project files or logs. Leave blank to keep an existing key. |
| **Test vision & tool call** | Sends a small test image and dummy tool schema. | Run after changing a model id, base URL or local server. |
| **Max agent steps per run** | Hard limit for one run (1–100, default 25). | Raise for long sign-heavy sequences; lower for short guarded runs. |
| **Auto-approve destructive edits** | When off, batches deleting more than 25 lines or 20% of the script wait for approval. | Keep off unless working on a disposable copy. |
| **Media engine update manifest** | URL or local path to an FFmpeg/FFprobe update manifest. | Updates install into app data after a full SHA-256 and size check. |

</details>

### ⌨️ Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` | Undo / redo |
| `Ctrl/Cmd+K` | Focus the agent prompt |
| `Ctrl/Cmd+S` | Save the project |
| `Ctrl/Cmd+E` | Open the export dialog |
| `Space` or `K` | Play / pause |
| `←` / `,` / `J` | Step back one frame (hold `Shift`, or use `J`, for 1 second) |
| `→` / `.` / `L` | Step forward one frame (hold `Shift` for 1 second) |
| `Home` / `End` | Jump to start / end |
| `Escape` | Close the active dialog |
| `Arrow keys` on a focused `\pos` handle | Nudge the sign by 1 px; hold `Shift` for 10 px |
| `Enter` on a focused subtitle row | Select the row and seek to its start |

Shortcuts are ignored while typing in a field, so editing text never moves the playhead.

---

## 🚀 Quick Setup

### 📦 Pre-built Releases (Recommended)

Get started from the [Releases page](https://github.com/FlamingWater35/subtitle-agent/releases):

| File | What it is |
| :--- | :--- |
| `Subtitle.Agent_<version>_x64-setup.exe` | Windows NSIS per-user installer (self-updates). |
| `Subtitle.Agent_<version>_x64_en-US.msi` | Windows MSI installer. |
| `Subtitle-Agent_<version>_windows-x64_portable.zip` | Windows portable folder; unzip and run `Start Subtitle Agent.cmd`. |
| `Subtitle.Agent_<version>_amd64.AppImage` | Linux AppImage, single file (self-updates). |
| `Subtitle.Agent_<version>_amd64.deb`, `Subtitle.Agent-<version>-1.x86_64.rpm` | Linux distribution packages. |
| `Subtitle-Agent_<version>_linux-x64_portable.tar.gz` | Linux portable folder; untar and run `./start-subtitle-agent.sh`. |

Portable launchers keep projects, settings, logs and cached media in the `data` folder beside the app, and do not self-update; Settings links to the latest release when one is available. Installers use the normal platform app-data folder. Each release includes `CHANGELOG.md`, `latest.json` (the signed update manifest) and `SHA256SUMS.txt`.

GitHub turns spaces in uploaded asset names into dots, so release downloads use the dotted names shown above (local `tauri:build` outputs keep the spaces).

**Requirements.** Windows 10/11 x64 with WebView2, or a Linux x64 desktop with WebKitGTK 4.1. Releases are published for Windows and Linux; macOS can still be built from source with the manual desktop workflow. FFmpeg and FFprobe are bundled with desktop releases.

**Unsigned builds.** Installers are not code-signed, so Windows SmartScreen or macOS Gatekeeper may ask for confirmation. Verify the release notes and checksum before choosing to run them.

### 💻 Development Setup (From Source)

*Requires Node.js 22+, npm 10+, Rust 1.77+, and the platform Tauri prerequisites.*

```powershell
git clone https://github.com/FlamingWater35/subtitle-agent.git
cd subtitle-agent
npm install
npx playwright install firefox   # once, for end-to-end tests
npm run ffmpeg:ensure            # fetch FFmpeg/FFprobe sidecars for this target
npm run dev                      # web adapter + studio demo at http://localhost:5173
npm run tauri:dev                # desktop app with the normal Tauri window
```

`npm run tauri:dev` builds into `src-tauri/target` and creates the window from `src-tauri/tauri.conf.json`.

Open **Open the demo project** to explore the workspace without a video or API key. The synthetic stage is 42 seconds long and uses a real ASS document, so the canvas, timeline, diff review, glossary, export and shortcuts all work.

| Command | What it does |
| :--- | :--- |
| `npm run check` | Typecheck + tests + production UI build |
| `npm run e2e` | Playwright end-to-end tests |
| `npm run check:rust` | `cargo check` for the desktop host |
| `npm run tauri:dev` | Desktop app in development mode |
| `npm run tauri:build` | Build installers and native bundles |
| `npm run package:portable` | Assemble the portable directory and `.zip` (Windows) or `.tar.gz` (Linux/macOS) |
| `npm run ffmpeg:ensure` | Fetch FFmpeg/FFprobe sidecars for this target |
| `npm run changelog -- --version=1.2.0` | Add commits since the previous tag to `CHANGELOG.md` and write `release-changes.md` |

On Debian/Ubuntu, install the Linux Tauri dependencies before building:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libfuse2 rpm
```

### 🔨 Building the Release

The product version lives in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and their lockfiles. Keep them in sync.

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\subtitle-agent-updater.key"
npm run check
npm run e2e
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build            # signed installers + updater artifacts
npm run package:portable       # portable directory + zip or tar.gz
node scripts/changelog.mjs --version=1.2.0
```

Outputs land under `src-tauri/target/release/bundle/` and `dist/`. Pushing a `vX.Y.Z` tag that matches the checked-in version runs the release workflow, builds the Windows and Linux artifacts, and attaches installers, portable archives, `CHANGELOG.md`, `latest.json` and `SHA256SUMS.txt` to the GitHub release.

The release workflow runs only for `v*` tags or manual dispatch. It adds the new commits to `CHANGELOG.md` automatically, builds a Windows NSIS/MSI installer and portable zip plus a Linux AppImage, `.deb`, `.rpm` and portable tar.gz, signs the updater artifacts, and publishes `latest.json` for in-app updates. Release builds need the repository secret `TAURI_SIGNING_PRIVATE_KEY`; the matching public key is in `src-tauri/tauri.conf.json`. Keep the private key in `~/.tauri/subtitle-agent-updater.key` and never commit it.

---

## 🎯 Usage Examples

### GUI Workflow

1. **Open a video** from the launcher, drop one onto the card, or open a recent project. You can attach an `.ass`/`.srt` subtitle and optional source material (`.txt`, `.md`, `.epub`, `.pdf`).
2. Use the subtitle grid to edit lines, timings, styles and raw tags. The inspector exposes text/tags, style properties and diff details.
3. In **SRT** mode the grid hides ASS-only columns and the agent omits typesetting tools. Press **⚡ Convert to ASS** to create a checkpointed upgrade.
4. Drag positioned signs directly on the canvas in ASS mode, or use the style editor for fonts, colours, borders, shadows and alignment.
5. Open **Settings**, configure a provider, save the key and press **Test vision & tool call**. Send is enabled only when vision and tool calling are confirmed.
6. In the **Agent** dock, describe the change or pick a template: *Fix timing and grammar*, *Translate with glossary*, *Typeset on-screen labels* or *Build glossary from context*.
7. Review changed lines in the Diff inspector, then use **Export** to write `.ass`/`.srt`, import an embedded subtitle track, or mux an MKV with font attachments.

<p align="center">
  <img src="docs/screenshots/launcher.png" alt="Subtitle Agent launcher" width="46%">
  &nbsp;
  <img src="docs/screenshots/settings.png" alt="Subtitle Agent agent connection settings" width="46%">
</p>

### Agent Prompt Examples

- *"Fix timing and grammar for lines 40–80. Check speech and scene cuts, keep the wording."*
- *"Translate this episode with the locked glossary. Keep each line under 42 characters and preserve the current tags and line breaks."*
- *"Scan 00:02:10–00:02:40 for untranslated signs. Typeset each one to match its panel, then burn in a verification frame and adjust until it aligns."*
- *"Build a glossary from these subtitles and the attached novel. Lock character and place names; leave honorifics editable."*

---

## ⚡ Performance & Tuning

- **Use a vision model.** Text-only models are flagged and Send is blocked. Run **Test vision & tool call** after changing a model id or local server.
- **Keep runs bounded.** The run guard defaults to 150 steps and can be set up to 300 in **Settings**, or switched off entirely when a long typesetting pass needs to run until it finishes or you press **Stop**. Prefer small batches and review diffs; keep **Auto-approve destructive edits** off while experimenting.
- **Let the agent work cheaply.** It reads local scene and speech-activity data first, uses tiled contact sheets, requests higher-resolution frames only where needed, and verifies its own typesetting with rendered frames. Earlier-turn images are removed before each new request and old payloads are compacted in long runs. Anthropic requests also cache the system prompt and tool schema.
- **Keep playback smooth.** Playhead ticks update only the transport time, scrubber, waveform playhead and the cue that actually changed. Seeking keeps one decoder seek in flight, hides editing handles while the frame catches up, and resumes only after the requested position is drawn. The video stage renders JASSUB once per real video frame and updates tracks in place while you type or the agent edits. The agent footer's **tok/s** is output tokens divided by successful request time (retry waits excluded); **Cache** is the share of reported input tokens served from the provider's prompt cache, or `—` when the provider does not report it.
- **Long videos stay responsive.** The timeline waveform is sampled by video length and capped at 200 bars, so a 25-minute 4K episode cannot flood the DOM with tens of thousands of waveform elements. Scene and speech indexing waits until playback has been idle for 12 seconds, runs with limited below-normal FFmpeg threads, and caches results per video; audio-only passes skip video decoding.
- **Fast video opening.** Subtitle Agent asks the WebView which codecs it can decode. Supported H.264 or HEVC is copied losslessly into a seekable MP4 (tagged `hvc1` for HEVC) in one FFmpeg pass, cached for later opens, and kept as the source for frame inspection. A 25-minute 4K HEVC MKV opened in about 2 seconds cold and under half a second from cache in testing. Containers your WebView cannot decode fall back to a 1920-wide H.264 ultrafast proxy. Embedded fonts are demuxed in one attachment-only pass without decoding the video.
- **Prefer system or embedded fonts** for exact ASS fidelity. Google Fonts are downloaded on demand; the bundled Noto Sans SC/KR fallback keeps CJK lines readable even when a style names a Latin-only font.
- **Everything stays local.** Source media, downloaded fonts and source documents are processed on the machine, and the web build handles media in the tab.

---

## 🛠️ Troubleshooting

- **"API key required" or Send is blocked** — open **Settings**, choose the provider, add a key, enable **Vision input supported** and **Tool calling supported**, then run **Test vision & tool call**. A text-only model or missing key blocks the request on purpose.
- **401/403, rate limits or model refusals** — check the key, base URL and model id. The agent reports provider errors and retries transient rate limits where supported.
- **FFmpeg or FFprobe is missing** — packaged builds include both; from source run `npm run ffmpeg:ensure`. A missing engine disables probing, frame inspection and final-video export.
- **Paused preview is blank or video turns black after seeking** — update WebView2 on Windows or WebKitGTK on Linux and reload the project. Missing CJK glyphs should be covered by the bundled fallback fonts; if not, reinstall the app.
- **Subtitle text renders as tofu** — choose an installed or downloadable font in the style editor. The bundled fallback covers Chinese, Japanese kana and Korean Hangul.
- **Imported tags look like raw `{an8}` or `{pos(...)}`** — the sanitizer repairs these on import and edit. Valid ASS is untouched; check the import report for warnings.
- **"Automatic updates are not available for this build"** — portable builds, `.deb`/`.rpm` installs, and the browser build cannot update in place. Use **View release** to download the new installer or archive and keep your projects.
- **An update check fails** — Settings shows the GitHub error (rate limit or network). Try **Check again** later; editing and export continue to work.
- **A project opens slowly** — MKV and codecs your WebView cannot decode need a playback proxy. Supported HEVC is remuxed without re-encoding; unsupported codecs get an H.264 proxy and take longer. Repeated opens reuse the cached proxy, and the opening card reports each stage.
- **Linux build or launch fails** — install the Tauri dependencies listed in [Development Setup](#-development-setup-from-source), including `libwebkit2gtk-4.1-dev`.
- **SmartScreen or Gatekeeper warns** — release builds are unsigned. Verify the release and checksum before running.

---

## 🙏 Credits

- **[JASSUB](https://github.com/ThaUnknown/jassub)** and **[libass](https://github.com/libass/libass)** — the WebGL2/WASM subtitle renderer and ASS layout engine.
- **[FFmpeg](https://ffmpeg.org/)** — probing, frame extraction, remuxing and final-video muxing.
- **[Tauri v2](https://tauri.app/)** — desktop host, native dialogs, keyring and local services.
- **[React](https://react.dev/)** and **[Vite](https://vite.dev/)** — the user interface and build tooling.
- **[Noto Sans SC / KR](https://github.com/notofonts/noto-cjk)** — bundled CJK fallback subsets under the SIL Open Font License.
- **[Google Fonts](https://fonts.google.com/)** — optional on-demand font catalog; downloaded files stay local.

---

## 🪪 License

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Subtitle Agent is licensed under the **MIT License**; see [LICENSE](LICENSE). Bundled Noto Sans SC/KR fonts are under the SIL Open Font License, and bundled FFmpeg/FFprobe binaries retain their respective FFmpeg licenses in `src-tauri/resources/ffmpeg`.
