import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { StatusRecord } from '../model/types';
import { readJsonSafe, writeJsonAtomic } from './atomic';
import { ackFile, inboxFile, statusFile } from './paths';

export class StatusStore {
  constructor(private readonly stateDir: string) {}

  read(id: string): Promise<StatusRecord | null> {
    return readJsonSafe<StatusRecord>(statusFile(this.stateDir, id));
  }

  async readAck(id: string): Promise<number | null> {
    const v = await readJsonSafe<number>(ackFile(this.stateDir, id));
    return typeof v === 'number' ? v : null;
  }

  ack(id: string, ts: number = Date.now()): Promise<void> {
    return writeJsonAtomic(ackFile(this.stateDir, id), ts);
  }

  async remove(id: string): Promise<void> {
    await fs.rm(statusFile(this.stateDir, id), { force: true });
    await fs.rm(ackFile(this.stateDir, id), { force: true });
    await fs.rm(inboxFile(this.stateDir, id), { force: true });
  }

  async listIds(): Promise<string[]> {
    let names: string[];
    try {
      names = await fs.readdir(path.dirname(statusFile(this.stateDir, 'x')));
    } catch {
      return [];
    }
    const ids = new Set<string>();
    for (const n of names) {
      const m = /^(.+)\.(json|ack)$/.exec(n);
      if (m) ids.add(m[1]);
    }
    return [...ids];
  }
}
