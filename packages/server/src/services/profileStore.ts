import fsp from 'node:fs/promises';
import { z } from 'zod';
import { stateFile, writePrivateFile } from './stateFiles.js';

// Device-global user profile — name + how agents should address you, plus the
// telemetry opt-out. Plain JSON under ~/.strado (the renderer can't write
// files), mirroring jira.ts / license.ts. Honors STRADO_HOME so throwaway
// instances stay isolated.
const ProfileSchema = z.object({
  fullName: z.string().max(120).default(''),
  callMe: z.string().max(120).default(''),
  telemetryOptOut: z.boolean().default(false),
  // Jarvis: never send command-box text to a model (enforced by /jarvis/plan).
  jarvisLocalOnly: z.boolean().default(false),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function profilePath(): string {
  return stateFile('profile.json');
}

export async function readProfile(): Promise<Profile> {
  try {
    const raw = await fsp.readFile(profilePath(), 'utf8');
    return ProfileSchema.parse(JSON.parse(raw));
  } catch {
    return ProfileSchema.parse({});
  }
}

export async function writeProfile(patch: Partial<Profile>): Promise<Profile> {
  const current = await readProfile();
  const merged = ProfileSchema.parse({ ...current, ...patch });
  await writePrivateFile(profilePath(), JSON.stringify(merged, null, 2));
  return merged;
}
