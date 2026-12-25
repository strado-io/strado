// What the sidebar's Usage button shows on hover: every agent's limits as what
// is LEFT (the Usage page shows what is used), in plain rows like ChatGPT's own
// usage menu — "5-hour limit … 88% left" — with when each one refreshes.
import type { UsageAccount, UsageQuotaWindow } from '../../types';
import { AGENT_NAME } from './AccountCard';
import { AGENT_DOT } from './QuotaBar';
import { measurementAge, untilReset } from './format';

/** `Session (5h)` / `Gemini · 5h` / `Weekly · Fable` → `5-hour limit` / `Gemini · 5-hour limit` / `Weekly limit · Fable`. */
export function limitName(label: string): string {
  return label
    .split(' · ')
    .map((part) => {
      if (part === 'Session (5h)' || part === '5h') return '5-hour limit';
      if (part === 'Weekly') return 'Weekly limit';
      return part;
    })
    .join(' · ');
}

function LeftRow({ window: w, now }: { window: UsageQuotaWindow; now: number }) {
  const left = Math.round(100 - Math.max(0, Math.min(100, w.usedPercent)));
  const reset = untilReset(w.resetsAt, now);
  return (
    <div data-quota-row className="flex items-baseline gap-3 py-[5px] text-[12px]">
      <span className="min-w-0 flex-1 truncate text-zinc-300">{limitName(w.label)}</span>
      {reset && <span data-reset title="Refreshes in" className="shrink-0 text-[11px] tabular-nums text-zinc-600">{reset}</span>}
      <span className={`w-[62px] shrink-0 text-right tabular-nums ${left <= 10 ? 'text-red-400' : left <= 30 ? 'text-amber-400' : 'text-zinc-200'}`}>
        {left}% left
      </span>
    </div>
  );
}

export function UsagePopoverBody({ accounts, now = Date.now() }: { accounts: UsageAccount[]; now?: number }) {
  if (!accounts.length) return <div className="px-2 py-1.5 text-[12px] text-zinc-500">No agent limits to show</div>;
  return (
    <div className="flex flex-col">
      {accounts.map((a, i) => {
        const age = a.agent === 'codex' ? measurementAge(a.measuredAt, now) : null;
        return (
          <section key={`${a.agent}:${a.accountLabel}`}
            className={`px-2 py-1.5 ${i > 0 ? 'border-t border-white/[0.06] [:root[data-theme=light]_&]:border-black/[0.08]' : ''}`}>
            <div className="mb-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
              <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${AGENT_DOT[a.agent]}`} />
              <span data-testid="usage-agent">{AGENT_NAME[a.agent]}{a.plan ? ` · ${a.plan}` : ''}</span>
              {age && <span className="text-zinc-600">as of {age}</span>}
            </div>
            {a.quotaStatus === 'official' && a.windows.length
              ? a.windows.map((w) => <LeftRow key={w.label} window={w} now={now} />)
              : <div className="py-[5px] text-[12px] text-zinc-500">No limits reported</div>}
          </section>
        );
      })}
    </div>
  );
}
