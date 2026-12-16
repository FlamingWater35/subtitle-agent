#!/usr/bin/env node
// Builds the GitHub release body from the checked-in CHANGELOG section and the
// artifacts that were actually downloaded from the build jobs.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const version = arg('version').replace(/^v/, '');
const tag = arg('tag', version ? `v${version}` : '');
const repo = arg('repo', 'FlamingWater35/subtitle-agent');
const assetsDir = arg('assets-dir');
const changesFile = arg('changes-file');
const outPath = arg('out', 'release-notes.md');
const allowMissing = process.argv.includes('--allow-missing');

if (!/^\d+\.\d+\.\d+$/.test(version) || !assetsDir || !changesFile) {
  console.error(
    'Usage: node scripts/release-notes.mjs --version=1.2.0 --assets-dir=artifacts --changes-file=release-changes.md --out=release-notes.md [--repo=owner/repo] [--tag=v1.2.0] [--allow-missing]',
  );
  process.exit(1);
}

function collectFiles(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    const fullPath = path.join(directory, name);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else {
      files.push({ name, path: fullPath });
    }
  }
  return files;
}

const files = collectFiles(assetsDir);
const byName = new Map(files.map((file) => [file.name, file]));
const pick = (pattern) => files.find((file) => pattern.test(file.name)) ?? null;

const assets = {
  nsis: pick(/setup\.exe$/i),
  msi: pick(/\.msi$/i),
  windowsPortable: pick(/windows.*portable.*\.zip$/i),
  appimage: pick(/\.AppImage$/),
  deb: pick(/\.deb$/i),
  rpm: pick(/\.rpm$/i),
  linuxPortable: pick(/linux.*portable.*\.tar\.gz$/i),
};

const missing = Object.entries(assets)
  .filter(([, file]) => !file)
  .map(([category]) => category);
if (missing.length > 0 && !allowMissing) {
  console.error(`Missing release artifacts: ${missing.join(', ')}`);
  console.error(`Looked in ${assetsDir}: ${files.map((file) => file.name).sort().join(', ') || '(empty)'}`);
  process.exit(1);
}

function downloadUrl(name) {
  return `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;
}

function row(label, file) {
  return file ? `| ${label} | [\`${file.name}\`](${downloadUrl(file.name)}) |` : null;
}

function table(rows) {
  return ['| Build | File |', '| --- | --- |', ...rows.filter(Boolean)].join('\n');
}

const windowsTable = table([
  row('Installer (NSIS)', assets.nsis),
  row('Installer (MSI)', assets.msi),
  row('Portable (unzip and run)', assets.windowsPortable),
]);
const linuxTable = table([
  row('AppImage (single file)', assets.appimage),
  row('Debian package (.deb)', assets.deb),
  row('RPM package (.rpm)', assets.rpm),
  row('Portable (untar and run)', assets.linuxPortable),
]);
const checksumFile = byName.get('SHA256SUMS.txt');
const checksumLine = checksumFile
  ? `Verify downloads with [\`SHA256SUMS.txt\`](${downloadUrl(checksumFile.name)}).`
  : `Verify downloads with \`SHA256SUMS.txt\` attached to this release.`;
const changes = readFileSync(changesFile, 'utf8').trim() || '_No changes were recorded._';

const notes = [
  '## Downloads',
  '',
  '### Windows',
  '',
  windowsTable,
  '',
  '### Linux',
  '',
  linuxTable,
  '',
  checksumLine,
  '',
  '## Changes',
  '',
  changes,
  '',
].join('\n');

writeFileSync(outPath, notes);
console.log(`Wrote ${outPath} for ${tag}.`);
