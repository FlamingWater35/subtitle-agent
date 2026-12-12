#!/usr/bin/env node
// Builds the signed-by-hash FFmpeg update manifest from whatever sidecars exist
// in src-tauri/binaries. Upload the listed binaries and this JSON together.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const binaries = path.join(root, 'src-tauri', 'binaries');
const arg = (name, fallback) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback;
const version = arg('version', '9.1');
const baseUrl = arg('base-url', '').replace(/\/$/, '');
const output = arg('out', path.join(root, 'ffmpeg-manifest.json'));

const targets = [
  ['x86_64-pc-windows-msvc', 'windows-x86_64', '.exe'],
  ['aarch64-pc-windows-msvc', 'windows-aarch64', '.exe'],
  ['x86_64-unknown-linux-gnu', 'linux-x86_64', ''],
  ['aarch64-unknown-linux-gnu', 'linux-aarch64', ''],
  ['x86_64-apple-darwin', 'macos-x86_64', ''],
  ['aarch64-apple-darwin', 'macos-aarch64', ''],
];

const platforms = {};
for (const [triple, platform, extension] of targets) {
  const ffmpeg = path.join(binaries, `ffmpeg-${triple}${extension}`);
  const ffprobe = path.join(binaries, `ffprobe-${triple}${extension}`);
  if (!existsSync(ffmpeg) || !existsSync(ffprobe)) continue;
  const entry = {};
  for (const [name, file] of [
    ['ffmpeg', ffmpeg],
    ['ffprobe', ffprobe],
  ]) {
    const bytes = readFileSync(file);
    const filename = path.basename(file);
    entry[name] = {
      url: baseUrl ? `${baseUrl}/${filename}` : `file://${file}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    };
  }
  platforms[platform] = entry;
}

if (Object.keys(platforms).length === 0) {
  console.error('No sidecars found. Run npm run ffmpeg:ensure first.');
  process.exit(1);
}

writeFileSync(output, `${JSON.stringify({ version, notes: `Media engine ${version}`, platforms }, null, 2)}\n`);
console.log(`Wrote ${path.relative(root, output)} for ${Object.keys(platforms).join(', ')}`);