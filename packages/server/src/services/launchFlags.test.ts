import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { agentLaunchCommand, agentSpawnSpec } from './agentSpawn.js';
import { checkFlags, launchFlagsFor, readLaunchFlags, saveLaunchFlags, splitFlags } from './launchFlags.js';

let home: string;
beforeEach(async () => { home = await mkdtemp(path.join(tmpdir(), 'flags-')); });

describe('launch flags', () => {
  it('splits words as a shell does', () => {
    expect(splitFlags(`--model  opus --x "a b" 'c d' e\\ f --y="q \\" r" ''`)).toEqual(['--model', 'opus', '--x', 'a b', 'c d', 'e f', '--y=q " r', '']);
    expect(() => splitFlags('--x "a')).toThrow('A quote is not closed.');
    expect(() => splitFlags('--x\n--y')).toThrow('one line');
    expect(() => splitFlags('--x \\')).toThrow('backslash');
  });

  it('nothing in them is run or expanded by the shell: each word arrives as typed', async () => {
    const nasty = `--a $(touch pwned) ; touch pwned \`id\` "$HOME" && x | y > z * ~ it\\'s`;
    await saveLaunchFlags(home, 'claude', nasty);
    const flags = await launchFlagsFor(home, 'claude');
    const out = execFileSync('/bin/sh', ['-c', `printf '%s\\n'${flags}`], { cwd: home, encoding: 'utf8' });
    expect(out.trimEnd().split('\n')).toEqual(splitFlags(nasty));
    await expect(stat(path.join(home, 'pwned'))).rejects.toThrow();
  });

  it('refuses what a tab cannot start with, and says why', () => {
    expect(() => checkFlags('claude', 'opus')).toThrow('Flags start with a dash');
    expect(() => checkFlags('claude', '--resume abc')).toThrow('Strado chooses which conversation');
    expect(() => checkFlags('claude', '--print')).toThrow('close at once');
    expect(() => checkFlags('opencode', '--server=http://x')).toThrow("--server can't be used here");
    expect(() => checkFlags('codex', '--search -- hello')).toThrow('lone "--"');
    expect(checkFlags('codex', '-c model="x" --dangerously-bypass-approvals-and-sandbox')).toHaveLength(3);
  });

  it('Antigravity: its own list, and one dash is the same as two', () => {
    expect(checkFlags('antigravity', '--dangerously-skip-permissions --model "Gemini 4 Neon" --add-dir /x')).toHaveLength(5);
    for (const f of ['--print', '-print', '-p', '--prompt=hi']) expect(() => checkFlags('antigravity', f)).toThrow('close at once');
    for (const f of ['-c', '-continue', '--conversation=x', '-r x', '--resume x']) expect(() => checkFlags('antigravity', f)).toThrow('Strado chooses which conversation');
    expect(() => checkFlags('antigravity', '-i hello')).toThrow('every new tab would send that message');
    for (const f of ['--hub', '--hub-port 1', '--server', '--no-server', '--output-format json', '--remote-agent']) expect(() => checkFlags('antigravity', f)).toThrow("can't be used here");
  });

  it('keeps each agent’s own, privately, and saves at once do not lose one another', async () => {
    await Promise.all([saveLaunchFlags(home, 'claude', ' --model opus '), saveLaunchFlags(home, 'codex', '--search'), saveLaunchFlags(home, 'pi', '--thinking high')]);
    expect(await readLaunchFlags(home)).toEqual({ claude: '--model opus', codex: '--search', opencode: '', pi: '--thinking high', antigravity: '' });
    expect((await stat(path.join(home, 'launch-flags.json'))).mode & 0o777).toBe(0o600);
    await expect(saveLaunchFlags(home, 'claude', '--print')).rejects.toThrow();
    expect(JSON.parse(await readFile(path.join(home, 'launch-flags.json'), 'utf8')).claude).toBe('--model opus');
  });

  it('a damaged file or flags edited into nonsense never stop a tab', async () => {
    await writeFile(path.join(home, 'launch-flags.json'), 'nope');
    expect(await launchFlagsFor(home, 'claude')).toBe('');
    await writeFile(path.join(home, 'launch-flags.json'), '{"claude":"--resume x","codex":5}');
    expect(await launchFlagsFor(home, 'claude')).toBe('');
    expect(await launchFlagsFor(home, 'codex')).toBe('');
    expect(await launchFlagsFor(home, 'shell')).toBe('');
  });

  it('go on every form of the launch command; without any, the commands are as before', () => {
    const f = " '--x'";
    expect(agentLaunchCommand('claude', '1', '', f)).toBe("claude '--x'");
    expect(agentLaunchCommand('codex', '1', '-c k', f)).toBe("codex -c k '--x' resume --last || codex -c k '--x'");
    expect(agentLaunchCommand('opencode', '1', '', f)).toBe("opencode '--x' --continue || opencode '--x'");
    expect(agentLaunchCommand('pi', '2', '', f)).toMatch(/^pi -e ".+" '--x'$/);
    expect(agentLaunchCommand('antigravity', '1', '', f, { conversation: 'c' })).toMatch(/ agy --conversation=c '--x'$/);
    expect(agentSpawnSpec('claude', '1', '/w', f)!.args).toEqual(['-l', '-c', "claude '--x'"]);
    expect(agentSpawnSpec('claude', '1', '/w')).toBeUndefined();
  });
});
