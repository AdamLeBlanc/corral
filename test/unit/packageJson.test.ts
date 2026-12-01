import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TMUX_LINES } from '../../src/tmux/defaults';

describe('package.json', () => {
  it('corral.tmuxDefaults default matches DEFAULT_TMUX_LINES', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.contributes.configuration.properties['corral.tmuxDefaults'].default).toEqual(DEFAULT_TMUX_LINES);
  });

  it('remote control is off unless the user turns it on', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.contributes.configuration.properties['corral.remoteControl'].default).toBe(false);
    expect(readFileSync('src/settings.ts', 'utf8')).toContain("c.get<boolean>('remoteControl', false)");
  });

  describe('marketplace metadata', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const repo = 'https://github.com/AdamLeBlanc/corral';

    it('points at the icon, repo, issues and homepage', () => {
      expect(pkg.icon).toBe('resources/icon.png');
      expect(pkg.repository.url).toBe(repo);
      expect(pkg.bugs.url).toBe(`${repo}/issues`);
      expect(pkg.homepage).toBe(`${repo}#readme`);
    });

    it('has categories, keywords and a gallery banner', () => {
      expect(pkg.categories).toEqual(['AI', 'Other']);
      for (const k of ['tmux', 'claude', 'codex', 'agents', 'worktree']) {
        expect(pkg.keywords).toContain(k);
      }
      expect(pkg.galleryBanner).toEqual({ color: '#2a1620', theme: 'dark' });
    });

    it('is publishable', () => {
      expect(pkg.private).toBeUndefined();
      expect(pkg.scripts.package).not.toContain('--allow-missing-repository');
    });
  });

  it('icon is a 256x256 PNG', () => {
    const buf = readFileSync('resources/icon.png');
    expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(buf.readUInt32BE(16)).toBe(256);
    expect(buf.readUInt32BE(20)).toBe(256);
  });

  it('activity bar uses the hat SVG', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.contributes.viewsContainers.activitybar[0].icon).toBe('resources/corral-activitybar.svg');
    expect(existsSync('resources/corral-activitybar.svg')).toBe(true);
  });
});
