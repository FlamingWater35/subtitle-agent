#!/usr/bin/env node
// Adds a release section to CHANGELOG.md from commits since the previous version tag
// and writes the same changes as a standalone list for the release-notes/latest.json
// scripts. Existing non-empty sections are preserved so curated notes are not lost.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const root = path.resolve(arg('root', path.resolve(import.meta.dirname, '..')));
const version = arg('version').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(
    'Usage: node scripts/changelog.mjs --version=1.2.0 [--date=YYYY-MM-DD] [--changes-out=release-changes.md]',
  );
  process.exit(1);
}
const tag = `v${version}`;
const date = arg('date', new Date().toISOString().slice(0, 10));
const changelogPath = path.join(root, 'CHANGELOG.md');
const changesArg = arg('changes-out', 'release-changes.md');
const changesPath = path.isAbsolute(changesArg) ? changesArg : path.join(root, changesArg);
const changelog = existsSync(changelogPath)
  ? readFileSync(changelogPath, 'utf8')
  : '# Changelog\n\n';

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function existingSection(text) {
  const marker = `## [${version}]`;
  const start = text.indexOf(marker);
  if (start === -1) return null;
  const lineEnd = text.indexOf('\n', start);
  const next = text.indexOf('\n## [', lineEnd);
  const body = text.slice(lineEnd, next === -1 ? undefined : next).trim();
  if (!body) return null;
  return body;
}

function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

function previousTag() {
  const current = parseVersion(version);
  const tags = git(['tag', '--sort=-v:refname'])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((candidate) => ({ candidate, parsed: parseVersion(candidate) }))
    .filter(({ parsed }) => parsed && compareVersions(parsed, current) < 0)
    .sort((left, right) => compareVersions(right.parsed, left.parsed));
  return tags[0]?.candidate ?? null;
}

function generatedChanges() {
  const previous = previousTag();
  const range = previous ? `${previous}..HEAD` : 'HEAD';
  const rows = git(['log', '--no-merges', '--reverse', '--pretty=format:%h%x09%s', range])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => {
      const [hash, ...subject] = row.split('\t');
      return { hash, subject: subject.join('\t').trim() };
    })
    .filter(({ subject }) => !/^(chore\(release\)|docs\(changelog\)|Merge )/i.test(subject));
  if (rows.length === 0) return '_No commit entries were recorded for this release._';
  return rows.map(({ hash, subject }) => `- ${subject} (${hash})`).join('\n');
}

let changes = existingSection(changelog);
if (!changes) {
  changes = generatedChanges();
  const section = `## [${version}] - ${date}\n\n${changes}`;
  const insertAt = (() => {
    const unreleased = changelog.indexOf('## [Unreleased]');
    if (unreleased !== -1) {
      const next = changelog.indexOf('\n## [', unreleased + 1);
      return next === -1 ? changelog.length : next + 1;
    }
    const first = changelog.indexOf('\n## [');
    return first === -1 ? changelog.length : first + 1;
  })();
  const updated = `${changelog.slice(0, insertAt).trimEnd()}\n\n${section}\n\n${changelog.slice(insertAt).trimStart()}`;
  writeFileSync(changelogPath, `${updated.trimEnd()}\n`);
  console.log(`Added ${version} to CHANGELOG.md from commits.`);
} else {
  console.log(`Using the existing ${version} section in CHANGELOG.md.`);
}

writeFileSync(changesPath, `${changes.trim()}\n`);
console.log(`Wrote ${path.relative(root, changesPath)} for ${tag}.`);
