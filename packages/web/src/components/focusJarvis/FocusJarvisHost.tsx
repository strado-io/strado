import type { MutableRefObject, ReactNode } from 'react';
import type { Focus, StationDto } from '../../api';
import { useIntercom } from '../../contexts/IntercomContext';
import { useJarvisActionHandler, useUiHub } from '../../contexts/UiControlContext';
import type { JarvisAppPort, JarvisNavPort } from '../../lib/jarvis/execute';
import { api } from '../../api';
import { runJarvisAction } from './windowAction';
import { storedBrowserTabs } from './storedHub';
import { readShellNames } from '../../hooks/shellNames';
import { jarvisServerPort } from '../../lib/jarvis/serverPort';
import type { TabRef } from '../../lib/jarvis/types';
import { readWorktreeLru } from '../../lib/worktreeLru';
import type { RepoConfig, Workspace, Worktree } from '../../types';
import { buildParseContext } from '../jarvis/jarvisContext';
import { refreshFocuses } from '../../hooks/useFocuses';

/** Runs the server's `jarvis.action` ui commands (one action, in model args)
 * in this window, in the background, with whatever hub is on screen (if any),
 * against the same context the ⌘K bar builds. The action names its Focus;
 * the window may be showing another one. */
export function FocusJarvisProvider({ wsId, focus, focuses, worktrees, repos, workspaces, stations, lastActedOn, children }: {
  wsId: string;
  focus: Focus | null;
  focuses: Focus[];
  worktrees: Worktree[];
  repos: RepoConfig[];
  workspaces: Workspace[];
  stations: StationDto[];
  lastActedOn: MutableRefObject<TabRef | null>;
  children: ReactNode;
}) {
  const hub = useUiHub();
  const { peers } = useIntercom();
  /** `paths` are the Focus worktrees whose stored Browser tabs the context
   * lists (the active Focus's, or an action's scope). */
  const parseContext = (paths?: string[]) => {
    const h = hub();
    const members = paths ?? (focus?.members ?? []).filter((m) => m.startsWith('local:')).map((m) => m.slice('local:'.length));
    return buildParseContext({
      hub: h ? { path: h.path, context: h.jarvis?.context() ?? null } : null,
      peers,
      lastActedOn: lastActedOn.current,
      worktrees,
      lru: readWorktreeLru(),
      focuses,
      activeFocusId: focus?.id ?? null,
      shellNames: readShellNames(),
      workspaces,
      activeWorkspaceId: wsId,
      repos,
      scripts: h ? jarvisServerPort(wsId).cachedScripts(h.path) : null,
      stations,
      storedBrowsers: members.flatMap((p) => storedBrowserTabs(p).map((b) => ({ worktreePath: p, sessionId: b.id, label: b.label }))),
    });
  };
  useJarvisActionHandler((action) => runJarvisAction(action, {
    context: () => parseContext(action.scope),
    ports: () => ({
      hub: hub()?.jarvis ?? null,
      server: jarvisServerPort(wsId),
      nav: NO_NAV,
      app: jarvisApp(wsId),
    }),
  }));
  return <>{children}</>;
}

const refuseApp = () => { throw new Error('Actions do not move the window'); };
/** Focus edits go straight to the server and refresh the list; unlike the
 * ⌘K box's, a create never activates the new Focus. Pages and settings are refused. */
export function jarvisApp(wsId: string): JarvisAppPort {
  return {
    page: refuseApp,
    settings: refuseApp,
    set: async () => refuseApp(),
    focus: async ({ op, focusId, name, worktreePaths }) => {
      const members = worktreePaths.map((path) => `local:${path}`);
      const id = () => { if (!focusId) throw new Error('Which Focus?'); return focusId; };
      try {
        if (op === 'create') {
          if (!name?.trim()) throw new Error('A new Focus needs a name');
          return { focusId: (await api.focuses.create(wsId, { name: name.trim(), members })).id };
        }
        if (op === 'rename') {
          if (!name?.trim()) throw new Error('Rename it to what?');
          await api.focuses.update(wsId, id(), { name: name.trim() });
        } else if (op === 'delete') await api.focuses.remove(wsId, id());
        else if (op === 'add') await api.focuses.update(wsId, id(), { addMembers: members });
        else await api.focuses.update(wsId, id(), { removeMembers: members });
      } finally {
        void refreshFocuses(wsId);
      }
    },
  };
}

const refuseNav = () => { throw new Error('Actions do not move the window'); };
const NO_NAV: JarvisNavPort = { worktree: refuseNav, focus: refuseNav, workspace: refuseNav, repo: refuseNav, addRepo: refuseNav, newWorktree: refuseNav };
