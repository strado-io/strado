
// OpenCode 1. A session that starts and one that is picked up again both begin
// with a message. A helper agent has a session of its own, with a parent.
function sessions(cwd, find) {
  const mine = new Map();
  const isMain = (id) => {
    if (!mine.has(id)) mine.set(id, Promise.resolve().then(() => find(id)).then((s) => !s?.parentID, () => true));
    return mine.get(id);
  };
  return {
    has: (id) => mine.has(id),
    async message(id, prompt) {
      const first = !mine.has(id);
      if (!(await isMain(id))) return;
      if (first) void fire('start', { session_id: id, cwd });
      void fire('message', { session_id: id, cwd, prompt });
    },
    async finish(id) {
      if (mine.has(id) && (await isMain(id))) void fire('finish', { session_id: id, cwd });
    },
  };
}

const opencode1 = async ({ client, directory: cwd } = {}) => {
  const known = sessions(cwd, async (id) => (await client.session.get({ path: { id } })).data);
  const stopped = new Set();
  return {
    'chat.message': async ({ sessionID } = {}, { parts } = {}) => {
      stopped.delete(sessionID);
      void known.message(sessionID, (parts ?? []).filter((p) => p?.type === 'text' && !p.synthetic).map((p) => p.text).join('\n'));
    },
    'tool.execute.before': async ({ tool, sessionID } = {}, { args } = {}) => {
      const why = await fire('before-tool', { session_id: sessionID, cwd, tool_name: tool, tool_input: args });
      if (why) throw new Error(why);
    },
    'tool.execute.after': async ({ tool, sessionID, args } = {}, { output } = {}) => {
      await fire('after-tool', { session_id: sessionID, cwd, tool_name: tool, tool_input: args, tool_response: output });
    },
    event: async ({ event } = {}) => {
      const p = event?.properties ?? {};
      if (event?.type === 'permission.asked' || event?.type === 'permission.updated') void fire('permission', { session_id: p.sessionID, cwd, tool_name: p.permission ?? p.type, tool_input: p.metadata });
      // Stopped by the person: it didn't finish.
      if (event?.type === 'session.error' && p.error?.name === 'MessageAbortedError') stopped.add(p.sessionID);
      if (event?.type === 'session.idle' && !stopped.delete(p.sessionID)) void known.finish(p.sessionID);
    },
  };
};
