// One action from an agent (MCP app_action → server → this window), run the way
// the ⌘K box runs a model plan: the same registry, the same name resolution,
// the same ports (sidebar, pages, settings, tabs, shells, Focuses). Unlike the
// box there is no preview row, so a step the box would confirm first is refused
// until the agent repeats it with confirm:true (after asking the user).
import { describeRun, planFromModel } from './model';
import { runPlan, type JarvisPorts } from './execute';
import type { ParseContext, Plan } from './types';

export type AppActionArgs = { action: string; args: Record<string, unknown>; confirm: boolean };
export type AppActionResult = { ok: boolean; text: string };

export type AppActionDeps = {
  context: () => ParseContext;
  ports: () => JarvisPorts;
  /** Overridden in tests; the box's own model → plan step. */
  toPlan?: (calls: { action: string; args: unknown }[], ctx: ParseContext) => Plan;
};

export const APP_ACTION_FAILED = "The Strado window couldn't do that.";

export async function runAppAction({ action, args, confirm }: AppActionArgs, deps: AppActionDeps): Promise<AppActionResult> {
  try {
    const ctx = deps.context();
    const plan = (deps.toPlan ?? planFromModel)([{ action, args }], ctx);
    if (plan.steps.length === 0) return { ok: false, text: plan.summary || `Couldn't do ${action} with those args` };
    if (!confirm && plan.steps.some((s) => s.needsConfirm)) {
      return { ok: false, text: `Needs the user's OK first: ${plan.summary}. Ask them, then repeat with confirm:true.` };
    }
    const run = await runPlan({ steps: plan.steps.map((s) => ({ ...s, needsConfirm: false })) }, deps.ports());
    const line = describeRun(plan, run, deps.context()).replace(/^Ran: /, '');
    const text = [line.charAt(0).toUpperCase() + line.slice(1), run.recap ?? ''].filter(Boolean).join('\n\n');
    return { ok: run.ok, text: text || (run.ok ? 'Done' : run.failed?.reason ?? APP_ACTION_FAILED) };
  } catch {
    return { ok: false, text: APP_ACTION_FAILED };
  }
}
