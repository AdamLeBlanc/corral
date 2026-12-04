import { describe, expect, it } from 'vitest';
import { launcherDeps } from '../../../src/services/launcherDeps';
import type { Services } from '../../../src/services/services';
import type { Settings } from '../../../src/settings';

function services(cgroupScript: Promise<string | undefined>): Services {
  const settings = { tmuxDefaults: [], remoteControl: false } as unknown as Settings;
  return { stateDir: '/state', notifierPath: '/state/bin/notifier.sh', cgroupScript, settings: () => settings } as unknown as Services;
}

describe('launcherDeps', () => {
  it('waits for the cgroup probe, so a launch started while it runs still gets a scope', async () => {
    let resolve!: (v: string | undefined) => void;
    const deps = launcherDeps(services(new Promise((r) => (resolve = r))));
    let settled = false;
    void deps.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    resolve('/state/bin/corral-cgroup.sh');
    expect((await deps).cgroupScript).toBe('/state/bin/corral-cgroup.sh');
  });

  it('launches unwrapped when delegation is unavailable', async () => {
    expect((await launcherDeps(services(Promise.resolve(undefined)))).cgroupScript).toBeUndefined();
  });
});
