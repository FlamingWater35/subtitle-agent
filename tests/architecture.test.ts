import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

function sourceFiles(directory: string): string[] {
  const fullDirectory = path.join(root, directory);
  const files: string[] = [];
  for (const name of readdirSync(fullDirectory)) {
    const fullPath = path.join(fullDirectory, name);
    if (statSync(fullPath).isDirectory()) {
      files.push(...sourceFiles(path.join(directory, name)));
    } else if (/\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      files.push(path.join(directory, name));
    }
  }
  return files;
}

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('architecture boundaries', () => {
  it('keeps pure packages free of DOM, Node, Tauri, React, and network imports', () => {
    const forbidden = [
      /(?:from|import\()\s*['"](?:node:|@tauri-apps|react\b|react-dom|@subtitle-agent\/adapter-)/,
      /\bwindow\./,
      /\bglobalThis\.window\b/,
      /\bfetch\s*\(/,
      /\brequire\s*\(/,
    ];
    for (const directory of [
      'packages/core-domain/src',
      'packages/ai-orchestrator/src',
      'packages/platform-ports/src',
    ]) {
      for (const file of sourceFiles(directory)) {
        const source = withoutComments(readFileSync(path.join(root, file), 'utf8'));
        for (const pattern of forbidden) {
          expect(source, `${file} must not match ${pattern}`).not.toMatch(pattern);
        }
      }
    }
  });

  it('keeps React UI code behind PlatformPorts and away from Node or Tauri APIs', () => {
    const forbidden = [
      /(?:from|import\()\s*['"]@tauri-apps\//,
      /\binvoke\s*\(/,
      /(?:from|import\()\s*['"]node:/,
      /child_process/,
    ];
    for (const file of sourceFiles('apps/desktop-ui/src')) {
      const source = withoutComments(readFileSync(path.join(root, file), 'utf8'));
      for (const pattern of forbidden) {
        expect(source, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
