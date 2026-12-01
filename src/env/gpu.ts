import { execFile } from 'node:child_process';

export interface Gpu {
  index: number;
  name: string;
  memUsedMiB: number;
  memTotalMiB: number;
}

export function parseNvidiaSmi(csv: string): Gpu[] {
  const gpus: Gpu[] = [];
  for (const line of csv.split('\n')) {
    if (!line.trim()) continue;
    const [index, name, used, total] = line.split(',').map((s) => s.trim());
    if (total === undefined) continue;
    gpus.push({ index: Number(index), name, memUsedMiB: Number(used), memTotalMiB: Number(total) });
  }
  return gpus;
}

/** Empty when nvidia-smi is missing or fails. */
export function listGpus(): Promise<Gpu[]> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=index,name,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 5000, encoding: 'utf8' },
      (err, stdout) => resolve(err ? [] : parseNvidiaSmi(stdout)),
    );
  });
}

/** Short GPU setting of a session env, for the Sessions view; undefined when unset (all GPUs). */
export function gpuSummary(env: Record<string, string>): string | undefined {
  const v = env.CUDA_VISIBLE_DEVICES;
  if (v === undefined) return undefined;
  return v.trim() === '' ? 'CPU only' : `GPU ${v}`;
}
