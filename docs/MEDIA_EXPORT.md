# Embedded tracks and final-video export

Subtitle Agent can treat a video as more than a playback surface: it reads the
container, imports embedded text subtitles for editing, and writes a new video with the
edited document and its fonts baked into the container.

## Where it lives

- `packages/platform-ports/src/media-engine.port.ts` defines `MediaStreams`,
  `EmbeddedSubtitle`, `FontAttachment`, and `VideoExportRequest`.
- `src-tauri/src/media_tracks.rs` implements ffprobe inspection, text-subtitle
  extraction, font-attachment extraction, and the FFmpeg mux/burn-in jobs.
- `apps/desktop-ui/src/components/modals/ExportModal.tsx` is the review surface. It
  shows the exact stream plan before any file is written.
- `inspect_media_streams`, `load_embedded_subtitle`, and `open_video_export` are the
  agent-facing tools. They cannot choose an output path.

The React tree never calls FFmpeg. The Tauri adapter maps the typed request to an
invoke; the Rust host owns the save dialog and subprocess.

## Inspecting and importing

`media_inspect_streams` returns absolute stream indexes, codecs, language/title tags,
default/forced dispositions, dimensions, channels, and attachment filename/mimetype.
The UI uses the absolute indexes with `-map 0:{index}`; it never guesses stream order.

`media_extract_subtitle` extracts one text track:

| Source codec | Output |
| --- | --- |
| ASS | ASS, stream-copied |
| SSA | ASS conversion |
| SubRip | SRT |
| WebVTT | SRT conversion |
| mov_text | SRT conversion |
| PGS/DVD/DVB | Rejected: image subtitles need OCR |

The extracted text is parsed by `core-domain`, not by Rust. Loading a track creates a
`Before loading embedded track` checkpoint and replaces the current document. The
previous document remains available in **History**. In the export dialog, users choose a
track and press **Load for editing**; the same selection becomes the softsub replacement
target.

Font attachments are extracted separately with FFmpeg's `-dump_attachment` input
option and registered as embedded fonts, so libass can render the imported track in
the JASSUB preview even when the font is not installed system-wide.

## Exporting

The export dialog starts from the current document and always serializes ASS for video
output, converting SRT to ASS in memory when necessary.

### Soft subtitles (MKV)

- Video, audio, existing subtitle streams, and existing attachments are stream-copied.
- The edited document is appended as a new ASS track, or replaces a chosen embedded
  track. Replacing avoids duplicate subtitle menus in players.
- Existing subtitle and attachment streams can be kept or dropped individually.
- Selected font files are written with `-attach` plus `filename`/`mimetype` metadata.
- `subtitle_language` is written to the new track; a replaced default track keeps its
  default disposition.

MKV is required because MP4 cannot carry ASS styling and font attachments losslessly.

### Burned in (MP4)

- libass renders the current ASS into the picture through the `ass` filter.
- The video is re-encoded with `libx264`, `veryfast`, CRF 20, `yuv420p`; audio becomes
  AAC 192k with `+faststart`.
- The work directory is FFmpeg's current directory and filter paths are relative. This
  avoids Windows drive-letter colons being parsed as filter-option separators.
- Existing subtitle tracks and attachments are not copied; font attachments are copied
  into `fonts/` for libass. Burn-in is intentionally lossy and slower.

Before writing, Rust refuses to overwrite the source file. The user chooses the output
path in the native save dialog; the agent cannot supply one.

## Font rules

- Accepted attachment types: TTF, OTF, TTC, WOFF, WOFF2.
- The dialog offers **Attach fonts used**, which collects style font names and inline
  `\fn` tags, resolves system fonts, and downloads Google Fonts when needed.
- Picked font files and downloaded bytes are deduplicated by family/name.
- Individual fonts can be removed from the plan with the chip's close button.
- Font sizes are capped at 48 MB each. Invalid files are skipped with a warning rather
  than failing the whole export.

## Agent contract

1. `inspect_media_streams` is read-only and returns a compact text list.
2. `load_embedded_subtitle` replaces the document, after a checkpoint; it never claims
   to merge two tracks.
3. `open_video_export` opens the review dialog with a mode, optional replacement track,
   and optional font families. It writes nothing.
4. The user reviews the plan, chooses the path, and presses Export.

This keeps model output untrusted: no model-supplied filesystem paths, no hidden writes,
and no arbitrary FFmpeg arguments.

## Verification

Rust tests generate a real two-second MKV with an ASS track and attachment, then:

- parse the ffprobe model;
- dump the attachment bytes;
- run a softsub export that replaces the cue track and retains the attachment;
- run a burn-in export and re-probe the MP4.

The web adapter reports `supportsVideoExport: false`; the dialog explains that muxed
export needs the desktop app. Browser playback and ffmpeg.wasm remuxing are unaffected.
