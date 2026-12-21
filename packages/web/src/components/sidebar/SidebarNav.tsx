// The sidebar's page switcher: one row of icons at the bottom (Code reviews,
// Usage, then what is running, Settings at the end), so the rail above is the Focus. No counts:
// the row is for going somewhere, not for reading numbers. Account things —
// profile, organization, feedback, sign out — live in Settings.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SidebarView } from '../Sidebar';
import { refreshQuotaAccounts, useQuotaAccountsState } from '../../hooks/usage';
import { useRendererOverlay } from '../../contexts/RendererOverlay';
import { UsagePopoverBody } from '../usage/UsagePopover';
import { ringTone } from '../usage/QuotaCircle';
import type { UsageAccount } from '../../types';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const reviewsIcon = (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden fill="currentColor">
    <path d="M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354Z" />
  </svg>
);
// A gauge: the quota dial the Usage page is mostly about.
const usageIcon = (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden {...stroke}>
    <path d="M2.2 11.5a6.5 6.5 0 1 1 11.6 0" />
    <path d="M8 8.5 11 5.8" />
  </svg>
);
// Lucide "settings".
const settingsIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

function NavButton({ label, icon, active = false, onClick, round = false }: {
  label: string; icon: React.ReactNode; active?: boolean; onClick: () => void; round?: boolean;
}) {
  return (
    <button type="button" aria-label={label} title={label} aria-current={active ? 'page' : undefined} onClick={onClick}
      // Quiet 36px buttons (a size up so the usage ring reads); the current page is a tab pill.
      className={`flex h-9 w-9 items-center justify-center ${round ? 'rounded-full' : 'rounded-md'} border transition-colors ${
        active ? 'tab-pill text-zinc-100' : 'border-transparent text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'}`}>
      {icon}
    </button>
  );
}

/** The most-used window of a kind across every agent: 5-hour or weekly. */
function closest(accounts: UsageAccount[], kind: '5h' | 'weekly'): number | null {
  let used: number | null = null;
  for (const a of accounts) {
    if (a.quotaStatus !== 'official') continue;
    for (const w of a.windows) {
      const is5h = /\b5h\b|Session/.test(w.label);
      const isWeekly = /Weekly/.test(w.label);
      if (kind === '5h' ? !is5h : !isWeekly) continue;
      const u = Math.max(0, Math.min(100, w.usedPercent));
      if (used === null || u > used) used = u;
    }
  }
  return used;
}

// Two arcs on one circle, both filling from the left: a short one over the top
// (116°) for the 5-hour limit, a long one under the bottom (180°) for the
// weekly limit — the longer window gets the longer arc — with a clear gap
// between them on each side. pathLength 100 each.
const ARC_PATH = { '5h': 'M3.94 6.97A9.5 9.5 0 0 1 20.06 6.97', weekly: 'M2.50 12.00A9.5 9.5 0 1 0 21.50 12.00' } as const;

function RingHalf({ kind, used }: { kind: '5h' | 'weekly'; used: number | null }) {
  const left = used === null ? null : Math.round(100 - used);
  return (
    <g data-ring-half={kind} data-left={left ?? undefined} className={used === null ? 'text-zinc-600' : ringTone(used)}>
      <path d={ARC_PATH[kind]} pathLength={100} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" strokeLinecap="round" />
      {left !== null && left > 0 && (
        <path d={ARC_PATH[kind]} pathLength={100} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeDasharray={`${left} 100`} />
      )}
    </g>
  );
}

/**
 * The Usage icon as ChatGPT draws it: a ring in two arcs, the short top one for
 * the closest 5-hour limit and the long bottom one for the closest weekly (any agent),
 * each emptying as it is used; amber, then red. The plain gauge until numbers arrive.
 */
function UsageRing({ accounts }: { accounts: UsageAccount[] }) {
  const five = closest(accounts, '5h');
  const week = closest(accounts, 'weekly');
  if (five === null && week === null) return usageIcon;
  return (
    <svg data-usage-ring width="28" height="28" viewBox="0 0 24 24" aria-hidden>
      <RingHalf kind="5h" used={five} />
      <RingHalf kind="weekly" used={week} />
      <rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1" fill="currentColor" className="text-zinc-500" transform="rotate(45 12 12)" />
    </svg>
  );
}

const OPEN_DELAY_MS = 300;
const CLOSE_GRACE_MS = 150;

/**
 * The Usage button with every agent's limits on hover (or focus): a pause before
 * it opens so a pass over the bar doesn't flash it, and a grace on leaving so
 * the pointer can cross into the popover. A click still opens the Usage page.
 */
