import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export async function installNotifier(bundledPath: string, stateDir: string): Promise<string> {
  const target = path.join(stateDir, 'bin', 'notifier.sh');
  const content = await fs.readFile(bundledPath);
  const existing = await fs.readFile(target).catch(() => null);
  if (!existing || !existing.equals(content)) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp.${process.pid}`;
    await fs.writeFile(tmp, content);
    await fs.chmod(tmp, 0o755);
    await fs.rename(tmp, target);
  }
  return target;
}
