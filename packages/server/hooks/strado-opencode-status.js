// Strado OpenCode status plugin. OpenCode auto-loads plugins from
// `.opencode/plugin/` in the project directory; Strado drops this file into
// each worktree it manages. It reports the worktree as `working` when a prompt
// is submitted and `waiting` when the turn finishes.
//
// Two plugins in one source, and only one is ever installed as is: OpenCode 2
// takes nothing but a default object, and early OpenCode 1 calls every export,
// so it fails to start on one that is not a function. For OpenCode 1, Strado
// installs the part above the OPENCODE 2 line (claudeHooks.ts).
//
// It no-ops unless STRADO_WORKTREE and a route to the server — a port
// (STRADO_STATUS_PORT) or, inside a sandbox, a unix socket
// (STRADO_SERVER_SOCKET) — are set, all of which happen only when opencode is
// launched by Strado, so running `opencode` manually in the same worktree is
// unaffected. Never blocks opencode: ~1s timeout, errors swallowed.
function reporter() {
  const port = process.env.STRADO_STATUS_PORT;
  const cwd = process.env.STRADO_WORKTREE;
  // Which OpenCode tab of the worktree this process is (multi-session);
  // absent on sessions spawned before multi-session — treated as session 1.
  const rawSessionId = process.env.STRADO_SESSION_ID;
  const sessionId = rawSessionId && process.env.STRADO_SESSION_MODE === 'shell'
    ? `shell:${rawSessionId}`
    : rawSessionId;
  // Set only inside a sandbox, where the host's loopback is unreachable: the
  // server is bind-mounted in as a unix socket that forwards status routes.
  const socketPath = process.env.STRADO_SERVER_SOCKET;

  // Inside a sandbox. Best-effort like the fetch below: resolves on any
  // failure, so a status post never blocks or crashes opencode.
  function postOverSocket(body) {
    return new Promise((resolve) => {
      import('node:http').then(({ request }) => {
        const req = request(
          {
            socketPath,
            path: '/api/opencode/status',
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            timeout: 1000,
          },
          (res) => res.resume(),
        );
        req.on('timeout', () => req.destroy());
        req.on('error', resolve);
        req.on('close', resolve);
        req.end(body);
      }, resolve).catch(resolve); // a throw inside the then() must still settle
    });
  }

  async function report(status, providerSessionId) {
    // The socket stands in for the port inside a container; either one is a
    // route to the server, and a manual `opencode` run has neither.
    if (!cwd || (!port && !socketPath)) return;
    const body = JSON.stringify({
      cwd,
      status,
      ...(sessionId ? { sessionId } : {}),
      ...(typeof providerSessionId === 'string' ? { providerSessionId } : {}),
    });
    if (socketPath) {
      await postOverSocket(body);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    try {
      await fetch(`http://127.0.0.1:${port}/api/opencode/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: controller.signal,
      });
    } catch {
      // server down/slow — never block opencode
    } finally {
      clearTimeout(timer);
    }
  }

  return report;
}

// OpenCode 1.
export const StradoStatus = async ({ client } = {}) => {
  const report = reporter();
  // A subagent is a session of its own, with a parent: the tab is the main one's.
  const mains = new Map();
  const isMain = (id) => {
    if (!mains.has(id)) mains.set(id, Promise.resolve().then(() => client.session.get({ path: { id } })).then((s) => !s?.data?.parentID, () => true));
    return mains.get(id);
  };
  const reportMain = async (status, id) => { if (await isMain(id)) await report(status, id); };
  return {
    // Not awaited: the prompt waits for this hook.
    'chat.message': async ({ sessionID } = {}) => { void reportMain('working', sessionID); },
    event: async ({ event }) => {
      if (event?.type === 'session.idle') await reportMain('waiting', event.properties?.sessionID);
    },
  };
};

// ==== OPENCODE 2 ====
const ENDED = new Set(['session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted', 'session.deleted']);

async function setup(ctx) {
  const report = reporter();
  const events = ctx.event.subscribe()[Symbol.asyncIterator]();
  // A subagent is a session of its own, started while the one that asked for it
  // runs: the tab works until all are done, and stays the first one's.
  const running = new Set();
  let main;
  void (async () => {
    for (;;) {
      const { value: event, done } = await events.next();
      if (done) return;
      const id = event?.data?.sessionID;
      if (typeof id !== 'string') continue;
      if (event.type === 'session.execution.started') {
        const first = running.size === 0;
        running.add(id);
        if (first) { main = id; await report('working', main); }
      } else if (ENDED.has(event.type) && running.delete(id) && running.size === 0) {
        await report('waiting', main);
      }
    }
  })().catch(() => { /* the stream ended with OpenCode */ });
  return () => { void events.return?.(); };
}

export default { id: 'strado-status', setup };
