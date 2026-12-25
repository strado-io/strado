import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { seedConfig } from '../../src/seedConfig.js';

describe('seedConfig', () => {
  let configDir: string;

  beforeEach(async () => {
    configDir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'seed-config-')), 'config');
  });

  it('fresh install creates default workspace structure', async () => {
    await seedConfig(configDir);
    const wsFile = JSON.parse(await fs.readFile(path.join(configDir, 'workspaces.json'), 'utf8'));
    expect(wsFile.workspaces).toHaveLength(1);
    expect(wsFile.workspaces[0].id).toBe('default');
    expect(wsFile.activeWorkspaceId).toBe('default');
    const repos = JSON.parse(
      await fs.readFile(path.join(configDir, 'workspaces', 'default', 'repos.json'), 'utf8'),
    );
    expect(repos).toEqual({ repos: [] });
    const state = JSON.parse(
      await fs.readFile(path.join(configDir, 'workspaces', 'default', 'state.json'), 'utf8'),
    );
    expect(state).toEqual({ worktrees: {} });
  });

  it('is idempotent — second run is a no-op', async () => {
    await seedConfig(configDir);
    const before = await fs.readFile(path.join(configDir, 'workspaces.json'), 'utf8');
    await seedConfig(configDir);
    const after = await fs.readFile(path.join(configDir, 'workspaces.json'), 'utf8');
    expect(after).toBe(before);
  });

  it('regenerating a missing workspaces.json preserves existing workspace dirs', async () => {
    // strado data exists on disk but the registry file is gone — the rebuilt
    // registry must include an entry for it, not orphan the data.
    await fs.mkdir(path.join(configDir, 'workspaces', 'strado'), { recursive: true });
    await fs.writeFile(
      path.join(configDir, 'workspaces', 'strado', 'repos.json'),
      JSON.stringify({ repos: [] }),
    );

    await seedConfig(configDir);
    const wsFile = JSON.parse(await fs.readFile(path.join(configDir, 'workspaces.json'), 'utf8'));
    const ids = wsFile.workspaces.map((w: { id: string }) => w.id);
    expect(ids).toContain('default');
    expect(ids).toContain('strado');
    expect(wsFile.activeWorkspaceId).toBe('default');
  });

  it('does not leave a .tmp file behind after a successful fresh install', async () => {
    await seedConfig(configDir);
    const entries = await fs.readdir(configDir);
    const tmpFiles = entries.filter((n) => n.includes('.tmp'));
    expect(tmpFiles).toEqual([]);
  });
});
