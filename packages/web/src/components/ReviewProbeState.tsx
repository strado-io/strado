import { PrStateIcon } from './sidebar/prVisuals';

/** What a review pane shows until its answer is in: loading, reconnect, or failed. */
export function ReviewProbeState({ kind, loading, reconnectTo, failed, providerName, onConnect }: {
  kind: 'loading' | 'needsAuth' | 'error';
  /** "Loading commits" */
  loading: string;
  /** "list these commits": what connecting the provider is for. */
  reconnectTo: string;
  failed: string;
  providerName: string;
  onConnect: () => void;
}) {
  if (kind === 'loading') {
    return (
      <div role="status" aria-label={loading} className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <span className="animate-pulse text-zinc-400" aria-hidden>
          <PrStateIcon state="open" className="h-9 w-9" />
        </span>
        <span className="text-sm text-zinc-500">{loading}…</span>
      </div>
    );
  }
  if (kind === 'error') return <div className="min-h-0 flex-1 overflow-auto p-4 text-xs text-red-300">{failed}</div>;
  return (
    <div className="min-h-0 flex-1 overflow-auto p-4 text-xs text-zinc-400">
      Reconnect {providerName} to {reconnectTo}.
      <button
        onClick={onConnect}
        className="ml-2 rounded bg-zinc-800 px-2 py-1 text-zinc-200 hover:bg-zinc-700"
      >Connect {providerName}</button>
    </div>
  );
}
