import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as jsoncParse } from 'jsonc-parser';
import { jsonDriver } from './json.js';

const FIXTURE = path.resolve(
  __dirname, '../../../../test/fixtures/agentConfig/claude-large.json',
);

function measureChangedRegion(before: string, after: string): number {
  let head = 0;
  while (head < before.length && before[head] === after[head]) head++;
  let tail = 0;
  const maxTail = Math.min(before.length - head, after.length - head);
  while (
    tail < maxTail &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) tail++;
  const regionSize = Math.max(
    after.length - head - tail,
    Math.abs(before.length - after.length),
  );
  return regionSize;
}

describe('surgical write safety', () => {
  it('adds an MCP server without touching any sibling byte', () => {
    const before = readFileSync(FIXTURE, 'utf8');
    const after = jsonDriver.set(before, ['mcpServers', 'strado-preview'], {
      command: 'node',
      args: ['/Applications/Strado.app/preview-mcp.cjs'],
    });

    // The new server landed.
    expect(jsonDriver.get(after, ['mcpServers', 'strado-preview', 'command'])).toBe('node');

    // Every telemetry key in every project entry is untouched.
    const beforeDoc = jsoncParse(before);
    const afterDoc = jsoncParse(after);
    expect(afterDoc.projects).toEqual(beforeDoc.projects);
    expect(afterDoc.numStartups).toBe(beforeDoc.numStartups);
    expect(afterDoc.userID).toBe(beforeDoc.userID);
    expect(afterDoc.mcpServers.figma).toEqual(beforeDoc.mcpServers.figma);
  });

  it('changes only a bounded region of the file text', () => {
    const before = readFileSync(FIXTURE, 'utf8');
    const after = jsonDriver.set(before, ['mcpServers', 'strado-preview'], { command: 'node' });

    // Find the first and last differing character; the edit window must be
    // small relative to the file. A parse-and-reserialize rewrite would make
    // this span the whole document.
    const changed = measureChangedRegion(before, after);
    expect(changed).toBeLessThan(400);
    expect(before.length).toBeGreaterThan(10_000);
  });
});
