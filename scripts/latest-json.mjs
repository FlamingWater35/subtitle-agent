#!/usr/bin/env node
// Creates the static latest.json manifest that Tauri's updater fetches from
// https://github.com/<repo>/releases/latest/download/latest.json.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const version = arg('version').replace(/^v/, '');
const tag = arg('tag', version ? `v${version}` : '');
const repo = arg('repo', 'FlamingWater35/subtitle-agent');
const assetsDir = arg('assets-dir');
const changesFile = arg('changes-file');
const outPath = arg('out', 'latest.json');
const pubDate = arg('date', new Date().toISOString());

if (!/^\d+\.\d+\.\d+$/.test(version) || !assetsDir) {
  console.error(
    'Usage: node scripts/latest-json.mjs --version=1.2.0 --assets-dir=artifacts [--changes-file=release-changes.md] [--out=latest.json] [--repo=owner/repo] [--tag=v1.2.0]',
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
const find = (pattern) => files.find((file) => pattern.test(file.name)) ?? null;

function entry(label, pattern) {
  const artifact = find(pattern);
  if (!artifact) throw new Error(`Missing ${label} artifact in ${assetsDir}.`);
  const signatureFile = byName.get(`${artifact.name}.sig`);
  if (!signatureFile) throw new Error(`Missing signature ${artifact.name}.sig.`);
  const signature = readFileSync(signatureFile.path, 'utf8').trim();
  if (!signature) throw new Error(`Signature ${signatureFile.name} is empty.`);
  return {
    signature,
    url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(artifact.name)}`,
  };
}

const platforms = {
  'windows-x86_64': entry('Windows NSIS installer', /setup\.exe$/i),
  'linux-x86_64': entry('Linux AppImage', /\.AppImage$/),
};
const notes = changesFile ? readFileSync(changesFile, 'utf8').trim() : '';
const manifest = {
  version,
  ...(notes ? { notes } : {}),
  pub_date: pubDate,
  platforms,
};

writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${outPath} for ${tag}.`);
