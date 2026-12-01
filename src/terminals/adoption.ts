export const TERMINAL_PREFIX = 'tmux: ';

export interface AdoptionEntry {
  /** The terminal name this entry was matched from. */
  name: string;
  sessionId: string;
  viewId?: string;
}

interface SessionLike {
  id: string;
  name: string;
  isView: boolean;
}

/** Decides which surviving terminals (by name) map to which live sessions. Unmatched names are omitted. */
export function matchAdoptions(terminalNames: readonly string[], sessions: readonly SessionLike[]): AdoptionEntry[] {
  const out: AdoptionEntry[] = [];
  for (const terminalName of terminalNames) {
    if (!terminalName.startsWith(TERMINAL_PREFIX)) continue;
    const name = terminalName.slice(TERMINAL_PREFIX.length);
    const s = sessions.find((x) => x.name === name);
    if (!s) continue;
    if (s.isView) {
      const base = sessions.find((x) => !x.isView && x.name === name.replace(/-view-\d+$/, ''));
      out.push({ name: terminalName, sessionId: base?.id ?? s.id, viewId: s.id });
    } else {
      out.push({ name: terminalName, sessionId: s.id });
    }
  }
  return out;
}
