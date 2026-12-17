#!/usr/bin/env node
// Writes SHA256SUMS.txt with bare file names so users can verify downloaded
// assets in one directory with `sha256sum -c SHA256SUMS.txt` (or Get-FileHash).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const assetsDir = arg('assets-dir');
const outPath = arg('out', path.join(assetsDir || '.', 'SHA256SUMS.txt'));

if (!assetsDir) {
  console.error('Usage: node scripts/checksums.mjs --assets-dir=artifacts [--out=artifacts/SHA256SUMS.txt]');
  process.exit(1);
}

function collectFiles(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    const fullPath = path.join(directory, name);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else if (
      /\.(?:msi|exe|AppImage|deb|rpm|zip|tar\.gz)$/i.test(name) ||
      name === 'latest.json'
    ) {
      files.push({ name, path: fullPath });
    }
  }
  return files;
}

const files = collectFiles(assetsDir).sort((left, right) => left.name.localeCompare(right.name));
const names = new Set();
const lines = [];
for (const file of files) {
  if (names.has(file.name)) {
    console.error(`Duplicate release asset name: ${file.name}`);
    process.exit(1);
  }
  names.add(file.name);
  const digest = createHash('sha256').update(readFileSync(file.path)).digest('hex');
  lines.push(`${digest}  ${file.name}`);
}
if (lines.length === 0) {
  console.error(`No release assets found in ${assetsDir}.`);
  process.exit(1);
}
writeFileSync(outPath, `${lines.join('\n')}\n`);
console.log(`Wrote ${outPath} with ${lines.length} checksums.`);