function UsageButton({ wsId, active, onOpen }: { wsId: string; active: boolean; onOpen: () => void }) {
  const { accounts, loaded } = useQuotaAccountsState(wsId);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    refreshQuotaAccounts(wsId).catch(() => { /* keeps the last numbers */ }).finally(() => setRefreshing(false));
  };
  const [anchor, setAnchor] = useState<{ left: number; bottom: number; mid: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const refreshBtn = useRef<HTMLButtonElement>(null);
  // Focus moving between the button and the popover is not leaving.
  const inside = (el: EventTarget | null) => el instanceof Node
    && (btn.current?.contains(el) || panel.current?.contains(el) || false);
  const onBlurOut = (e: React.FocusEvent) => { if (!inside(e.relatedTarget)) closeSoon(); };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A Browser tab's native view paints over the DOM: it steps aside while this shows.
  useRendererOverlay(open);

  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const openNow = () => {
    clear();
    const r = btn.current?.getBoundingClientRect();
      // Above the sidebar's bottom bar, from its left edge (the bar is the button's positioned parent).
      const bar = btn.current?.closest('nav')?.getBoundingClientRect();
      if (r) setAnchor({ left: bar?.left ?? r.left, bottom: window.innerHeight - (bar?.top ?? r.top) + 8, mid: r.left - (bar?.left ?? r.left) + r.width / 2 });
    setOpen(true);
  };
  const openSoon = () => {
    clear();
    if (open) return;
    timer.current = setTimeout(openNow, OPEN_DELAY_MS);
  };
  const closeSoon = () => { clear(); timer.current = setTimeout(() => setOpen(false), CLOSE_GRACE_MS); };
  const closeNow = () => { clear(); setOpen(false); };

  useEffect(() => () => clear(), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeNow(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button ref={btn} type="button" aria-label="Usage" title={open ? undefined : 'Usage'} aria-current={active ? 'page' : undefined}
        aria-haspopup="dialog" aria-expanded={open}
        onMouseEnter={openSoon} onMouseLeave={closeSoon} onFocus={openSoon} onBlur={onBlurOut}
        // The popover sits at the end of <body>: Tab steps into it instead of past it.
        onKeyDown={(e) => { if (open && e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); clear(); refreshBtn.current?.focus(); } }}
        // The icon only shows the popover; "Open usage details" inside it opens the page.
        onClick={openNow}
        className={`flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
          active ? 'tab-pill text-zinc-100' : 'border-transparent text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'}`}>
        <UsageRing accounts={accounts} />
      </button>
      {open && createPortal(
        // Opaque (menu-solid) and portalled: inside the bar's own glass it would sit under the panes.
        <div ref={panel} role="dialog" aria-label="Agent usage" onMouseEnter={clear} onMouseLeave={closeSoon}
          onFocus={clear} onBlur={onBlurOut}
          style={anchor ? { left: anchor.left, bottom: anchor.bottom } : undefined}
          className="menu-solid fixed z-[91] w-[300px] rounded-xl p-1.5 shadow-[0_12px_32px_-8px_rgb(0_0_0/0.6)]">
          <div className="flex items-center justify-between px-2 pb-0.5 pt-0.5">
            <span className="text-[11px] text-zinc-500">Usage limits</span>
            <button ref={refreshBtn} type="button" aria-label="Refresh limits" title="Refresh limits" onClick={refresh} disabled={refreshing}
              className="flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 disabled:opacity-60">
              <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden {...stroke} className={refreshing ? 'animate-spin' : undefined}>
                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                <path d="M13.5 2.5v3h-3" />
              </svg>
            </button>
          </div>
          {loaded
            ? <UsagePopoverBody accounts={accounts} />
            : <div className="px-2 py-1.5 text-[12px] text-zinc-500">Loading limits…</div>}
          <div className="my-1 border-t border-white/[0.08] [:root[data-theme=light]_&]:border-black/[0.1]" />
          <button type="button" onClick={() => { closeNow(); onOpen(); }}
            className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100">
            Open usage details
          </button>
          <span aria-hidden style={{ left: (anchor?.mid ?? 14) - 5 }}
            className="absolute -bottom-[5px] h-2.5 w-2.5 rotate-45 border-b border-r border-white/[0.09] bg-[rgb(20_21_25)] [:root[data-theme=light]_&]:border-black/[0.12] [:root[data-theme=light]_&]:bg-white" />
        </div>,
        document.body,
      )}
    </>
  );
}

export function SidebarNav({ selected, onSelect, onOpenSettings, running, wsId }: {
  /** The page shown; null on home (no page is current there). */
  selected: SidebarView | null;
  onSelect: (view: SidebarView) => void;
  onOpenSettings: () => void;
  /** The running-dev-servers chip, after Usage; it renders nothing at zero. */
  running?: React.ReactNode;
  /** The workspace whose agent limits the Usage button shows on hover; none, no popover. */
  wsId?: string;
}) {
  return (
    // A glass bar like a pane card: 40px, the 28px buttons inside, settings at the right.
    <nav aria-label="Pages" data-testid="sidebar-nav" className="glass pane-card relative flex h-12 items-center gap-1 px-1.5">
      <NavButton label="Code reviews" icon={reviewsIcon} active={selected?.kind === 'reviews'}
        onClick={() => onSelect({ kind: 'reviews' })} />
      {wsId
        ? <UsageButton wsId={wsId} active={selected?.kind === 'usage'} onOpen={() => onSelect({ kind: 'usage' })} />
        : <NavButton label="Usage" icon={usageIcon} round active={selected?.kind === 'usage'}
            onClick={() => onSelect({ kind: 'usage' })} />}
      {running}
      <span className="flex-1" />
      <NavButton label="Open settings" icon={settingsIcon} onClick={onOpenSettings} />
    </nav>
  );
}
