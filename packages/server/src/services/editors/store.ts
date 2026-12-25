// The person's choice of editor (Settings › Files › Open files in).
import fs from 'node:fs/promises';
import { EDITORS, type EditorId } from './types.js';
import { stateFile, writeFileAtomic } from '../stateFiles.js';

export type EditorStore = {
  get(): Promise<EditorId | null>;
  set(id: EditorId | null): Promise<void>;
};

export function editorStorePath(): string {
  return stateFile('editors.json');
}

const isEditorId = (v: unknown): v is EditorId => EDITORS.some((e) => e.id === v);

export function createEditorStore(file: () => string = editorStorePath): EditorStore {
  return {
    async get() {
      try {
        const raw = JSON.parse(await fs.readFile(file(), 'utf8')) as { preferred?: unknown };
        return isEditorId(raw.preferred) ? raw.preferred : null;
      } catch {
        return null;
      }
    },
    async set(id) {
      await writeFileAtomic(file(), JSON.stringify({ preferred: id }, null, 2));
    },
  };
}
