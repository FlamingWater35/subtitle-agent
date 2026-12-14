# Changelog

All notable changes to Subtitle Agent are recorded here. Releases use this file as
their source of truth; the release workflow appends commits since the previous tag
when a version section is missing.

## [Unreleased]

## [1.0.0] - 2026-12-14

### Added

- Local-first SRT and ASS editing with lossless ASS round-trips, a patch-based undo
  history, checkpoints, and deterministic quick actions.
- Exact libass preview through JASSUB in a WebGL worker, including positioned signs,
  vector drawings, karaoke, embedded and downloaded fonts, and direct canvas editing.
- A vision-capable agent that can inspect contact sheets and frames, query and edit
  subtitle lines, manage styles and glossary entries, search source material, and
  verify rendered signs.
- Agent replies render as Markdown: headings, lists, tables, task lists, quotes,
  links, safe inline images, and syntax-highlighted code blocks with copy actions.
- Agent tool cards for frame and video-range inspection collapse by default, expose
  the returned images in a zoomable lightbox, and keep long tool output scrollable.
- Destructive edits now show an Approve once / Reject card instead of ending with no
  choice. Auto-approval is available per run from Settings and from the approval card.
- Agent runs yield a frame before the provider call, and chat updates are interruptible.
  The transcript scrolls only while the reader is at the bottom, with a jump-to-latest
  control when new activity arrives above.
- OpenAI, Anthropic, Google Gemini, OpenRouter, and custom OpenAI-compatible providers
  with user-managed model ids, live model catalogs, encrypted key storage, capability
  probes, retries, and cancellable runs.
- Desktop media handling through a loopback-token server, FFmpeg remux/proxy support,
  scene and silence indexing, aspect-ratio-aware playback, embedded subtitle and font
  management, and subtitle-preserving video exports.
- Native installers for Windows, Linux, and macOS, plus portable builds that keep
  application data inside their own directory.

### Fixed

- Restored video visibility after seeking on Windows WebView2.
- Kept seek drags alive outside the seek bar and rendered frames while dragging.
- Reopened recent desktop sessions directly instead of showing a file picker.
- Scoped desktop HTTP access so provider connections work in release builds.
- Gave reasoning models enough completion budget to finish the vision/tool probe and
  removed the duplicate probe warning in Settings.
- Regenerated the executable icon resource when the app icon changes.
