#!/usr/bin/env node
// Fetches a redistributable FFmpeg + FFprobe pair for the current build target.
//
// The binaries are build inputs, not source: they live in src-tauri/binaries and are
// intentionally gitignored. Release CI downloads them for each matrix target, then
// Tauri bundles them as sidecars next to the executable.
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const binariesDir = path.join(root, 'src-tauri', 'binaries');
const cacheDir = path.join(root, '.cache', 'ffmpeg-download');
const force = process.argv.includes('--force');
const ensure = process.argv.includes('--ensure') || (!force && process.argv.includes('--if-missing'));

function hostTriple() {
  const explicit = process.env.TAURI_ENV_TARGET_TRIPLE || process.env.TARGET;
  if (explicit) return explicit;
  try {
    const output = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const line = output.split(/\r?\n/).find((entry) => entry.startsWith('host:'));
    if (line) return line.slice('host:'.length).trim();
  } catch {
    // Fall back to JavaScript's platform below.
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

const target = process.argv.find((value) => value.startsWith('--target='))?.slice('--target='.length) || hostTriple();
const windows = target.includes('windows');
const macos = target.includes('apple-darwin');
const linux = target.includes('linux');
const arm = target.startsWith('aarch64');

export function sourcesForTarget(value) {
  const isWindows = value.includes('windows');
  const isMacos = value.includes('apple-darwin');
  const isLinux = value.includes('linux');
  const isArm = value.startsWith('aarch64');
  if (isWindows) {
    return isArm
      ? ['https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-winarm64-gpl-9.1.zip']
      : ['https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-gpl-9.1.zip'];
  }
  if (isMacos) {
    const arch = isArm ? 'arm64' : 'x64';
    const versions = isArm
      ? { ffmpeg: '4.1.5', ffprobe: '5.0.1' }
      : { ffmpeg: '4.1.0', ffprobe: '5.1.0' };
    return [
      `https://registry.npmjs.org/@ffmpeg-installer/darwin-${arch}/-/darwin-${arch}-${versions.ffmpeg}.tgz`,
      `https://registry.npmjs.org/@ffprobe-installer/darwin-${arch}/-/darwin-${arch}-${versions.ffprobe}.tgz`,
    ];
  }
  if (isLinux) {
    return [
      `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-linux${isArm ? 'arm64' : '64'}-gpl-9.1.tar.xz`,
    ];
  }
  return [];
}

if (!windows && !macos && !linux) {
  console.error(`Unsupported FFmpeg target: ${target}`);
  process.exit(1);
}

const platform = {
  key: windows
    ? `windows-${arm ? 'aarch64' : 'x86_64'}`
    : macos
      ? `macos-${arm ? 'aarch64' : 'x86_64'}`
      : `linux-${arm ? 'aarch64' : 'x86_64'}`,
  extension: windows ? '.exe' : '',
  ffmpeg: path.join(binariesDir, `ffmpeg-${target}${windows ? '.exe' : ''}`),
  ffprobe: path.join(binariesDir, `ffprobe-${target}${windows ? '.exe' : ''}`),
};

if (process.argv.includes('--list-sources')) {
  console.log(JSON.stringify(sourcesForTarget(target), null, 2));
  process.exit(0);
}

if (process.argv.includes('--check-sources')) {
  // Build runners only need the archive for their own target. Third-party mirrors
  // can be unreachable from another runner (for example, johnvansickle.com from
  // Windows), so checking every platform here makes unrelated builds flaky.
  const allTargets = [
    'x86_64-pc-windows-msvc',
    'aarch64-pc-windows-msvc',
    'x86_64-apple-darwin',
    'aarch64-apple-darwin',
    'x86_64-unknown-linux-gnu',
    'aarch64-unknown-linux-gnu',
  ];
  const targets = process.argv.includes('--all-targets') ? allTargets : [target];
  let failed = false;
  for (const candidate of targets) {
    for (const url of sourcesForTarget(candidate)) {
      try {
        const response = await fetch(url, { method: 'HEAD', redirect: 'follow' });
        console.log(`${response.ok ? 'ok' : 'fail'} ${response.status} ${candidate} ${url}`);
        if (!response.ok) failed = true;
      } catch (error) {
        console.log(`fail network ${candidate} ${url}: ${error.message}`);
        failed = true;
      }
    }
  }
  process.exit(failed ? 1 : 0);
}

async function download(url, destination) {
  if (existsSync(destination) && !force) return destination;
  console.log(`Downloading ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} for ${url}`);
  const temporary = `${destination}.part`;
  await mkdir(path.dirname(destination), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
  await rm(destination, { force: true });
  await copyFile(temporary, destination);
  await rm(temporary, { force: true });
  console.log(`Cached ${path.basename(destination)} (${Math.round((await stat(destination)).size / 1e6)} MB)`);
  return destination;
}

async function walk(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await walk(full)));
    else result.push(full);
  }
  return result;
}

