# Desktop startup debugging

Release builds use the Windows subsystem, so a setup failure closes silently. The
host writes an append-only log before and during setup:

```
%LOCALAPPDATA%\SubtitleAgent\logs\startup.log
```

On Linux/macOS the fallback is `$XDG_STATE_HOME/SubtitleAgent/logs/startup.log`.
For a portable or sandboxed run, set:

```bash
SUBTITLE_AGENT_LOG=/path/to/startup.log
SUBTITLE_AGENT_DATA_DIR=/path/to/writable/data
```

## Window creation

The main window is declared normally in `tauri.conf.json`; Tauri creates it on
startup. The host still logs setup milestones and resolves its app-data directory
(override → app data → temp) for projects, RAG storage, fonts, and cached media.

The HTTP plugin is built without its cookie jar and system-proxy features. Provider
calls are stateless, and this keeps startup from depending on a writable cache
directory. API keys still live in the OS keyring.

## Start with an isolated data directory

Set an explicit data directory and optional startup log when testing a clean profile:

```powershell
$env:SUBTITLE_AGENT_DATA_DIR = "$PWD\.cache\desktop-data"
$env:SUBTITLE_AGENT_LOG = "$PWD\.cache\desktop-startup.log"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
& ".\src-tauri\target\debug\subtitle-agent.exe"
```

Then inspect `http://127.0.0.1:9223/json` and evaluate commands through
`window.__TAURI_INTERNALS__.invoke(...)`. This was used to verify the bundled
sidecar, the MKV remux path, byte ranges, and the updater without relying on a
human clicking through WebView2.

## Development startup

`npm run tauri:dev` builds into the normal workspace target directory
(`src-tauri/target`) and launches the configured Tauri window. No custom
`CARGO_TARGET_DIR`, data-directory override, or Rust-side window builder is needed.

## Video turns black after seeking on Windows

WebView2 (Chromium) can promote the `<video>` element to a DirectComposition
overlay when JASSUB attaches its WebGL canvas. After a seek the overlay may stay
black while the audio and timeline continue; screenshots taken through DevTools
often still show the last frame because they read the compositor rather than the
overlay. See [ThaUnknown/jassub#70](https://github.com/ThaUnknown/jassub/issues/70).

The player root carries `filter: opacity(0.999)`. That near-identity filter keeps
the video and JASSUB canvas on the normal compositor path without changing
appearance, opacity, or hit testing. Do not remove it as a no-op optimization:
without it the same file can play correctly in Firefox and turn black in WebView2
after the first seek.

## Checking the release artifact

```bash
npm run tauri:build
```

Tauri stages the sidecars next to the executable. Confirm that `ffmpeg` and
`ffprobe` are present in the bundle and that Settings → Media engine reports
`bundled` (or `managed` after an update).

## Provider requests are blocked on desktop

`http:default` enables the fetch commands but deliberately grants no origins.
Without an allow list every provider probe fails with "URL not allowed on the
configured scope", even though the endpoint works in a browser. The default
capability grants HTTPS on port 443 and loopback HTTP on any port for Ollama,
vLLM, and LM Studio. If you add a provider on a LAN address, extend the
`http:default` allow list in `src-tauri/capabilities/default.json`; do not replace
it with an unrestricted scheme.

## VS Code shows stale Rust errors

`rust-analyzer` sometimes reports `cannot find function command` on
`#[tauri::command]`, or `cannot find module logging`, even though the crate
compiles. Those are analyzer/model-build errors, not Cargo errors:

```bash
npm run check:rust
cargo check --manifest-path src-tauri/Cargo.toml
```

The repository commits `.vscode/settings.json` with
`rust-analyzer.linkedProjects = ["src-tauri/Cargo.toml"]`. If diagnostics still
point at lines that do not match the file, run **Rust Analyzer: Restart Server**
from the command palette (or reload the window). Cargo is the source of truth.
