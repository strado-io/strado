import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors.js';
import { compareLockfiles } from '../lockfile.js';

export type LinkOptions = {
  sourceProjectDir: string;
  targetProjectDir: string;
  replace: boolean;
};

export type LinkResult = {
  symlink: string;
  source: string;
  warnings: string[];
};

async function sourceNodeModules(sourceProjectDir: string): Promise<string> {
  const sourceNm = path.join(sourceProjectDir, 'node_modules');
  const stat = await fsp.stat(sourceNm).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new AppError('SOURCE_MISSING', `source node_modules not found: ${sourceNm}`);
  }
  return sourceNm;
}

export async function linkNodeModules({ sourceProjectDir, targetProjectDir, replace }: LinkOptions): Promise<LinkResult> {
  const sourceNm = await sourceNodeModules(sourceProjectDir);
  const targetNm = path.join(targetProjectDir, 'node_modules');

  if (await fsp.lstat(targetNm).catch(() => null)) {
    if (!replace) {
      throw new AppError('VALIDATION', `target already has node_modules: ${targetNm}`);
    }
    const backup = `${targetNm}.bak.${Date.now()}`;
    await fsp.rename(targetNm, backup);
  }

  await fsp.symlink(sourceNm, targetNm, 'dir');

  const cmp = await compareLockfiles(
    path.join(sourceProjectDir, 'package-lock.json'),
    path.join(targetProjectDir, 'package-lock.json'),
  );
  const warnings = cmp.equal ? [] : ['LOCKFILE_MISMATCH'];
  return { symlink: targetNm, source: sourceNm, warnings };
}

export async function unlinkNodeModules(targetProjectDir: string): Promise<void> {
  const targetNm = path.join(targetProjectDir, 'node_modules');
  const lst = await fsp.lstat(targetNm).catch(() => null);
  if (!lst) return;
  if (!lst.isSymbolicLink()) {
    throw new AppError('NOT_SYMLINK', `node_modules is a real directory, refusing to remove: ${targetNm}`);
  }
  await fsp.unlink(targetNm);
}

export async function relinkNodeModules(opts: Omit<LinkOptions, 'replace'>): Promise<LinkResult> {
  await sourceNodeModules(opts.sourceProjectDir); // before the working link goes
  await unlinkNodeModules(opts.targetProjectDir);
  return linkNodeModules({ ...opts, replace: false });
}
