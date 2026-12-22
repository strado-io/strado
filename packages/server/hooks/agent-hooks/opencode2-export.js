
// OpenCode 2 takes nothing but an object. A late OpenCode 1 uses its `server`.
async function setup(ctx) {
  const cwd = ctx.location?.directory;
  const known = sessions(cwd, (sessionID) => ctx.session.get({ sessionID }));
  await ctx.session.hook('prompt', (e) => { void known.message(e.sessionID, e.prompt?.text); });
  await ctx.tool.hook('execute.before', async (e) => {
    const why = await fire('before-tool', { session_id: e.sessionID, cwd, tool_name: e.tool, tool_input: e.input });
    if (why) throw new Error(why);
  });
  await ctx.tool.hook('execute.after', async (e) => {
    await fire('after-tool', { session_id: e.sessionID, cwd, tool_name: e.tool, tool_input: e.input, tool_response: e.status === 'error' ? e.error?.message : e.result?.output });
  });
  const stream = new AbortController();
  void (async () => {
    for await (const { type, data, location } of ctx.event.subscribe({ signal: stream.signal })) {
      if (type === 'session.execution.succeeded' || type === 'session.execution.failed') void known.finish(data?.sessionID);
      // Every folder's events come through here.
      if (type === 'permission.asked' && (known.has(data?.sessionID) || location?.directory === cwd)) void fire('permission', { session_id: data.sessionID, cwd, tool_name: data.action, tool_input: data.metadata });
    }
  })().catch(() => { /* the stream ended with OpenCode */ });
  return () => stream.abort();
}

export default { id: 'strado-hooks', server: opencode1, setup };
