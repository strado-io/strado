// Which editors are on this machine: a CLI found the way language servers are
// (PATH, the common bin dirs, node version managers), or on macOS an app
// bundle in /Applications or ~/Applications (opened with `open -a`).
import { execFile } from 'node:child_process';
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
  /** `xcode-select -p`: the developer folder in use, or null. */
  developerDir?: () => Promise<string | null>;
};

export type FoundEditor = {
  spec: EditorSpec;
  /** The CLI's resolved path, or null. */
  cli: string | null;
  /** The macOS app name to `open -a`, or null. */
  app: string | null;
  available: boolean;
};

const defaultAppDirs = () => ['/Applications', path.join(os.homedir(), 'Applications')];

const selectedDeveloperDir = () => new Promise<string | null>((resolve) => {
  execFile('xcode-select', ['-p'], { timeout: 3_000 }, (err, stdout) => resolve(err ? null : stdout.trim()));
});

const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);

export async function findEditor(spec: EditorSpec, deps: EditorDetectDeps): Promise<FoundEditor> {
  if (spec.id === 'system') return { spec, cli: null, app: null, available: true };
  let cli = spec.cli ? await deps.detect.which(spec.cli) : null;
  // macOS ships /usr/bin/xed with or without Xcode; alone it only prints an error.
  if (cli === '/usr/bin/xed' && !(await (deps.developerDir ?? selectedDeveloperDir)())?.includes('.app/')) cli = null;
  let app: string | null = null;
  if (spec.macApp && (deps.platform ?? process.platform) === 'darwin') {
    if (await macAppPath(spec, deps.appDirs)) app = spec.macApp;
  }
  return { spec, cli, app, available: cli !== null || app !== null };
}

/** The editor's app bundle, where macOS keeps them, or null. */
export async function macAppPath(spec: EditorSpec, dirs = defaultAppDirs()): Promise<string | null> {
  if (!spec.macApp) return null;
  for (const dir of dirs) {
    const app = path.join(dir, `${spec.macApp}.app`);
    if (await isDir(app)) return app;
  }
  return null;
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
