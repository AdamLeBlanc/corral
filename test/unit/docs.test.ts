import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOldNames, OLD_NAME_RE } from '../helpers/oldNames';

const root = resolve(__dirname, '../..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** README, CONTRIBUTING and docs/*.md (not docs/superpowers/**). */
function linkedDocs(): string[] {
  const docs = readdirSync(join(root, 'docs'))
    .filter((n) => n.endsWith('.md'))
    .map((n) => join(root, 'docs', n));
  return [join(root, 'README.md'), join(root, 'CONTRIBUTING.md'), ...docs];
}

/** Targets of markdown links and images, and of HTML src/href attributes. */
function linkTargets(text: string): string[] {
  const targets: string[] = [];
  for (const m of text.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) targets.push(m[1]);
  for (const m of text.matchAll(/\b(?:src|href)="([^"]+)"/g)) targets.push(m[1]);
  return targets;
}

describe('docs', () => {
  it('relative links resolve', () => {
    const broken: string[] = [];
    for (const file of linkedDocs()) {
      for (const target of linkTargets(readFileSync(file, 'utf8'))) {
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const path = target.split('#')[0];
        if (!existsSync(resolve(dirname(file), path))) broken.push(`${file}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('README has the essentials', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    for (const s of [
      'code --install-extension',
      'Open VSX',
      'Switch to Pre-Release Version',
      'npm install',
      'npm run build',
      'tmux',
      'docs/media/demo.gif',
      'resources/logo.svg',
    ]) {
      expect(readme, s).toContain(s);
    }
    expect(readme).not.toMatch(OLD_NAME_RE);
    // vsce package rejects SVG images in the README unless they come from a trusted badge host.
    expect(readme).not.toMatch(/<img[^>]+src="(?!https?:)[^"]+\.svg"/);
  });

  it('no old names in docs or GitHub files', () => {
    const files = [
      ...linkedDocs(),
      join(root, 'CHANGELOG.md'),
      ...walk(join(root, '.github')),
    ];
    expect(findOldNames(files)).toEqual([]);
  });

  it('no email addresses in docs or GitHub files', () => {
    const files = [...linkedDocs(), join(root, 'CHANGELOG.md'), ...walk(join(root, '.github'))];
    const hits = files.filter((f) => /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/i.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
