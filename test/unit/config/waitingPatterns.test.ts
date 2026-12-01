import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILTIN_PROVIDERS } from '../../../src/config/providers';

// Fixtures are real screens captured from claude 2.1.333 and codex-cli 0.172.0 in tmux.
const fixture = (name: string) => readFileSync(`test/unit/fixtures/${name}`, 'utf8');
const matches = (id: string, text: string) =>
  BUILTIN_PROVIDERS.find((p) => p.id === id)!.waitingPatterns.some((src) => new RegExp(src).test(text));

describe('builtin waitingPatterns against real CLI screens', () => {
  it('claude: permission prompt', () => expect(matches('claude', fixture('claude-prompt.txt'))).toBe(true));
  it('claude: folder trust prompt', () => expect(matches('claude', fixture('claude-trust.txt'))).toBe(true));
  it('codex: command approval prompt', () => expect(matches('codex', fixture('codex-prompt.txt'))).toBe(true));

  it('idle screens do not match', () => {
    expect(matches('claude', '❯ Try "how do I log an error?"\n  ⏵⏵ auto mode on (shift+tab to cycle)')).toBe(false);
    expect(matches('codex', '› Ask Codex to do anything\n  GPT-6.2-Sol medium · ~/projects/x\n  ← for agents · ? for shortcuts')).toBe(false);
    // A codex reply that merely mentions approving something is not a prompt.
    expect(matches('codex', '• Approve the PR once CI passes.\n› Ask Codex to do anything')).toBe(false);
  });
});
