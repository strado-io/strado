// Which editors are on this machine: a CLI found the way language servers are
// (PATH, the common bin dirs, node version managers), or on macOS an app
// bundle in /Applications or ~/Applications (opened with `open -a`).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Detect } from '../lsp/detect.js';
import { EDITORS, type EditorSpec, type EditorStatus } from './types.js';

export type EditorDetectDeps = {
  detect: Detect;
  platform?: NodeJS.Platform;
  /** Where macOS app bundles are looked for. */
  appDirs?: string[];
};

export type FoundEditor = {
  spec: EditorSpec;
  /** The CLI's resolved path, or null. */
  cli: string | null;
  /** The macOS app name to `open -a`, or null. */
  app: string | null;
  available: boolean;
};

const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);

/** The editor's app bundle in /Applications or ~/Applications, or null. */
export async function macAppPath(
  spec: EditorSpec, dirs = ['/Applications', path.join(os.homedir(), 'Applications')],
): Promise<string | null> {
  if (!spec.macApp) return null;
  for (const dir of dirs) {
    const app = path.join(dir, `${spec.macApp}.app`);
    if (await isDir(app)) return app;
  }
  return null;
}

export async function findEditor(spec: EditorSpec, deps: EditorDetectDeps): Promise<FoundEditor> {
  if (spec.id === 'system') return { spec, cli: null, app: null, available: true };
  const cli = spec.cli ? await deps.detect.which(spec.cli) : null;
  const onMac = (deps.platform ?? process.platform) === 'darwin';
  const app = onMac && (await macAppPath(spec, deps.appDirs)) ? spec.macApp ?? null : null;
  return { spec, cli, app, available: cli !== null || app !== null };
}

/** The label shown: 'system' is named for what it is on this OS. */
export function editorLabel(spec: EditorSpec, platform: NodeJS.Platform = process.platform): string {
  if (spec.id !== 'system') return spec.label;
  if (platform === 'darwin') return 'Finder';
  if (platform === 'linux') return 'File manager';
  return spec.label;
}

export async function listEditors(deps: EditorDetectDeps): Promise<EditorStatus[]> {
  const found = await Promise.all(EDITORS.map((spec) => findEditor(spec, deps)));
  return found.map(({ spec, cli, available }) => ({
    id: spec.id,
    label: editorLabel(spec, deps.platform),
    available,
    lines: cli !== null && spec.goto !== 'none',
  }));
}
