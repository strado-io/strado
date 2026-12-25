import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exec } from '../shell.js';
import { defaultShell } from './platform.js';
import { claudeConfigDir, encodeProjectDir, isRecord, jsonlFiles } from './usage/claudeLogs.js';
import type { AgentSessionReference } from './agentSessionRegistry.js';
import type { AgentMode } from './handoffStore.js';

type JsonRecord = Record<string, unknown>;

/** One text-bearing message. `meta` marks entries the transcript itself flags
 * as not part of the visible conversation (Claude: isMeta, isSidechain, tool
 * results); the turn diary drops them. */
export type ConversationMessage = {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number | null;
  meta: boolean;
};

export type AgentConversationOptions = {
  homeDir?: string;
  runOpenCode?: (args: string[], cwd: string) => Promise<string>;
};

function textContent(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value
    .filter(isRecord)
    .filter((part) => ['text', 'input_text', 'output_text'].includes(String(part.type ?? '')))
    .map((part) => typeof part.text === 'string' ? part.text.trim() : '')
    .filter(Boolean)
    .join('\n');
}

function isInjectedUserContext(content: string): boolean {
  return content.startsWith('<environment_context>') && content.endsWith('</environment_context>');
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

function parseJsonLines(raw: string): JsonRecord[] {
  return raw.split('\n').flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const parsed = JSON.parse(line);
      return isRecord(parsed) ? [parsed] : [];
    } catch {
      return [];
    }
  });
}

export function parseClaudeMessages(raw: string): ConversationMessage[] {
  return parseJsonLines(raw).flatMap((entry): ConversationMessage[] => {
    if (entry.type !== 'user' && entry.type !== 'assistant') return [];
    const message = isRecord(entry.message) ? entry.message : null;
    if (!message) return [];
    const role = message.role;
    if (role !== 'user' && role !== 'assistant') return [];
    const content = textContent(message.content);
    if (role === 'user' && isInjectedUserContext(content)) return [];
    if (!content) return [];
    const meta = entry.isMeta === true || entry.isSidechain === true || 'toolUseResult' in entry;
    return [{ role, content, timestamp: parseTimestamp(entry.timestamp), meta }];
  });
}

export function parseCodexMessages(raw: string): ConversationMessage[] {
  return parseJsonLines(raw).flatMap((entry): ConversationMessage[] => {
    if (entry.type !== 'response_item' || !isRecord(entry.payload) || entry.payload.type !== 'message') return [];
    const role = entry.payload.role;
    if (role !== 'user' && role !== 'assistant') return [];
    const content = textContent(entry.payload.content);
    if (role === 'user' && isInjectedUserContext(content)) return [];
    return content ? [{ role, content, timestamp: parseTimestamp(entry.timestamp), meta: false }] : [];
  });
}

export function parseOpenCodeMessages(raw: string): ConversationMessage[] {
  let exported: unknown;
  try {
    exported = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(exported) || !Array.isArray(exported.messages)) return [];
  return exported.messages.flatMap((entry): ConversationMessage[] => {
    if (!isRecord(entry)) return [];
    const info = isRecord(entry.info) ? entry.info : entry;
    const role = info.role;
    if (role !== 'user' && role !== 'assistant') return [];
    const content = textContent(entry.parts);
    if (role === 'user' && isInjectedUserContext(content)) return [];
    const timestamp = parseTimestamp(isRecord(info.time) ? info.time.created : undefined);
    return content ? [{ role, content, timestamp, meta: false }] : [];
  });
}

export function parsePiMessages(raw: string): ConversationMessage[] {
  return parseJsonLines(raw).flatMap((entry): ConversationMessage[] => {
    if (entry.type !== 'message' || !isRecord(entry.message)) return [];
    const role = entry.message.role;
    // Pi writes tool results as their own `toolResult` role, so dropping
    // everything but user/assistant leaves the semantic conversation.
    if (role !== 'user' && role !== 'assistant') return [];
    const content = textContent(entry.message.content);
    if (role === 'user' && isInjectedUserContext(content)) return [];
    return content ? [{ role, content, timestamp: parseTimestamp(entry.timestamp), meta: false }] : [];
  });
}

async function safeRead(filePath: string, root: string): Promise<string | null> {
  const resolved = path.resolve(filePath);
  const relative = path.relative(path.resolve(root), resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  try {
    return await fsp.readFile(resolved, 'utf8');
  } catch {
    return null;
  }
}

// When the session's own file is not on disk (Claude writes it at the first
// message), the answer is null, never the folder's newest file: that is another
// tab's conversation, and the diary would file it under this tab.
async function loadClaudeTranscript(cwd: string, reference: AgentSessionReference, homeDir: string): Promise<string | null> {
  const root = path.join(claudeConfigDir(homeDir), 'projects');
  const byPath = reference.transcriptPath ? await safeRead(reference.transcriptPath, root) : null;
  return byPath || safeRead(path.join(root, encodeProjectDir(cwd), `${reference.providerSessionId}.jsonl`), root);
}

async function loadCodexTranscript(reference: AgentSessionReference, homeDir: string): Promise<string | null> {
  return readBySessionId(path.join(homeDir, '.codex', 'sessions'), reference);
}

/** Codex and Pi put the session id in the file name. */
async function readBySessionId(root: string, reference: AgentSessionReference): Promise<string | null> {
  const match = (await jsonlFiles(root)).find((file) => path.basename(file).includes(reference.providerSessionId));
  return match ? safeRead(match, root) : null;
}

async function loadOpenCodeTranscript(
  cwd: string,
  reference: AgentSessionReference,
  runOpenCode: (args: string[], cwd: string) => Promise<string>,
): Promise<string | null> {
  try {
    return await runOpenCode(['export', reference.providerSessionId], cwd);
  } catch {
    return null;
  }
}

async function loadPiTranscript(reference: AgentSessionReference, homeDir: string): Promise<string | null> {
  const root = path.join(homeDir, '.pi', 'agent', 'sessions');
  const byPath = reference.transcriptPath ? await safeRead(reference.transcriptPath, root) : null;
  return byPath || readBySessionId(root, reference);
}

const defaultRunOpenCode = (): NonNullable<AgentConversationOptions['runOpenCode']> => async (args, worktree) =>
  // Match terminal/tool detection behavior: GUI-launched desktop builds do
  // not necessarily inherit Homebrew/npm PATH, so resolve opencode through
  // the user's login shell. Arguments stay positional, never interpolated.
  (await exec(defaultShell(), ['-l', '-c', 'exec opencode "$@"', 'opencode', ...args], {
    cwd: worktree,
    timeoutMs: 5_000,
  })).stdout;

/** The raw transcript text for a tab, or null. Never throws. */
export async function loadTranscript(
  mode: AgentMode,
  cwd: string,
  reference: AgentSessionReference,
  options: AgentConversationOptions = {},
): Promise<string | null> {
  const homeDir = options.homeDir ?? os.homedir();
  if (mode === 'claude') return loadClaudeTranscript(cwd, reference, homeDir);
  if (mode === 'codex') return loadCodexTranscript(reference, homeDir);
  if (mode === 'pi') return loadPiTranscript(reference, homeDir);
  return loadOpenCodeTranscript(cwd, reference, options.runOpenCode ?? defaultRunOpenCode());
}
