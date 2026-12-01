import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TMUX_LINES, applyServerDefaults, createSessionWithAgentWindow, parseDefaultLine, type ParsedOption,
} from '../../../src/tmux/defaults';
import { withTmux } from '../../helpers/tmux';

const defaults = DEFAULT_TMUX_LINES.map(parseDefaultLine).filter((x): x is ParsedOption => x !== null);
const cwd = tmpdir();
const agentCommand = ['sh', '-c', 'sleep 60'];

describe('tmux defaults', () => {
  it('keeps a dead agent pane (with status) when the agent exits immediately', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      const { paneId } = await createSessionWithAgentWindow(c, {
        name: 'sess', cwd, env: {}, agentCommand: ['sh', '-c', 'exit 3'], defaults,
      });
      let pane;
      for (let i = 0; i < 50; i++) {
        pane = (await c.snapshot()).panes.find((p) => p.id === paneId);
        if (pane?.dead) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(pane).toMatchObject({ dead: true, deadStatus: 3, isAgent: true });
    }));

  for (const paneBase1 of [false, true]) {
    it(`creates a session with the agent window (pane-base-index 1: ${paneBase1})`, () =>
      withTmux(async (c) => {
        await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
        if (paneBase1) await c.run(['set', '-g', 'pane-base-index', '1']);
        const { sessionId, windowId, paneId } = await createSessionWithAgentWindow(c, {
          name: 'sess', cwd, env: {}, agentCommand, defaults,
        });
        expect(await c.getOption('session', sessionId, 'history-limit')).toBe('100000');
        expect((await c.run(['display', '-p', '-t', paneId, '#{history_limit}'])).trim()).toBe('100000');
        const indexes = (await c.run(['list-windows', '-t', sessionId, '-F', '#{window_index}'])).trim().split('\n');
        expect(indexes).toEqual(['1']);
        expect(await c.getOption('pane', paneId, 'remain-on-exit')).toBe('on');
        const snap = await c.snapshot();
        expect(snap.panes.find((p) => p.id === paneId)?.isAgent).toBe(true);
        expect(await c.getOption('window', windowId, 'pane-border-status')).toBe('top');
        expect(await c.getOption('window', windowId, 'aggressive-resize')).toBe('on');
        expect(await c.getOption('window', windowId, 'monitor-bell')).toBe('on');

        await c.run(['new-window', '-d', '-t', `${sessionId}:`]);
        const ids = (await c.run(['list-windows', '-t', sessionId, '-F', '#{window_id}'])).trim().split('\n');
        const other = ids.find((w) => w !== windowId)!;
        expect(await c.getOption('window', other, 'pane-border-status')).toBe('top');
        expect(await c.getOption('window', other, 'pane-border-format')).toBe(' #P #{pane_current_command} ');
      }));
  }

  it('does not duplicate appended entries after a partial first run', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      // A first run that failed after one append: no init flag, extkeys already present.
      await c.run(['set', '-as', 'terminal-features', ',xterm*:extkeys']);
      await applyServerDefaults(c, defaults);
      const tf = await c.run(['show', '-s', 'terminal-features']);
      expect(tf.match(/extkeys/g)).toHaveLength(1);
      expect(tf.match(/:RGB/g)).toHaveLength(1);
    }));

  it('does not duplicate appended entries when two launches apply defaults at once', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      await Promise.all([applyServerDefaults(c, defaults), applyServerDefaults(c, defaults)]);
      const tf = await c.run(['show', '-s', 'terminal-features']);
      expect(tf.match(/extkeys/g)).toHaveLength(1);
      expect(tf.match(/:RGB/g)).toHaveLength(1);
    }));

  it('releases the init flag when a server default fails, so the next launch retries', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      const bad = [...defaults, parseDefaultLine('set -s corral-no-such-option 1')!];
      await expect(applyServerDefaults(c, bad)).rejects.toThrow();
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBeNull();
      await applyServerDefaults(c, defaults);
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBe('1');
      const tf = await c.run(['show', '-s', 'terminal-features']);
      expect(tf.match(/extkeys/g)).toHaveLength(1);
    }));

  it('appends an entry repeated within one value only once', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      await applyServerDefaults(c, [parseDefaultLine("set -as terminal-overrides ',q*:Tc,q*:Tc'")!]);
      const lines = (await c.getOption('server', undefined, 'terminal-overrides'))!.split('\n');
      expect(lines.filter((l) => l === 'q*:Tc')).toHaveLength(1);
    }));

  it('finishes a run that was interrupted mid-way (stale pending marker)', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      // A run claimed the marker long ago and died before setting anything.
      await c.run(['set', '-g', '@corral_server_init', `pending:${Date.now() - 10 * 60_000}`]);
      await applyServerDefaults(c, defaults);
      expect(await c.getOption('server', undefined, 'escape-time')).toBe('10');
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBe('1');
      const tf = await c.run(['show', '-s', 'terminal-features']);
      expect(tf.match(/extkeys/g)).toHaveLength(1);
    }));

  it('leaves a run in progress alone (fresh pending marker)', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      const marker = `pending:${Date.now()}`;
      await c.run(['set', '-g', '@corral_server_init', marker]);
      await applyServerDefaults(c, defaults);
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBe(marker);
      expect(await c.run(['show', '-s', 'terminal-features'])).not.toMatch(/extkeys/);
    }));

  it('applies server defaults again when the marker was reset to an empty value', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      await c.run(['set', '-g', '@corral_server_init', '']);
      await applyServerDefaults(c, defaults);
      expect(await c.getOption('server', undefined, 'escape-time')).toBe('10');
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBe('1');
    }));

  it('appends only the missing entries of a multi-entry value', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      await c.run(['set', '-as', 'terminal-overrides', ',a*:Tc']);
      await applyServerDefaults(c, [parseDefaultLine("set -as terminal-overrides ',a*:Tc,b*:RGB,'")!]);
      const lines = (await c.getOption('server', undefined, 'terminal-overrides'))!.split('\n');
      expect(lines.filter((l) => l === 'a*:Tc')).toHaveLength(1);
      expect(lines.filter((l) => l === 'b*:RGB')).toHaveLength(1);
    }));

  it('applies server defaults once', () =>
    withTmux(async (c) => {
      await c.run(['start-server', ';', 'new-session', '-d', '-s', 'keepalive']);
      await applyServerDefaults(c, defaults);
      await applyServerDefaults(c, defaults);
      expect(await c.getOption('server', undefined, 'escape-time')).toBe('10');
      expect(await c.getOption('global', undefined, '@corral_server_init')).toBe('1');
      const tf = await c.run(['show', '-s', 'terminal-features']);
      expect(tf.match(/extkeys/g)).toHaveLength(1);
    }));
});
