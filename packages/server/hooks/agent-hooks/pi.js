
export default function stradoHooks(pi) {
  const about = (ctx) => {
    let id;
    try { id = ctx?.sessionManager?.getSessionId?.(); } catch { /* left out */ }
    return { session_id: id, cwd: ctx?.cwd ?? process.cwd() };
  };
  // /reload stops and starts the extensions, not the session.
  pi.on('session_start', (e, ctx) => { if (e?.reason !== 'reload') void fire('start', about(ctx)); });
  pi.on('session_shutdown', (e, ctx) => { if (e?.reason !== 'reload') void fire('end', { ...about(ctx), reason: e?.reason }); });
  pi.on('input', (e, ctx) => { if (e?.source !== 'extension') void fire('message', { ...about(ctx), prompt: e?.text }); });
  // Stopped by the person: it didn't finish.
  pi.on('agent_settled', (e, ctx) => { if (!e?.aborted) void fire('finish', about(ctx)); });
  pi.on('tool_call', async (e, ctx) => {
    const reason = await fire('before-tool', { ...about(ctx), tool_name: e.toolName, tool_input: e.input }, ctx?.signal);
    if (reason) return { block: true, reason };
  });
  pi.on('tool_result', async (e, ctx) => {
    await fire('after-tool', { ...about(ctx), tool_name: e.toolName, tool_input: e.input, tool_response: e.content }, ctx?.signal);
  });
}
