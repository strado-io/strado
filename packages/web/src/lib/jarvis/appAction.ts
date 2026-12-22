// One action from an agent (MCP app_action → server → this window), run the way
// the ⌘K box runs a model plan: the same registry, the same name resolution,
// the same ports (sidebar, pages, settings, tabs, shells, Focuses). Unlike the
// box there is no preview row, so a step the box would confirm first is refused
// until the agent repeats it with confirm:true (after asking the user).
import { describeRun, planFromModel } from './model';
import { runPlan, type JarvisPorts } from './execute';
import type { ParseContext, Plan, TabRef } from './types';
import { describeForm, openForm, runFormAction } from '../openForm';

export type AppActionArgs = { action: string; args: Record<string, unknown>; confirm: boolean };
/** `opened`: the tab a tab.open made, so the server can count it as the agent's own. */
export type AppActionResult = { ok: boolean; text: string; opened?: TabRef };

export type AppActionDeps = {
  context: () => ParseContext;
  ports: () => JarvisPorts;
  /** Is this shell running something? Not in the context (it takes a request). */
  isBusy?: (ref: TabRef) => Promise<boolean>;
  /** Overridden in tests; the box's own model → plan step. */
  toPlan?: (calls: { action: string; args: unknown }[], ctx: ParseContext) => Plan;
};

export const APP_ACTION_FAILED = "The Strado window couldn't do that.";

export async function runAppAction({ action, args, confirm }: AppActionArgs, deps: AppActionDeps): Promise<AppActionResult> {
  try {
    if (action.startsWith('form.')) return await runFormAction(action, args, confirm);
    const ctx = deps.context();
    // A new Focus is the person's to fill in: the window opens, nothing is made.
    const call = action === 'focus.edit' && args.op === 'create'
      ? { action: 'nav.newFocus', args: { name: args.name ?? null, worktrees: args.worktrees ?? null } } : { action, args };
    const plan = (deps.toPlan ?? planFromModel)([call], ctx);
    if (plan.steps.length === 0) return { ok: false, text: plan.summary || `Couldn't do ${action} with those args` };
    if (!confirm && plan.steps.some((s) => s.needsConfirm)) {
      return { ok: false, text: `Needs the user's OK first: ${plan.summary}. Ask them, then repeat with confirm:true.` };
    }
    if (!confirm && deps.isBusy) {
      for (const s of plan.steps) {
        if ((s.action !== 'tab.close' && s.action !== 'tab.interrupt') || s.target.kind !== 'tab' || s.target.ref.mode !== 'shell') continue;
        // Unknown counts as busy: closing it could kill the user's work.
        if (await deps.isBusy(s.target.ref).catch(() => true)) {
          return { ok: false, text: `Needs the user's OK first: ${plan.summary} (that shell is running something). Ask them, then repeat with confirm:true.` };
        }
      }
    }
    // A tab it opens starts without the person's launch flags ("skip all permissions").
    const ports = deps.ports();
    const server = { ...ports.server, spawn: (input: Parameters<typeof ports.server.spawn>[0]) => ports.server.spawn({ ...input, byAgent: true }) };
    const run = await runPlan({ steps: plan.steps.map((s) => ({ ...s, needsConfirm: false })) }, { ...ports, server });
    const line = describeRun(plan, run, deps.context()).replace(/^Ran: /, '');
    // A window it opened: say what is in it, so the agent can fill the rest.
    if (run.ok && (call.action === 'nav.newFocus' || call.action === 'nav.newWorktree')) {
      for (let i = 0; i < 20 && !openForm(); i++) await new Promise((r) => setTimeout(r, 25));
      const form = openForm();
      if (form) return { ok: true, text: `${line}\n${describeForm(form)}` };
    }
    const text = [line.charAt(0).toUpperCase() + line.slice(1), run.recap ?? ''].filter(Boolean).join('\n\n');
    const tab = action === 'tab.open' ? run.opened.find((t) => t != null) : undefined;
    return {
      ok: run.ok,
      text: text || (run.ok ? 'Done' : run.failed?.reason ?? APP_ACTION_FAILED),
      ...(tab ? { opened: { worktreePath: tab.worktreePath, mode: tab.mode, sessionId: tab.sessionId } } : {}),
    };
  } catch {
    return { ok: false, text: APP_ACTION_FAILED };
  }
}
