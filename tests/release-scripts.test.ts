import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = process.cwd();
const tempDirs: string[] = [];

function tempDir(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'subtitle-agent-release-'));
  tempDirs.push(directory);
  return directory;
}

function touch(directory: string, name: string, content = ''): void {
  const fullPath = path.join(directory, name);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function sampleAssets(includeAppImage = true): string {
  const directory = tempDir();
  touch(directory, 'Subtitle.Agent_1.2.0_x64-setup.exe', 'exe');
  touch(directory, 'Subtitle.Agent_1.2.0_x64-setup.exe.sig', 'WINDOWS-SIG\n');
  touch(directory, 'Subtitle.Agent_1.2.0_x64_en-US.msi', 'msi');
  touch(directory, 'Subtitle-Agent_1.2.0_windows-x64_portable.zip', 'zip');
  if (includeAppImage) {
    touch(directory, 'Subtitle.Agent_1.2.0_amd64.AppImage', 'appimage');
    touch(directory, 'Subtitle.Agent_1.2.0_amd64.AppImage.sig', 'LINUX-SIG\n');
  }
  touch(directory, 'Subtitle.Agent_1.2.0_amd64.deb', 'deb');
  touch(directory, 'Subtitle.Agent-1.2.0-1.x86_64.rpm', 'rpm');
  touch(directory, 'Subtitle-Agent_1.2.0_linux-x64_portable.tar.gz', 'tar');
  touch(directory, 'SHA256SUMS.txt', 'checksums');
  return directory;
}

function runScript(script: string, args: string[]) {
  return spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('release notes script', () => {
  it('tables every Windows and Linux build with encoded release URLs', () => {
    const assets = sampleAssets();
    const changes = path.join(assets, 'release-changes.md');
    writeFileSync(changes, '- feat(updater): add in-app updates (abc1234)\n');
    const output = path.join(assets, 'release-notes.md');
    const result = runScript('release-notes.mjs', [
      '--version=1.2.0',
      '--tag=v1.2.0',
      '--repo=FlamingWater35/subtitle-agent',
      `--assets-dir=${assets}`,
      `--changes-file=${changes}`,
      `--out=${output}`,
    ]);
    expect(result.status, result.stderr).toBe(0);
    const notes = readFileSync(output, 'utf8');
    expect(notes).toContain('## Downloads');
    expect(notes).toContain('### Windows');
    expect(notes).toContain('### Linux');
    expect(notes).toContain('| Installer (NSIS) |');
    expect(notes).toContain(
      'https://github.com/FlamingWater35/subtitle-agent/releases/download/v1.2.0/Subtitle.Agent_1.2.0_x64-setup.exe',
    );
    expect(notes).toContain('Installer (MSI)');
    expect(notes).toContain('Portable (unzip and run)');
    expect(notes).toContain('AppImage (single file)');
    expect(notes).toContain('Debian package (.deb)');
    expect(notes).toContain('RPM package (.rpm)');
    expect(notes).toContain('Portable (untar and run)');
    expect(notes).toContain(
      '[`SHA256SUMS.txt`](https://github.com/FlamingWater35/subtitle-agent/releases/download/v1.2.0/SHA256SUMS.txt)',
    );
    expect(notes).toContain('## Changes');
    expect(notes).toContain('- feat(updater): add in-app updates (abc1234)');
  });

  it('fails when a required build artifact is absent', () => {
    const assets = sampleAssets(false);
    const changes = path.join(assets, 'release-changes.md');
    writeFileSync(changes, '- fix: test\n');
    const result = runScript('release-notes.mjs', [
      '--version=1.2.0',
      `--assets-dir=${assets}`,
      `--changes-file=${changes}`,
      `--out=${path.join(assets, 'release-notes.md')}`,
    ]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('appimage');
  });
});

describe('latest.json script', () => {
  it('publishes signed Windows NSIS and Linux AppImage entries', () => {
    const assets = sampleAssets();
    const changes = path.join(assets, 'release-changes.md');
    writeFileSync(changes, '- feat: update\n');
    const output = path.join(assets, 'latest.json');
    const result = runScript('latest-json.mjs', [
      '--version=1.2.0',
      '--tag=v1.2.0',
      `--assets-dir=${assets}`,
      `--changes-file=${changes}`,
      `--out=${output}`,
      '--date=2026-12-16T00:00:00.000Z',
    ]);
    expect(result.status, result.stderr).toBe(0);
    const manifest = JSON.parse(readFileSync(output, 'utf8')) as {
      version: string;
      notes: string;
      pub_date: string;
      platforms: Record<string, { signature: string; url: string }>;
    };
    expect(manifest.version).toBe('1.2.0');
    expect(manifest.notes).toBe('- feat: update');
    expect(manifest.pub_date).toBe('2026-12-16T00:00:00.000Z');
    expect(manifest.platforms['windows-x86_64']).toMatchObject({
      signature: 'WINDOWS-SIG',
    });
    expect(manifest.platforms['windows-x86_64']?.url).toContain(
      'Subtitle.Agent_1.2.0_x64-setup.exe',
    );
    expect(manifest.platforms['linux-x86_64']).toMatchObject({ signature: 'LINUX-SIG' });
    expect(manifest.platforms['linux-x86_64']?.url).toContain('.AppImage');
  });

  it('requires a signature for each updater artifact', () => {
    const assets = sampleAssets();
    rmSync(path.join(assets, 'Subtitle.Agent_1.2.0_x64-setup.exe.sig'));
    const result = runScript('latest-json.mjs', [
      '--version=1.2.0',
      `--assets-dir=${assets}`,
      `--out=${path.join(assets, 'latest.json')}`,
    ]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Missing signature');
  });
});

describe('changelog script', () => {
  it('adds commit subjects with short hashes to CHANGELOG.md', () => {
    const directory = tempDir();
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'user.email', 'test@example.com']);
    writeFileSync(
      path.join(directory, 'CHANGELOG.md'),
      '# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-01-01\n\n- initial\n',
    );
    git(['add', 'CHANGELOG.md']);
    git(['commit', '-m', 'chore: initial']);
    git(['tag', 'v1.0.0']);
    writeFileSync(path.join(directory, 'feature.txt'), 'feature\n');
    git(['add', 'feature.txt']);
    git(['commit', '-m', 'feat(updater): add background downloads']);
    const shortHash = git(['rev-parse', '--short', 'HEAD']).trim();

    const result = runScript('changelog.mjs', [
      '--version=1.1.0',
      '--date=2026-12-16',
      `--root=${directory}`,
      `--changes-out=${path.join(directory, 'release-changes.md')}`,
    ]);
    expect(result.status, result.stderr).toBe(0);
    const changelog = readFileSync(path.join(directory, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [1.1.0] - 2026-12-16');
    expect(changelog).toContain(`- feat(updater): add background downloads (${shortHash})`);
    expect(readFileSync(path.join(directory, 'release-changes.md'), 'utf8')).toContain(
      `(${shortHash})`,
    );
  });
});

describe('checksum script', () => {
  it('writes bare, sorted file names so downloads can be verified in place', () => {
    const assets = sampleAssets();
    const output = path.join(assets, 'SHA256SUMS.txt');
    const result = runScript('checksums.mjs', [
      `--assets-dir=${assets}`,
      `--out=${output}`,
    ]);
    expect(result.status, result.stderr).toBe(0);
    const lines = readFileSync(output, 'utf8').trim().split(/\r?\n/);
    expect(lines.length).toBe(7);
    expect(lines.every((line) => /^[0-9a-f]{64}  [^/\\]+$/.test(line))).toBe(true);
    expect(lines.some((line) => line.endsWith('  Subtitle.Agent_1.2.0_x64-setup.exe'))).toBe(true);
    const names = lines.map((line) => line.slice(66));
    expect(names).toEqual([...names].sort((left, right) => left.localeCompare(right)));
  });
});

describe('asset name normalization', () => {
  it('replaces spaces with dots like the GitHub release API does', () => {
    const assets = tempDir();
    touch(assets, 'Subtitle Agent_1.2.0_x64-setup.exe', 'exe');
    touch(assets, 'nested/Subtitle Agent_1.2.0_x64_en-US.msi', 'msi');
    const result = runScript('normalize-release-assets.mjs', [`--assets-dir=${assets}`]);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(path.join(assets, 'Subtitle.Agent_1.2.0_x64-setup.exe'), 'utf8')).toBe('exe');
    expect(
      readFileSync(path.join(assets, 'nested', 'Subtitle.Agent_1.2.0_x64_en-US.msi'), 'utf8'),
    ).toBe('msi');
  });
});
