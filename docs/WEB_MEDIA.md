# Web media fallback

The web adapter is the browser counterpart to the Tauri media engine. It works in two
steps:

1. **Native first.** MP4/WebM files are played through a Blob URL and the browser's own
   decoder. Frame extraction, contact sheets, scene analysis, and waveform extraction all
   use the same `<video>` element and Canvas.
2. **ffmpeg.wasm on demand.** If the browser cannot open the container (MKV, AVI, TS,
   and similar) or cannot decode the codec, `WebRemuxer` lazily loads the single-thread
   `@ffmpeg/core` build in a Web Worker, stream-copies video with AAC audio into an MP4,
   and verifies that the result actually loads. A copy that keeps an unplayable codec
   (for example HEVC) is then replaced by an H.264/AAC transcode.

The prepared MP4 is cached by file reference for the life of the project. The source file
is never uploaded; all processing happens in the tab. A 30-minute MKV is still bounded by
the browser's wasm heap (roughly 2 GB), so the fallback is intended for clips and
segmented episodes rather than very large remuxes.

## Core assets

The default core is pinned to:

```text
https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm
```

`ffmpeg.wasm` downloads `ffmpeg-core.js` and `ffmpeg-core.wasm` on first use. To keep the
web build fully offline or avoid a third-party CDN, copy those two files to
`apps/desktop-ui/public/ffmpeg/` and build with:

```bash
VITE_FFMPEG_CORE_BASE_URL=/ffmpeg npm run build:ui
```

The directory must be same-origin and contain both files. The single-thread core is
deliberate: multithreaded `ffmpeg-core-mt` requires `Cross-Origin-Opener-Policy` and
`Cross-Origin-Embedder-Policy` headers, which are not guaranteed in a Tauri WebView or a
static host.

## Limits

- `burnInFrame` remains desktop-only; the stock ffmpeg.wasm core does not include libass.
- Long files can fail with out-of-memory. The error names the file and suggests a shorter
  clip or the desktop app.
- Audio waveform extraction still depends on `AudioContext.decodeAudioData`; some
  containers return an empty waveform rather than failing.
- The fallback is loaded lazily, so the normal web bundle stays small and the core is not
  downloaded until an unsupported file is opened.

## Tests

`packages/adapter-web/src/remux.test.ts` injects a fake `FfmpegRuntime` and verifies the
container heuristic, stream-copy command, transcode fallback, cache reuse, and command
shape without downloading wasm.

A manual Firefox smoke test also exercised the real core end to end: a 10-bit HEVC MKV
was probed, stream-copied, rejected when the copy still could not render, transcoded to
H.264/AAC, and played back at 320×180 in the browser. That path is intentionally manual
because it downloads the 30 MB core and is not suitable for the default unit-test run.
