// What the sidebar's Usage button shows on hover: every agent's limits as what
// is LEFT (the Usage page shows what is used), with when each one refreshes.
import type { UsageAccount, UsageQuotaWindow } from '../../types';
import { AGENT_DOT, AGENT_NAME } from './AccountCard';
import { AGENT_FILL } from './QuotaBar';
import { measurementAge, untilReset } from './format';

function LeftRow({ window: w, fill, now }: { window: UsageQuotaWindow; fill: string; now: number }) {
  const left = Math.round(100 - Math.max(0, Math.min(100, w.usedPercent)));
  const reset = untilReset(w.resetsAt, now);
  return (
    <div data-quota-row className="flex items-center gap-2 py-[3px] text-[11px]">
      <span className="w-[132px] shrink-0 truncate text-zinc-400">{w.label}</span>
      <div role="meter" aria-label={`${w.label} left`} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100}
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-zinc-800">
        {/* A sliver even at 0% left, so the bar reads as a limit, not a gap. */}
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${Math.max(left, 2)}%` }} />
      </div>
      <span className={`w-[58px] shrink-0 text-right tabular-nums ${left <= 10 ? 'text-red-400' : left <= 30 ? 'text-amber-400' : 'text-zinc-200'}`}>
        {left}% left
      </span>
      <span className="w-[44px] shrink-0 text-right tabular-nums text-zinc-500">
        {reset && <span data-reset title="Refreshes in">{reset}</span>}
      </span>
    </div>
  );
}

export function UsagePopoverBody({ accounts, now = Date.now() }: { accounts: UsageAccount[]; now?: number }) {
  if (!accounts.length) return <div className="px-2 py-1.5 text-[11px] text-zinc-500">No agent limits to show</div>;
  return (
    <div className="flex flex-col gap-2">
      {accounts.map((a) => {
        const age = a.agent === 'codex' ? measurementAge(a.measuredAt, now) : null;
        return (
          <section key={`${a.agent}:${a.accountLabel}`} className="px-1">
            <div className="mb-0.5 flex items-center gap-1.5">
              <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${AGENT_DOT[a.agent]}`} />
              <span data-testid="usage-agent" className="text-[11px] font-medium text-zinc-200">
                {AGENT_NAME[a.agent]}{a.plan ? ` · ${a.plan}` : ''}
              </span>
              {age && <span className="text-[10px] text-zinc-500">as of {age}</span>}
            </div>
            {a.quotaStatus === 'official' && a.windows.length
              ? a.windows.map((w) => <LeftRow key={w.label} window={w} fill={AGENT_FILL[a.agent]} now={now} />)
              : <div className="py-[3px] text-[11px] text-zinc-500">No limits reported</div>}
          </section>
        );
      })}
    </div>
  );
}
