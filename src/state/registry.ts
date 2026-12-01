import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { RegistryEntry } from '../model/types';
import { readJsonSafe, writeJsonAtomic } from './atomic';
import { registryFile } from './paths';

export class Registry {
  constructor(private readonly stateDir: string) {}

  put(e: RegistryEntry): Promise<void> {
    return writeJsonAtomic(registryFile(this.stateDir, e.id), e);
  }

  get(id: string): Promise<RegistryEntry | null> {
    return readJsonSafe<RegistryEntry>(registryFile(this.stateDir, id));
  }

  async list(): Promise<RegistryEntry[]> {
    const dir = path.dirname(registryFile(this.stateDir, 'x'));
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const entries = await Promise.all(
      names
        .filter((n) => n.endsWith('.json'))
        .map((n) => readJsonSafe<RegistryEntry>(path.join(dir, n))),
    );
    return entries.filter((e): e is RegistryEntry => e !== null);
  }

  async remove(id: string): Promise<void> {
    await fs.rm(registryFile(this.stateDir, id), { force: true });
  }
}
