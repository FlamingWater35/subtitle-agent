#!/usr/bin/env node
// Regenerates the browser-side Google Fonts catalog.
//
// fonts.google.com/metadata/fonts does not send CORS headers, so the app must not
// query it at runtime. The catalog is generated at development time and committed;
// selected font files are downloaded directly from Google's CSS endpoint or raw
// GitHub (both send CORS headers).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const destination = path.join(root, 'apps', 'desktop-ui', 'src', 'data', 'google-fonts.json');
const metadataUrl = 'https://fonts.google.com/metadata/fonts';
const treeUrl = 'https://api.github.com/repos/google/fonts/git/trees/main?recursive=1';

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function chooseRegular(paths) {
  return [...paths].sort((a, b) => {
    const score = (value) => {
      let result = 0;
      if (value.includes('[')) result += 8; // variable fonts cover more weights
      if (/regular/i.test(value)) result += 4;
      if (/italic|oblique/i.test(value)) result -= 8;
      if (/\b(black|bold|light|thin|medium|semibold|extrabold)\b/i.test(value)) result -= 2;
      return result;
    };
    return score(b) - score(a) || a.length - b.length;
  })[0];
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'subtitle-agent-font-catalog' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

console.log('Fetching Google Fonts metadata and repository tree…');
const [metadata, tree] = await Promise.all([getJson(metadataUrl), getJson(treeUrl)]);
if (!Array.isArray(metadata.familyMetadataList)) {
  throw new Error('Google Fonts metadata did not include familyMetadataList.');
}
if (!Array.isArray(tree.tree)) throw new Error('GitHub tree response was incomplete.');

const byDirectory = new Map();
for (const entry of tree.tree) {
  if (!entry.path.endsWith('.ttf') || entry.path.includes('/static/')) continue;
  const directory = entry.path.split('/').slice(0, -1).join('/');
  const name = directory.split('/').pop();
  if (!name) continue;
  const list = byDirectory.get(name) ?? [];
  list.push(entry.path);
  byDirectory.set(name, list);
}

const families = metadata.familyMetadataList
  .map((entry) => {
    const candidates = byDirectory.get(slug(entry.family)) ?? [];
    const ttfPath = candidates.length > 0 ? chooseRegular(candidates) : null;
    return {
      family: entry.family,
      category: entry.category ?? 'Display',
      popularity: Number(entry.popularity ?? 0),
      ttfUrl: ttfPath
        ? `https://raw.githubusercontent.com/google/fonts/main/${encodeURI(ttfPath)}`
        : null,
    };
  })
  .sort((a, b) => a.popularity - b.popularity || a.family.localeCompare(b.family));

await mkdir(path.dirname(destination), { recursive: true });
await writeFile(
  destination,
  `${JSON.stringify(
    {
      source: 'https://fonts.google.com/metadata/fonts',
      generatedAt: new Date().toISOString(),
      count: families.length,
      families,
    },
    null,
    0,
  )}\n`,
);
const withTtf = families.filter((entry) => entry.ttfUrl).length;
console.log(`Wrote ${families.length} families (${withTtf} with full TTF) to ${path.relative(root, destination)}`);