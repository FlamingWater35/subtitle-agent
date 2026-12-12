# Bundled media engine

Subtitle Agent ships FFmpeg and FFprobe as Tauri sidecars. They are build inputs,
not JavaScript dependencies, so a clean checkout fetches them once:

```bash
npm run ffmpeg:ensure     # current target, skip when already present
npm run ffmpeg:fetch      # force a fresh download
```

The binaries land in `src-tauri/binaries/` and are gitignored. Tauri copies them
next to the executable and lists them in `bundle.externalBin`. Release builds for
Windows, Linux, and macOS run the same command in
[`.github/workflows/desktop.yml`](../.github/workflows/desktop.yml).

## Resolution order

1. `<app-data>/bin/ffmpeg[.exe]` — a managed copy installed by the in-app updater.
2. `FFMPEG_PATH` and `FFPROBE_PATH`.
3. The sidecar bundled beside the app executable.
4. `<resources>/bin/`.
5. `ffmpeg` on `PATH`.

Resolution happens at startup and after an update. The managed copy always wins,
so updates take effect without restarting the app. A missing media engine is
reported in Settings and by probing commands; the editor still opens.

## In-app updater

Settings → Media engine accepts an HTTPS manifest URL or a local manifest path.
The manifest pins a version and a full SHA-256 for both executables:

```json
{
  "version": "9.1",
  "notes": "Security and codec update.",
  "platforms": {
    "windows-x86_64": {
      "ffmpeg":  { "url": "https://…", "sha256": "…", "size": 110590976 },
      "ffprobe": { "url": "https://…", "sha256": "…", "size": 110374912 }
    }
  }
}
```

The updater:

- downloads into the managed directory, never beside a signed bundle;
- rejects oversized files and any checksum or size mismatch;
- runs `-version` on both downloads before swapping them in;
- keeps a `.bak` until the replacement succeeds;
- writes `media-engine.json` with the installed version and hashes.

`npm run ffmpeg:manifest -- --version=9.1 --base-url=https://…` generates a
manifest for every sidecar present in the checkout. Upload the manifest and the
binaries to a release channel and paste the manifest URL into Settings.

The example manifest is in [`ffmpeg-manifest.example.json`](ffmpeg-manifest.example.json).
`file://` URLs and local manifest paths are accepted for offline testing, but
production manifests should be HTTPS.

## Licensing

The Windows build is BtbN's GPL static build; Linux is John Van Sickle's static build;
macOS uses the GPL `@ffmpeg-installer` and `@ffprobe-installer` packages (the x64 and
arm64 packages publish independently). The app invokes them as separate executables.
The license text is bundled at
`src-tauri/resources/ffmpeg/LICENSE.txt` and the attribution at `NOTICE.txt`.
If you redistribute builds with different configure flags, update the notice and
confirm the license of those builds.
