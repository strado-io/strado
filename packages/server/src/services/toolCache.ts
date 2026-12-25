// Which CLIs this machine has, probed once for every page that asks: the probe
// starts a login shell per tool.
import type { EventBus } from '../events/bus.js';
import { checkTools, type ToolStatus } from './toolCheck.js';
import { INSTALL_CHANNEL, type InstallEvent } from './toolInstall.js';

export type ToolCache = (opts?: { fresh?: boolean }) => Promise<ToolStatus[]>;

export function createToolCache(bus: EventBus): ToolCache {
  let tools: Promise<ToolStatus[]> | null = null;
  const keep = (probe: Promise<ToolStatus[]>) => {
    tools = probe;
    probe.catch(() => { if (tools === probe) tools = null; }); // the next one asks again
    return probe;
  };
  // An install reports the freshly probed status of its own tool.
  bus.on(INSTALL_CHANNEL, (evt) => {
    const { type, data } = evt as InstallEvent;
    if (type !== 'done' || !data.tool || !tools) return;
    const installed = data.tool;
    keep(tools.then((all) => all.map((t) => (t.id === installed.id ? installed : t))));
  });
  return ({ fresh = false } = {}) => (tools && !fresh ? tools : keep(checkTools()));
}
