# Changelog

All notable changes to Subtitle Agent are recorded here. Releases use this file as
their source of truth; the release workflow appends commits since the previous tag
when a version section is missing.

## [Unreleased]

## [1.4.0] - 2026-12-19

### Added

- Seven prompt templates, including **Translate and style everything** (dialogue +
  on-screen labels in one run), dialogue polish, and a timing/overlap/style audit.
- Collapsible quick-prompt panel in the agent dock.
- Visible retry status in the agent dock while a provider request is backed off, with a
  persistent final error banner and a Retry action.
- `get_audio_activity`: speech segments, silence gaps and a compact normalized waveform
  envelope from local silence analysis or a waveform fallback.
- `snap_timing_to_speech`, `fix_overlaps`, `clean_unused_styles` and `convert_to_ass`
  agent tools, plus a local **Snap to speech** quick action. Every deterministic timing,
  cleanup, conversion, line-editing and checkpoint action is available to both users and
  the agent.
- Optional `max_edge_px` on `inspect_frame`, so the agent can request native-resolution
  detail when a sign or fine text needs it. Frames are JPEG-encoded and capped at 1280 px
  by default.
- Run guard setting: 150 steps by default, adjustable up to 300, with an enable/disable
  toggle in Settings. Disabling it lets a run continue until the agent finishes or the
  user presses Stop. The old saved 25-step default migrates to 150.
- Agent footer telemetry now shows output token speed and provider prompt-cache hit
  percentage beside the run's token total. Anthropic cache reads and writes are counted
  as input tokens; providers that do not report cache usage show a dash.

### Changed

- Media transport controls now sit below the video instead of overlaying the bottom of
  the frame, keeping subtitles and direct-position handles unobstructed.
- The quick-actions bar wraps onto additional rows when space is tight, so every action
  stays visible without horizontal scrolling.
- Retry-After headers are honored during provider retries; conversation history keeps
  only turns (the system prompt is rebuilt for each run).
- Audio-activity timing aligns only to speech edges within 400 ms and never creates a cue
  shorter than 350 ms. Stored speech segments are persisted with the media draft.
- Earlier-turn images are removed before each new agent request, and Anthropic requests
  cache the system prompt and tool schema for lower token cost.
- Fix overlaps adjusts dialogue cues only; layered signs, vector drawings and karaoke keep
  their timing and composition.
- `query_subtitles` finds text through ASS override tags, hard line breaks, inline HTML,
  entities, punctuation, full-width characters and word-order differences. The default
  page size is 50 and the result reports the next offset when more lines exist.
- Frame extraction, contact sheets, scene/speech analysis, waveform extraction, burn-in
  verification and color sampling now run on blocking worker threads instead of the
  desktop UI thread; agent chat items are memoized and streaming no longer restarts a
  smooth-scroll animation on every tool update.
- Playback no longer re-renders the video stage, subtitle grid and timeline on every
  playhead tick. Only the time readout, scrubber and waveform playhead subscribe to
  high-frequency time updates; JASSUB skips duplicate video frames and replaces its
  libass track in place when subtitles change, keeping the warm worker and loaded fonts.
- Video opening now probes the WebView's actual decode capabilities. HEVC 10-bit is
  copied losslessly into a seekable MP4 with `-c:v copy` and `-tag:v hvc1` when the
  WebView can decode it, instead of being transcoded for 25 minutes; unsupported codecs
  use a faster 1920-wide H.264 ultrafast proxy. Proxies are published atomically, and a
  25-minute 4K HEVC MKV opened in about 2 seconds cold in testing.
- Embedded font attachments are extracted in a single attachment-only FFmpeg pass
  (`-map 0:t -c copy`) instead of decoding the whole video once per font, and font
  extraction runs alongside playback preparation rather than blocking it.
- Seeking keeps at most one decoder seek in flight, hides the libass canvas and
  position/drawing handles while the frame catches up, and applies the latest drag
  target as soon as the decoder settles.
