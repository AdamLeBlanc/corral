import { sanitizeSessionName } from '../tmux/client';

/** `<base>-view-N` with N the smallest positive integer not already used. */
export function nextViewName(existingNames: readonly string[], base: string): string {
  const prefix = `${sanitizeSessionName(base)}-view-`;
  const taken = new Set(existingNames);
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}
