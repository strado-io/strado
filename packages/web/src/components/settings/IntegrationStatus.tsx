import { useState } from 'react';

/** Shown only while connected, so its result goes away with the connection. */
export function TestConnection({ name, test, onError }: { name: string; test: () => Promise<unknown>; onError: (message: string | null) => void }) {
  const [state, setState] = useState<'idle' | 'testing' | 'worked'>('idle');
  const run = async () => {
    setState('testing');
    onError(null);
    try {
      await test();
      setState('worked');
    } catch (err) {
      setState('idle');
      onError(err instanceof Error ? err.message : `${name} connection failed`);
    }
  };
  return (
    <div className="mt-3 space-y-3">
      {state === 'worked' && <p className="text-xs text-emerald-400">Connection is working.</p>}
      <button type="button" disabled={state === 'testing'} onClick={() => void run()}
        className="ml-auto block rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100 disabled:opacity-40">
        {state === 'testing' ? 'Testing…' : 'Test connection'}
      </button>
    </div>
  );
}

export function ConnectionStatus({
  connected,
  loading = false,
}: {
  connected: boolean;
  loading?: boolean;
}) {
  const label = loading ? 'Checking…' : connected ? 'Connected' : 'Not connected';
  const tone = loading
    ? 'bg-zinc-800 text-zinc-500'
    : connected
      ? 'bg-emerald-500/10 text-emerald-400 ring-1 ring-inset ring-emerald-500/20'
      : 'bg-zinc-800 text-zinc-400';

  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${tone}`}>{label}</span>
  );
}
