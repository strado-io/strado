// Settings → Coding agents → Setup: every agent on one line, and its settings
// once that line is opened. Per-surface editing lives in ./surfaces: this file
// only wires `onChange` (list surfaces, committed immediately) and `onStage`
// (scalar surfaces, batched behind each group's Save button) through to
// `api.agentConfig.patch`.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type AgentMode, type AgentScope, type AgentSummary, type LaunchFlags, type SurfaceValue } from '../../../api';
import { AgentIcon } from '../AgentIcon';
import { Chevron, LIST } from '../skills/AgentBits';
import { Note, PRIMARY, RING, SECONDARY } from '../skills/SkillBits';
import { asksText, LaunchOptions } from './LaunchOptions';
import { shortPath } from '../skills/skillUi';
import { widgetFor } from './surfaces';

const isMode = (id: string): id is AgentMode => ['claude', 'codex', 'opencode', 'pi', 'antigravity'].includes(id);

// Discriminated on `status` so a failed *load* (no text to save — nothing for
// Save to do) is a distinct, statically-checked case from a failed *save*
// (the user's edited text is still there and Save must be able to retry it).
// Collapsing these into one `error` status + optional fields is exactly what
// let Save silently no-op on a load failure before.
type RawEditorState =
  | { surfaceId: string; file: string; status: 'loading' }
  | { surfaceId: string; file: string; status: 'load-error'; error: string }
  | { surfaceId: string; file: string; status: 'ready'; text: string }
  | { surfaceId: string; file: string; status: 'saving'; text: string }
  | { surfaceId: string; file: string; status: 'save-error'; text: string; error: string };

type SurfacesState =
  | { status: 'loading' }
  | { status: 'error'; message: string; offline: boolean }
  | { status: 'ready'; surfaces: SurfaceValue[] };

const GROUP_HELP: Record<string, string> = {
  Permissions: 'What it may do without asking, and what it must never do.',
  Environment: 'Variables set in every session.',
  'Plugin sources': 'Extra places to get plugins from, as JSON.',
  Instructions: 'What it should always know and follow.',
};

// The other tabs have these, for every agent. Two things stay here: a
// project's own files, locked there because the whole project shares them,
// and a file that can't be read, which is repaired here.
const onOtherTabs = (s: SurfaceValue, scope: AgentScope) =>
  !s.error && (s.kind === 'skill-list' || (scope === 'global' && ['mcp-list', 'hook-list', 'plugin-list'].includes(s.kind)));

/** Values that didn't change keep their identity, so an unsaved edit on top of one stays on screen. */
const keepValues = (was: SurfacesState, now: SurfaceValue[]): SurfaceValue[] => {
  if (was.status !== 'ready') return now;
  const keep = (a: unknown, b: unknown) => (JSON.stringify(a) === JSON.stringify(b) ? a : b);
  return now.map((s) => {
    const old = was.surfaces.find((o) => o.id === s.id);
    return old ? { ...s, value: keep(old.value, s.value), inheritedValue: keep(old.inheritedValue, s.inheritedValue) } : s;
  });
};

type AgentRow = AgentSummary & { id: AgentMode };