- Long-video seeking no longer freezes the UI: the timeline waveform is sampled according
  to video duration and downsampled to 200 bars (instead of rendering one DOM bar per
  peak, roughly 92,000 for a 25-minute video). Scene/speech indexing waits for 12 seconds
  of playback idle, runs with two below-normal-priority FFmpeg threads, skips video
  decoding for audio-only passes, and caches results per source. Scrub drags clean up on
  blur, Escape, visibility change, page hide and lost pointer capture. In live 4K testing,
  a seek that previously blocked the main thread for ~700 ms completed in ~120 ms with no
  frames over 70 ms while indexing was active.

## [1.3.0] - 2026-12-17

### Added

- Agent font discovery with `list_fonts`: installed system fonts plus the bundled
  Google Fonts catalog, so the agent can choose a family by name and let it download
  on first render.
- Inline ASS typography controls in `apply_ass_typesetting`: font family, font size,
  bold, italic, underline, strikeout, and letter spacing.
- Per-line `marginL`, `marginR`, `marginV`, and `effect` edits in
  `batch_edit_subtitles`.
- Background scene-cut detection on video open, resume, and project load; cuts are
  saved with the draft and reported by `get_project_overview`.

### Fixed

- Existing API keys are read from the OS keyring after a provider switch, so the
  agent is no longer blocked by a false "API key required" state.
- Style colors and typesetting colors normalize CSS hex values to ASS BGR.
- NUL-escaped and malformed override tags are repaired during sanitization, and
  stray control characters are stripped.
- `apply_ass_typesetting` merges conflicting tags into one leading override block,
  so the newest position, fade, rotation, and color win (libass honors the first
  `\pos` and `\fad`).
- The agent tool list now exposes every mode-appropriate tool, including shapes,
  typesetting, font discovery, stream inspection, embedded subtitle loading, and
  video export planning.
- Resuming a draft relinks the original video, playback source, waveform, and fonts
  instead of falling back to the demo stage.

### Changed

- Agent prompts and tool descriptions now cover font selection, scene cuts, and
  override-tag replacement behavior.

## [1.2.0] - 2026-12-16

- docs: simplify README (144addc)
- feat(updater): add signed in-app updates (62b383a)
- feat(release): automate changelog and Windows/Linux artifacts (1485a4c)
- docs: document the 1.2.0 updater and release flow (13654f4)
- fix(release): run portable packaging cross-platform and validate publish metadata (7b79fdc)
- fix(release): link checksums from generated release notes (0f703c2)
- fix(release): write bare-name checksums for downloads (ab0d238)
- fix(build): scope FFmpeg source verification to the build target (6086384)
- fix(release): normalize asset names before building release metadata (cb7ab38)

## [1.1.0] - 2026-12-16

### Fixed

- Partial-frame inspection now maps `[x, y, width, height]` to FFmpeg's `w:h:x:y` crop
  filter, clamps rectangles inside the source frame, and renders subtitles/coordinate
  grids before cropping; the web adapter and agent tool validate the same normalized
  contract.
- Malformed ASS overrides such as `{an8}`/`{pos(205,175)}` and brace-wrapped `{N}` line
  breaks are repaired on edit, import, embedded-track load, and draft restore, with a
  sanitizer warning and repaired text in agent change summaries. Valid ASS is untouched.
- Agent `batch_edit_subtitles` updates accept `rawText` as an alias for `text`, merge
  flattened fields into the line patch, and reject empty/unchanged updates instead of
  looping on silent no-ops.
- The real-video preview now drives JASSUB manual rendering on seek, edits, and playback
  frames, keeping the paused WebView2 preview in sync with the ASS document.
- Desktop video playback now requests a CORS-clean stream and the JASSUB preview waits
  for renderer readiness plus decoded video before manual rendering, avoiding tainted
  `VideoFrame` errors and transient `_draw` failures on the localhost media server.
- JASSUB now loads bundled static Noto Sans SC / KR subset fonts as the default fallback
  when subtitles contain CJK, kana, or Hangul, so Chinese/Japanese/Korean lines render
  as glyphs instead of tofu boxes even when the ASS style names a Latin-only font.

### Maintenance

- Restored normal Tauri window creation and the workspace `src-tauri/target` build
  directory; removed the `dev:windows` script and the `%LOCALAPPDATA%\subtitle-agent-target`
  workaround.
- Added the MIT license file and refreshed the README for the 1.1.0 release.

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
