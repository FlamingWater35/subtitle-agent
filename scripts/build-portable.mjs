#!/usr/bin/env node
// Packages the release executable, sidecars, resources, and launchers into one
// portable directory, then zips it for release publication.
import { execFileSync, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import JSZip from 'jszip';

const root = path.resolve(import.meta.dirname, '..');
const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;

function hostTriple() {
  try {
    const output = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    return output.split(/\r?\n/).find((line) => line.startsWith('host:'))?.slice('host:'.length).trim() ?? '';
  } catch {
    if (process.platform === 'win32') return `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`;
    if (process.platform === 'darwin') return `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`;
    return `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-gnu`;
  }
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = arg('version', pkg.version).replace(/^v/, '');
const triple = arg('target', process.env.TAURI_ENV_TARGET_TRIPLE || hostTriple());
const windows = triple.includes('windows');
const macos = triple.includes('apple-darwin');
const label =
  arg('label') ||
  (windows
    ? 'windows-x64'
    : macos
      ? triple.startsWith('aarch64')
        ? 'macos-arm64'
        : 'macos-x64'
      : triple.startsWith('aarch64')
        ? 'linux-arm64'
        : 'linux-x64');
const releaseDir = path.join(root, 'src-tauri', 'target', triple === hostTriple() ? '' : triple, 'release');
const staging = path.join(root, 'dist', `Subtitle-Agent_${version}_${label}_portable`);
const archivePath = windows ? `${staging}.zip` : `${staging}.tar.gz`;
const binaryName = windows ? 'subtitle-agent.exe' : 'subtitle-agent';

if (!existsSync(path.join(releaseDir, binaryName)) && !macos) {
  console.error(`Missing ${path.relative(root, path.join(releaseDir, binaryName))}. Run npm run tauri:build first.`);
  process.exit(1);
}

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
await cp(path.join(root, 'CHANGELOG.md'), path.join(staging, 'CHANGELOG.md'));

const wrapper = (name, text, executable = false) => writeFile(path.join(staging, name), text, { mode: executable ? 0o755 : 0o644 });

if (macos) {
  const macosBundle = path.join(releaseDir, 'bundle', 'macos');
  const appName = existsSync(macosBundle)
    ? (await readdir(macosBundle)).find((name) => name.endsWith('.app'))
    : undefined;
  if (!appName) {
    console.error('No macOS .app bundle found. Run npm run tauri:build first.');
    process.exit(1);
  }
  await cp(path.join(macosBundle, appName), path.join(staging, appName), { recursive: true });
  await wrapper(
    'Start Subtitle Agent.command',
    `#!/bin/sh
cd "$(dirname "$0")"
export SUBTITLE_AGENT_DATA_DIR="$PWD/data"
export SUBTITLE_AGENT_PORTABLE=1
exec "$PWD/${appName}/Contents/MacOS/subtitle-agent" "$@"
`,
    true,
  );
} else {
  await cp(path.join(releaseDir, binaryName), path.join(staging, binaryName));
  for (const name of await readdir(releaseDir)) {
    if (/^(ffmpeg|ffprobe)(\.exe)?$/.test(name)) {
      await cp(path.join(releaseDir, name), path.join(staging, name));
    }
  }
  const resources = path.join(releaseDir, 'resources');
  if (existsSync(resources)) await cp(resources, path.join(staging, 'resources'), { recursive: true });
  if (windows) {
    await wrapper(
      'Start Subtitle Agent.cmd',
      `@echo off\r\nset "SUBTITLE_AGENT_DATA_DIR=%~dp0data"\r\nset "SUBTITLE_AGENT_PORTABLE=1"\r\n"%~dp0subtitle-agent.exe" %*\r\n`,
    );
  } else {
    await wrapper(
      'start-subtitle-agent.sh',
      `#!/bin/sh
cd "$(dirname "$0")"
export SUBTITLE_AGENT_DATA_DIR="$PWD/data"
export SUBTITLE_AGENT_PORTABLE=1
exec ./subtitle-agent "$@"
`,
      true,
    );
  }
}

await wrapper(
  'README.txt',
  `Subtitle Agent ${version} — portable ${label}

Run the launcher in this directory:
${windows ? '  Start Subtitle Agent.cmd' : macos ? '  Start Subtitle Agent.command' : '  ./start-subtitle-agent.sh'}

The launcher keeps projects, settings, logs, and cached media in ./data so this
directory can move as a unit. The application still needs WebView2 (Windows) or
WebKitGTK (Linux), matching the normal desktop requirements.

This is the portable build, so in-place updates are disabled. Download newer
releases manually from https://github.com/FlamingWater35/subtitle-agent/releases/latest.

FFmpeg and FFprobe are bundled for local media processing. Their licenses are in
resources/ffmpeg. Provider API keys are stored in the OS keyring, not in this folder.
See CHANGELOG.md for release notes.
`,
);

function addDirectory(zip, directory, prefix = '') {
  return readdir(directory, { withFileTypes: true }).then(async (entries) => {
    for (const entry of entries) {
      const source = path.join(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await addDirectory(zip, source, relative);
      } else {
        const executable =
          /\.(sh|command)$/.test(entry.name) ||
          entry.name === 'subtitle-agent' ||
          entry.name === 'ffmpeg' ||
          entry.name === 'ffprobe' ||
          relative.includes('/Contents/MacOS/');
        zip.file(relative, readFileSync(source), {
          binary: true,
          unixPermissions: executable ? 0o755 : 0o644,
        });
      }
    }
  });
}

const dirOnly = process.argv.includes('--dir-only');
if (!dirOnly) {
  if (windows) {
    console.log(`Zipping ${path.relative(root, staging)}…`);
    const zip = new JSZip();
    const folder = path.basename(staging);
    const rootFolder = zip.folder(folder);
    await addDirectory(rootFolder, staging);
    await new Promise((resolve, reject) => {
      zip
        .generateNodeStream({
          type: 'nodebuffer',
          platform: 'UNIX',
          compression: 'DEFLATE',
          compressionOptions: { level: 1 },
          streamFiles: true,
        })
        .on('error', reject)
        .pipe(createWriteStream(archivePath))
        .on('finish', resolve)
        .on('error', reject);
    });
  } else {
    console.log(`Creating ${path.relative(root, archivePath)}…`);
    const result = spawnSync(
      'tar',
      ['-czf', archivePath, '-C', path.dirname(staging), path.basename(staging)],
      { stdio: 'inherit' },
    );
    if (result.error || result.status !== 0) {
      console.error(
        `Could not create ${path.relative(root, archivePath)}: ${result.error?.message ?? `tar exited with ${result.status}`}`,
      );
      process.exit(1);
    }
  }
}

console.log(
  `Portable build: ${path.relative(root, staging)}${dirOnly ? '' : `\nArchive: ${path.relative(root, archivePath)}`}`,
);
