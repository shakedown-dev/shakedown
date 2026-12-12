import { describe, expect, it, vi } from 'vitest';
import { RunSetupError, runScripts } from '../src/index.js';
import { fixtureProject, tempDir } from './helpers.js';

describe('drivers', () => {
  it('refuses a Script whose driver is not available, before any browser opens', async () => {
    const dir = await fixtureProject({
      baseUrl: 'http://127.0.0.1:1',
      script: 'driver: android\nsteps:\n  - { id: home, action: goto, url: / }\n',
    });
    const launch = vi.fn();
    const err = await runScripts({ projectDir: dir, outDir: await tempDir(), launch }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(RunSetupError);
    expect(err.kind).toBe('driver');
    expect(err.message).toContain('"android" driver is not available');
    expect(launch).not.toHaveBeenCalled();
  });
});