export function AgentSetup({ host, worktree }: { host: string; worktree?: string }) {
  const [agents, setAgents] = useState<AgentRow[] | null>(null);
  const [flags, setFlags] = useState<LaunchFlags | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  // Once opened, a row's settings stay mounted, so what is typed there is kept when it closes.
  const [open, setOpen] = useState<Partial<Record<AgentMode, boolean>>>({});

  useEffect(() => {
    let live = true;
    setAgents(null); setFlags(null); setFailed(null); setOpen({});
    api.agentConfig.agents(host)
      .then(({ agents: list }) => { if (live) setAgents(list.filter((a): a is AgentRow => isMode(a.id))); })
      .catch((err: unknown) => { if (live) setFailed(err instanceof Error ? err.message : String(err)); });
    // Without them the rest still works.
    api.agentConfig.launchFlags(host).then((l) => { if (live) setFlags(l.flags); }).catch(() => {});
    return () => { live = false; };
  }, [host, again]);

  if (failed) return <Note tone="bad" alert><p>{failed}</p><button type="button" onClick={() => setAgain((n) => n + 1)} className={`${SECONDARY} mt-2`}>Retry</button></Note>;
  if (!agents) return <p role="status" className="text-sm text-zinc-500">Loading agents…</p>;
  return (
    <ul aria-label="Coding agents" className={LIST}>
      {agents.map((a) => {
        const saved = flags?.[a.id];
        const shown = !!open[a.id];
        if (!a.installed) {
          return <li key={a.id} className="flex items-center gap-3 px-1 py-3.5 pl-7 text-sm text-zinc-500"><span className="opacity-40 grayscale"><AgentIcon id={a.id} /></span>{a.label}<span className="ml-auto text-xs">Not installed</span></li>;
        }
        return (
          <li key={a.id} className="min-w-0">
            <button type="button" aria-expanded={shown} onClick={() => setOpen((o) => ({ ...o, [a.id]: !shown }))} className={`group flex w-full items-center gap-3 rounded-md px-1 py-3.5 text-left text-zinc-500 ${RING}`}>
              <Chevron open={shown} /><AgentIcon id={a.id} />
              <span className="text-sm font-medium text-zinc-200 group-hover:text-zinc-50">{a.label}</span>
              {saved !== undefined && <span className="ml-auto text-xs">{asksText(a.id, saved)}</span>}
            </button>
            {a.id in open && (
              <div hidden={!shown} className="min-w-0 pb-6 pl-7">
                <div className="flex min-w-0 flex-col gap-6">
                  {saved !== undefined && <LaunchOptions id={a.id} label={a.label} host={host} saved={saved} onSaved={setFlags} />}
                  {a.supported ? <AgentSettings key={worktree ?? ''} agent={a.id} host={host} worktree={worktree} />
                    : saved === undefined && <p className="text-xs text-zinc-500">There is nothing to set here yet.</p>}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What is in the agent's own config files, or with `worktree` in that project's. */
function AgentSettings({ agent: active, host, worktree }: { agent: AgentMode; host: string; worktree?: string }) {
  const scope: AgentScope = worktree ? 'project' : 'global';
  const [category, setCategory] = useState<string | null>(null);
  const [state, setState] = useState<SurfacesState>({ status: 'loading' });
  // Staged (not-yet-saved) values for scalar surfaces, keyed by surface id.
  // Cleared per-surface once that group's Save flushes it through `patch`.
  const [dirty, setDirty] = useState<Record<string, unknown>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [rawEditor, setRawEditor] = useState<RawEditorState | null>(null);
  // Bumped whenever the raw-editor "session" is intentionally ended (Cancel,
  // switching agent/scope/host, or starting a fresh load) — see
  // `closeRawEditor`/`openRawEditor`. An in-flight load/save's `.then`/
  // `.catch` captures the token at call time and checks it before applying
  // its result, so a stale response (from a request whose editor has since
  // been closed or reopened) is silently ignored instead of clobbering
  // whatever the user is looking at now.
  const rawEditorTokenRef = useRef(0);

  const load = useCallback(() => {
    setState({ status: 'loading' });
    api.agentConfig
      .read(active, { scope, worktree, host })
      .then(({ surfaces }) => setState({ status: 'ready', surfaces }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string } | null)?.code;
        setState({ status: 'error', message, offline: code === 'CLOUD_UNREACHABLE' });
      });
  }, [active, scope, worktree, host]);

  // Ends the raw-editor session: bumps the token (so any load/save in
  // flight for it is ignored when it resolves) and clears the panel.
  const closeRawEditor = useCallback(() => {
    rawEditorTokenRef.current += 1;
    setRawEditor(null);
  }, []);

  useEffect(() => {
    load();
    // A fresh read makes any staged-but-unsaved edit or open raw editor
    // stale — it referred to the previous agent/scope/host's surfaces.
    setDirty({});
    setSaveError(null);
    closeRawEditor();
  }, [load, closeRawEditor]);

  const groups = useMemo(() => {
    if (state.status !== 'ready') return [];
    const byGroup = new Map<string, SurfaceValue[]>();
    for (const s of state.surfaces) {
      if (onOtherTabs(s, scope)) continue;
      const list = byGroup.get(s.group) ?? [];
      list.push(s);
      byGroup.set(s.group, list);
    }
    return [...byGroup.entries()];
  }, [state, scope]);

  const selectedCategory = groups.some(([name]) => name === category) ? category : groups[0]?.[0];

  // List surfaces (mcp-list, skill-list, plugin-list, hook-list) commit a
  // row's edit the instant it happens — `onChange` on the widget.
  const commit = useCallback(
    async (surfaceId: string, value: unknown) => {
      setSaveError(null);
      try {
        const res = await api.agentConfig.patch(active, { surfaceId, scope, worktree, value }, host);
        setState((was) => ({ status: 'ready', surfaces: keepValues(was, res.surfaces) }));
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : String(err));
      }
    },
    [active, scope, worktree, host],
  );

  // Scalar surfaces (enum, toggle, kv, permissions, markdown, raw) stage an
  // edit locally; nothing is sent until the group's Save button flushes it.
  const stage = useCallback((surfaceId: string, value: unknown) => {
    setDirty((d) => ({ ...d, [surfaceId]: value }));
  }, []);
  const unstage = useCallback((surfaceId: string) => {
    setDirty(({ [surfaceId]: _, ...rest }) => rest);
  }, []);

  const saveGroup = useCallback(
    async (groupSurfaces: SurfaceValue[]) => {
      const dirtySurfaces = groupSurfaces.filter((s) => Object.prototype.hasOwnProperty.call(dirty, s.id));
      if (dirtySurfaces.length === 0) return;
      setSavingGroup(groupSurfaces[0]!.group);
      setSaveError(null);
      // Apply and un-dirty each surface as ITS patch lands, one at a time —
      // not after the whole loop. A patch that throws must not roll back or
      // withhold surfaces that already committed on disk: the panel has to
      // keep agreeing with the real config, and a stopped-short surface must
      // stay dirty so a retry re-submits exactly what didn't land.
      for (const surface of dirtySurfaces) {
        try {
          const res = await api.agentConfig.patch(
            active,
            { surfaceId: surface.id, scope, worktree, value: dirty[surface.id] },
            host,
          );
          setState((was) => ({ status: 'ready', surfaces: keepValues(was, res.surfaces) }));
          unstage(surface.id);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          setSaveError(`Failed to save "${surface.label}": ${message}`);
          setSavingGroup(null);
          return;
        }
      }
      setSavingGroup(null);
    },
    [active, scope, worktree, host, dirty, unstage],
  );

  // The shell's error banner (surface.error) leaves a broken config file
  // unparseable through the structured widgets — this is the handoff Task 11
  // left open: fetch the raw text so the user can fix the syntax directly.
  const openRawEditor = useCallback(
    (surface: SurfaceValue) => {
      const token = (rawEditorTokenRef.current += 1);
      setRawEditor({ surfaceId: surface.id, file: surface.file, status: 'loading' });
      api.agentConfig
        .raw(active, surface.file, { worktree, host })
        .then(({ text }) => {
          // A closed/reopened/retried editor invalidates this token — this
          // response is no longer about what's on screen. Applying it
          // anyway would clobber whatever the user has since started with.
          if (rawEditorTokenRef.current !== token) return;
          setRawEditor({ surfaceId: surface.id, file: surface.file, status: 'ready', text });
        })
        .catch((err: unknown) => {
          if (rawEditorTokenRef.current !== token) return;
          const message = err instanceof Error ? err.message : String(err);
          setRawEditor({ surfaceId: surface.id, file: surface.file, status: 'load-error', error: message });
        });
    },
    [active, worktree, host],
  );

  // Retrying a *save* (not a load) re-submits from the ready state OR from a
  // previous save-error — both have text worth saving. A load failure never
  // reaches here (the button guarding this is disabled in that state).
  const saveRawEditor = useCallback(() => {
    if (!rawEditor) return;
    if (rawEditor.status !== 'ready' && rawEditor.status !== 'save-error') return;
    const { surfaceId, file, text } = rawEditor;
    const token = rawEditorTokenRef.current;
    setRawEditor({ surfaceId, file, status: 'saving', text });
    api.agentConfig
      .saveRaw(active, file, text, { worktree, host })
      .then(() => {
        // The save landed, but if the token moved on (editor closed/reopened
        // meanwhile) this response is stale — closing again or reloading now
        // would step on whatever session replaced it.
        if (rawEditorTokenRef.current !== token) return;
        closeRawEditor();
        load();
      })
      .catch((err: unknown) => {
        if (rawEditorTokenRef.current !== token) return;
        const message = err instanceof Error ? err.message : String(err);
        setRawEditor({ surfaceId, file, status: 'save-error', text, error: message });
      });
  }, [active, rawEditor, worktree, host, load, closeRawEditor]);

  return (
    <>
          {state.status === 'loading' && <p className="text-sm text-zinc-500">Loading…</p>}

          {state.status === 'error' && (
            <Note tone="warn" alert>
              <p>{state.offline ? 'This machine is offline. Try again when it’s back.' : state.message}</p>
              <button
                type="button"
                onClick={load}
                className={`${SECONDARY} mt-2`}
              >
                Retry
              </button>
            </Note>
          )}

          {state.status === 'ready' && (
            <div className="flex min-w-0 flex-col gap-4">
              <nav aria-label="Agent settings categories" className="-ml-3 flex flex-wrap gap-1">
                {groups.map(([name, items]) => {
                  const pending = items.some((item) => Object.prototype.hasOwnProperty.call(dirty, item.id));
                  return (
                    <button key={name} type="button" aria-pressed={selectedCategory === name}
                      onClick={() => setCategory(name)}
                      className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${selectedCategory === name ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`}>
                      {name}
                      {pending && <span aria-label="Unsaved changes" className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                    </button>
                  );
                })}
              </nav>
              {groups.length === 0 && <p className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-sm text-zinc-400">This project has no settings of its own for it.</p>}
              {saveError && (
                <div className="rounded border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                  {saveError}
                </div>
              )}
              {groups.map(([group, groupSurfaces]) => {
                // A group is a UI grouping, not a guarantee that every surface
                // in it lives in the same file (e.g. project-scope "MCP"
                // holds both `mcp` from .mcp.json and `mcp-approved` from
                // ~/.claude.json). Collapsing one path into the header is
                // only safe when every surface in the group actually shares
                // it; otherwise each surface must show its own path so
                // nobody is pointed at the wrong file.
                const sharedFile = groupSurfaces.every((s) => s.file === groupSurfaces[0]!.file)
                  ? groupSurfaces[0]!.file
                  : null;
                const groupDirtyCount = groupSurfaces.filter((s) =>
                  Object.prototype.hasOwnProperty.call(dirty, s.id),
                ).length;
                return (
                  <section key={group} aria-label={group} hidden={selectedCategory !== group}
                    className={selectedCategory === group ? 'flex min-w-0 flex-col gap-4' : 'hidden'}>
                    {GROUP_HELP[group] && <p className="text-xs text-zinc-500">{GROUP_HELP[group]}</p>}
                    <div className="flex min-w-0 flex-col gap-5">
                      {groupSurfaces.map((surface) => {
                        const Widget = surface.error ? undefined : widgetFor(surface.kind);
                        return (
                          <div key={surface.id} data-testid={`surface-${surface.id}`} className="flex min-w-0 flex-col gap-2">
                            {(groupSurfaces.length > 1 || surface.label !== group) && <span className="text-xs text-zinc-400">{surface.label}</span>}
                            {!sharedFile && <p className="break-all font-mono text-[11px] text-zinc-500">{surface.file}</p>}
                            {surface.error && (
                              <div className="flex flex-col gap-2 rounded border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                                <span>
                                  {scope === 'project' ? "This project's config file is unparseable: " : 'This config file is unparseable: '}
                                  {surface.error}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openRawEditor(surface)}
                                  className="self-start rounded border border-red-800 px-2.5 py-1 text-xs text-red-200 hover:bg-red-900/40"
                                >
                                  Open raw editor
                                </button>
                              </div>
                            )}
                            {surface.inheritedError && (
                              <div className="rounded border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                                Your global config file is unparseable, so inheritance can't be computed: {surface.inheritedError}
                              </div>
                            )}
                            {rawEditor?.surfaceId === surface.id && (
                              <div className="flex flex-col gap-2 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs">
                                <p className="break-all font-mono text-[11px] text-zinc-500">{rawEditor.file}</p>
                                <p className="text-amber-300">
                                  This file's raw contents may include credentials such as API keys — edit
                                  carefully.
                                </p>
                                {rawEditor.status === 'loading' && <p className="text-zinc-400">Loading…</p>}
                                {rawEditor.status === 'load-error' && (
                                  <>
                                    <p className="text-red-300">{rawEditor.error}</p>
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        onClick={() => openRawEditor(surface)}
                                        className="rounded border border-red-800 px-2.5 py-1 text-xs text-red-200 hover:bg-red-900/40"
                                      >
                                        Retry
                                      </button>
                                      <button
                                        type="button"
                                        onClick={closeRawEditor}
                                        className="rounded border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </>
                                )}
                                {(rawEditor.status === 'ready' ||
                                  rawEditor.status === 'saving' ||
                                  rawEditor.status === 'save-error') && (
                                  <>
                                    <textarea
                                      aria-label={`Raw editor for ${surface.label}`}
                                      value={rawEditor.text}
                                      disabled={rawEditor.status === 'saving'}
                                      onChange={(e) => {
                                        const text = e.target.value;
                                        setRawEditor((cur) => {
                                          if (!cur) return cur;
                                          // A save in flight must never be re-enabled by typing —
                                          // `disabled` already blocks a real user from reaching
                                          // this, but guard the handler itself too rather than
                                          // rely solely on the DOM attribute.
                                          if (cur.status === 'saving') return cur;
                                          return { surfaceId: cur.surfaceId, file: cur.file, status: 'ready', text };
                                        });
                                      }}
                                      rows={10}
                                      className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                                    />
                                    {rawEditor.status === 'save-error' && (
                                      <p className="text-red-300">{rawEditor.error}</p>
                                    )}
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        disabled={rawEditor.status === 'saving'}
                                        onClick={saveRawEditor}
                                        className="rounded border border-sky-800 px-2.5 py-1 text-xs text-sky-200 hover:bg-sky-900/40 disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        {rawEditor.status === 'saving' ? 'Saving…' : 'Save file'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={closeRawEditor}
                                        className="rounded border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            )}
                            {Widget && (
                              <Widget
                                surface={surface}
                                onChange={(value) => commit(surface.id, value)}
                                onStage={(value) => stage(surface.id, value)}
                                onUnstage={() => unstage(surface.id)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {groupDirtyCount > 0 && (
                      <div className="flex items-center gap-3">
                        <button type="button" disabled={savingGroup === group} onClick={() => saveGroup(groupSurfaces)} className={PRIMARY}>{savingGroup === group ? 'Saving…' : 'Save'}</button>
                        <span className="text-xs text-zinc-500">{`${groupDirtyCount} unsaved ${groupDirtyCount === 1 ? 'change' : 'changes'}`}</span>
                      </div>
                    )}
                    {sharedFile && <p className="break-all text-[11px] text-zinc-600">Saved in {shortPath(sharedFile)}</p>}
                  </section>
                );
              })}
            </div>
          )}
    </>
  );
}