function extract(archive, destination, kind) {
  console.log(`Extracting ${path.basename(archive)}`);
  let result;
  if (kind === 'zip' && process.platform === 'linux') {
    result = spawnSync('unzip', ['-q', '-o', archive, '-d', destination], { stdio: 'inherit' });
  } else if (kind === 'zip') {
    result = spawnSync('tar', ['-xf', archive, '-C', destination], { stdio: 'inherit' });
  } else {
    result = spawnSync('tar', ['-xJf', archive, '-C', destination], { stdio: 'inherit' });
  }
  if (result.status !== 0) throw new Error(`Could not extract ${archive}. Install tar/unzip and retry.`);
}

async function findBinary(directory, name) {
  const wanted = `${name}${platform.extension}`;
  const matches = (await walk(directory)).filter((file) => path.basename(file) === wanted);
  if (matches.length === 0) throw new Error(`Archive did not contain ${wanted}.`);
  return matches.sort((a, b) => a.length - b.length)[0];
}

async function copyLicense(directory) {
  const files = await walk(directory);
  const license = files.find((file) => /^(license|copying)/i.test(path.basename(file)));
  if (!license) return;
  const destination = path.join(root, 'src-tauri', 'resources', 'ffmpeg', 'LICENSE.txt');
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(license, destination);
  console.log(`Copied ${path.basename(license)} into the bundle resources.`);
}

async function install(binary, destination) {
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(binary, destination);
  if (!windows) await chmod(destination, 0o755);
  execFileSync(destination, ['-version'], { stdio: 'ignore' });
  console.log(`Installed ${path.relative(root, destination)}`);
}

async function fetchWindows() {
  const archive = path.join(cacheDir, `windows-${arm ? 'arm64' : 'x64'}.zip`);
  const [url] = sourcesForTarget(target);
  await download(url, archive);
  const scratch = path.join(cacheDir, `extract-windows-${arm ? 'arm64' : 'x64'}`);
  await rm(scratch, { recursive: true, force: true });
  await mkdir(scratch, { recursive: true });
  extract(archive, scratch, 'zip');
  await install(await findBinary(scratch, 'ffmpeg'), platform.ffmpeg);
  await install(await findBinary(scratch, 'ffprobe'), platform.ffprobe);
  await copyLicense(scratch);
}

async function fetchLinux() {
  const archName = arm ? 'arm64' : 'amd64';
  const archive = path.join(cacheDir, `linux-${archName}.tar.xz`);
  await download(sourcesForTarget(target)[0], archive);
  const scratch = path.join(cacheDir, `extract-linux-${archName}`);
  await rm(scratch, { recursive: true, force: true });
  await mkdir(scratch, { recursive: true });
  extract(archive, scratch, 'tar.xz');
  await install(await findBinary(scratch, 'ffmpeg'), platform.ffmpeg);
  await install(await findBinary(scratch, 'ffprobe'), platform.ffprobe);
  await copyLicense(scratch);
}

async function fetchMacos() {
  const archName = arm ? 'arm64' : 'x64';
  const [ffmpegUrl, ffprobeUrl] = sourcesForTarget(target);
  const packages = [
    {
      name: 'ffmpeg',
      url: ffmpegUrl,
    },
    {
      name: 'ffprobe',
      url: ffprobeUrl,
    },
  ];
  for (const entry of packages) {
    const archive = path.join(cacheDir, `macos-${archName}-${entry.name}.tgz`);
    await download(entry.url, archive);
    const scratch = path.join(cacheDir, `extract-macos-${archName}-${entry.name}`);
    await rm(scratch, { recursive: true, force: true });
    await mkdir(scratch, { recursive: true });
    const result = spawnSync('tar', ['-xzf', archive, '-C', scratch], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`Could not extract ${archive}.`);
    await install(await findBinary(scratch, entry.name), platform[entry.name]);
    await copyLicense(scratch);
    // Downloaded macOS binaries may carry a quarantine attribute; strip it when present.
    spawnSync('xattr', ['-dr', 'com.apple.quarantine', platform[entry.name]], { stdio: 'ignore' });
  }
}

if (ensure && existsSync(platform.ffmpeg) && existsSync(platform.ffprobe)) {
  console.log(`FFmpeg sidecars already present for ${target}.`);
  process.exit(0);
}

await mkdir(binariesDir, { recursive: true });
if (windows) await fetchWindows();
else if (macos) await fetchMacos();
else await fetchLinux();

console.log(`Media engine ready for ${platform.key}.`);
