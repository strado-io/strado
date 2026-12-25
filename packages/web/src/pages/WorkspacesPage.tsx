import { useEffect, useState } from 'react';
import { api, ApiClientError } from '../api';
import type { Workspace } from '../types';
import { NewWorkspaceDialog } from '../components/NewWorkspaceDialog';
import { WorkspaceRows } from '../components/WorkspaceRows';
import { useWorkspace } from '../hooks/useWorkspace';

export function WorkspaceManagementSection() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingOrder, setSavingOrder] = useState(false);
  const { workspace: current, refresh: refreshContext, switchTo } = useWorkspace();
  // The dots, the swipe order and the switcher read the workspace context:
  // pull it forward rather than waiting for a reload. Best-effort: a failure
  // only means the sidebar catches up on its next load.
  const refreshSidebar = () => refreshContext().catch(() => {});
  const showError = (e: unknown) => setError((e as Error).message);

  async function refresh() {
    setLoading(true);
    try {
      const result = await api.workspaces.list();
      setWorkspaces(result.workspaces);
      setActiveId(result.activeWorkspaceId);
      return result;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh().catch(showError); }, []);

  async function handleDelete(w: Workspace) {
    if (!confirm(`Delete workspace '${w.name}' (${w.id})? Removes its config + state on disk.`)) return;
    setError(null);
    try {
      await api.workspaces.remove(w.id);
      const { activeWorkspaceId } = await refresh();
      // Deleting the open workspace leaves it for the one the server fell back to.
      if (w.id === current.id && activeWorkspaceId) await switchTo(activeWorkspaceId);
      else await refreshSidebar();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'WORKSPACE_HAS_RUNNING_PROCESSES') {
        const paths = (e.details as { runningPaths?: string[] })?.runningPaths ?? [];
        setError(`Stop these worktrees first:\n${paths.join('\n')}`);
      } else {
        showError(e);
      }
    }
  }

  async function handleReorder(ids: string[]) {
    const before = workspaces;
    const byId = new Map(before.map((w) => [w.id, w]));
    setWorkspaces(ids.map((id) => byId.get(id)!)); // optimistic: the drag already looks done
    setError(null);
    setSavingOrder(true);
    try {
      // What the server stored, not what the drag hoped for — the optimistic
      // copy is only ever a stand-in until this lands.
      setWorkspaces(await api.workspaces.reorder(ids));
    } catch (e) {
      // Only a failed save reverts: the rows go back to `before` and the
      // banner explains why. A refresh failure below must never land here —
      // by then the server already holds the new order, so undoing it and
      // blaming the save would contradict what reopening the dialog shows.
      setWorkspaces(before);
      showError(e);
      setSavingOrder(false);
      return;
    }
    setSavingOrder(false);
    await refreshSidebar();
  }

  return (
    <div className="text-zinc-200">
      <header className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold text-zinc-100">Workspaces</h2>
        <button
          onClick={() => setShowNew(true)}
          // Same reason as Delete: a create landing mid-save turns the
          // order being written into something the server can't apply.
          disabled={savingOrder}
          className="rounded-md bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          + New workspace
        </button>
      </header>

      {error && (
        <pre className="mb-3 whitespace-pre-wrap rounded bg-red-900/40 px-3 py-2 text-xs text-red-200">
          {error}
        </pre>
      )}

      {loading ? (
        <div className="py-8 text-center text-sm text-zinc-500">Loading…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wide text-zinc-500">
                <th className="px-2 py-2"></th>
                <th className="px-2 py-2">Name</th>
                <th className="px-2 py-2">ID</th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <WorkspaceRows
              workspaces={workspaces}
              activeId={activeId}
              onReorder={handleReorder}
              onDelete={handleDelete}
              // Also stops Delete: one landing mid-save makes the order the
              // server receives no longer a permutation, and it refuses it.
              disabled={savingOrder}
            />
          </table>
        </div>
      )}

      {showNew && (
        <NewWorkspaceDialog
          onClose={() => setShowNew(false)}
          onCreate={async (ws) => {
            await api.workspaces.create(ws); // a refusal shows in the dialog, which stays open
            setShowNew(false);
            await Promise.all([refresh().catch(showError), refreshSidebar()]);
          }}
        />
      )}
    </div>
  );
}
