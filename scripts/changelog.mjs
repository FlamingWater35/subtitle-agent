#!/usr/bin/env node
// Produces release notes from CHANGELOG.md. If a version section is missing, it is
// generated from the commits since the previous v* tag and inserted into the file.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const arg = (name, fallback = '') =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ??
  fallback;
const version = arg('version').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/changelog.mjs --version=1.0.0 [--date=YYYY-MM-DD]');
  process.exit(1);
}
const tag = `v${version}`;
const date = arg('date', new Date().toISOString().slice(0, 10));
const changelogPath = path.join(root, 'CHANGELOG.md');
const notesPath = path.join(root, arg('notes-out', 'release-notes.md'));
const changelog = existsSync(changelogPath)
  ? readFileSync(changelogPath, 'utf8')
  : '# Changelog\n\n';

function existingSection(text) {
  const marker = `## [${version}]`;
  const start = text.indexOf(marker);
  if (start === -1) return null;
  const lineEnd = text.indexOf('\n', start);
  const next = text.indexOf('\n## [', lineEnd);
  const heading = lineEnd === -1 ? text.slice(start) : text.slice(start, lineEnd);
  const body = text.slice(lineEnd, next === -1 ? undefined : next).trim();
  if (!body) return null;
  return `${heading}\n\n${body}`;
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

function previousTag() {
  const tags = git(['tag', '--sort=-v:refname']).split(/\r?\n/).filter(Boolean);
  return tags.find((candidate) => candidate !== tag && /^v\d+\.\d+\.\d+$/.test(candidate)) ?? null;
}

function generatedSection() {
  const previous = previousTag();
  const range = previous ? `${previous}..HEAD` : 'HEAD';
  const rows = git(['log', '--no-merges', '--pretty=format:%h%x09%s', range])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => {
      const [hash, ...subject] = row.split('\t');
      return { hash, subject: subject.join('\t').trim() };
    })
    .filter(({ subject }) => !/^(chore\(release\)|docs\(changelog\)|Merge )/i.test(subject));

  const groups = new Map([
    ['feat', 'Added'],
    ['fix', 'Fixed'],
    ['perf', 'Performance'],
    ['refactor', 'Changed'],
    ['docs', 'Documentation'],
    ['test', 'Tests'],
    ['build', 'Maintenance'],
    ['ci', 'Maintenance'],
    ['chore', 'Maintenance'],
  ]);
  const sections = new Map();
  for (const row of rows) {
    const type = /^([a-z]+)(?:\([^)]*\))?:/.exec(row.subject)?.[1]?.toLowerCase() ?? 'other';
    const heading = groups.get(type) ?? 'Other changes';
    const text =
      type === 'other'
        ? row.subject
        : row.subject.replace(/^([a-z]+)\(([^)]*)\):/, '**$2:**').replace(/^[a-z]+:\s*/, '');
    const list = sections.get(heading) ?? [];
    list.push(`- ${text} (\`${row.hash}\`)`);
    sections.set(heading, list);
  }

  const body = sections.size
    ? [...sections.entries()].map(([heading, items]) => `### ${heading}\n\n${items.join('\n')}`).join('\n\n')
    : '_No commit entries were recorded for this release._';
  return `## [${version}] - ${date}\n\n${body}`;
}

let section = existingSection(changelog);
if (!section) {
  section = generatedSection();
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

const notes = `${section.trim()}\n\n### Downloads\n\nInstallers and portable archives are attached to this release, along with\n\`SHA256SUMS.txt\`.\n`;
writeFileSync(notesPath, notes);

if (process.env.GITHUB_OUTPUT) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ntag=${tag}\nnotes=${notesPath}\n`);
}
console.log(`Wrote ${path.relative(root, notesPath)} for ${tag}.`);
