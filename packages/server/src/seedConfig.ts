import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_WS_ID = 'default';

type SeedWorkspace = {
  id: string;
  name: string;
  color: string;
  icon: string;
  defaultPortBase: number;
  logDir: null;
};

const DEFAULT_WORKSPACE: SeedWorkspace = {
  id: DEFAULT_WS_ID,
  name: 'Personal',
  color: '#f97f1b',
  icon: 'P',
  defaultPortBase: 8080,
  logDir: null,
};

async function atomicWriteJson(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2));
  await fsp.rename(tmp, file);
}

// A missing workspaces.json must never orphan data that already lives under
// config/workspaces/<id>/ — regenerate a registry entry for every such dir.
async function existingWorkspaceEntries(configDir: string): Promise<SeedWorkspace[]> {
  const wsRoot = path.join(configDir, 'workspaces');
  if (!fs.existsSync(wsRoot)) return [];
  const dirs = (await fsp.readdir(wsRoot, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && d.name !== DEFAULT_WS_ID && /^[a-z0-9-]+$/.test(d.name))
    .map((d) => d.name);
  return dirs.map((id) => ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    color: '#10b981',
    icon: id.charAt(0).toUpperCase(),
    defaultPortBase: 8080,
    logDir: null,
  }));
}

/** First run: a default workspace, empty. Later runs: nothing, unless
 * workspaces.json went missing, which is then rebuilt. */
export async function seedConfig(configDir: string): Promise<void> {
  const workspacesFile = path.join(configDir, 'workspaces.json');
  if (fs.existsSync(workspacesFile)) return;

  const defaultDir = path.join(configDir, 'workspaces', DEFAULT_WS_ID);
  const reposFile = path.join(defaultDir, 'repos.json');
  const stateFile = path.join(defaultDir, 'state.json');
  if (!fs.existsSync(reposFile)) await atomicWriteJson(reposFile, { repos: [] });
  if (!fs.existsSync(stateFile)) await atomicWriteJson(stateFile, { worktrees: {} });
  const preserved = await existingWorkspaceEntries(configDir);
  await atomicWriteJson(workspacesFile, { activeWorkspaceId: DEFAULT_WS_ID, workspaces: [DEFAULT_WORKSPACE, ...preserved] });
}
