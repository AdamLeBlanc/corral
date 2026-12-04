/** The user's login shell for commands Corral starts: an explicit choice, else $SHELL, else /bin/sh. */
export function userShell(override?: string): string {
  return override || process.env.SHELL || '/bin/sh';
}
