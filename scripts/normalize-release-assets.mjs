#!/usr/bin/env node
// GitHub replaces spaces in release asset names with dots. Normalize before
// generating checksums, latest.json, and links so every URL matches the uploaded
// asset and `sha256sum -c SHA256SUMS.txt` works with downloaded file names.
import { existsSync, readdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const assetsDir = arg('assets-dir');

if (!assetsDir) {
  console.error('Usage: node scripts/normalize-release-assets.mjs --assets-dir=artifacts');
  process.exit(1);
}

function normalize(directory) {
  for (const name of readdirSync(directory)) {
    const fullPath = path.join(directory, name);
    if (statSync(fullPath).isDirectory()) {
      normalize(fullPath);
      continue;
    }
    const target = name.replace(/ /g, '.');
    if (target === name) continue;
    const targetPath = path.join(directory, target);
    if (existsSync(targetPath)) {
      console.error(`Cannot normalize ${name}: ${target} already exists.`);
      process.exit(1);
    }
    renameSync(fullPath, targetPath);
    console.log(`Renamed ${name} -> ${target}`);
  }
}

normalize(assetsDir);
console.log(`Normalized release asset names in ${assetsDir}.`);
