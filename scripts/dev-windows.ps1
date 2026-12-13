# Runs `tauri dev` with the Rust build output outside the project directory.
#
# Why: WebView2 refuses to create its environment (exit code 101, no startup
# log) when the debug executable lives under this workspace path. Installed
# builds are unaffected because they run from Program Files. Tauri stages the
# ffmpeg/ffprobe sidecars and `resources/ffmpeg` into the custom target
# directory, so the app behaves the same as a normal dev run.

[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $env:LOCALAPPDATA "subtitle-agent-target"

$env:CARGO_TARGET_DIR = $target
Write-Host "Building into $target"

Push-Location $root
try {
  npm run tauri:dev
} finally {
  Pop-Location
}
