// Shared agent/conversation types. The handoff feature that owned this file was
// removed; the turn diary, agent session registry
// and conversation readers still share these shapes. Antigravity is left out:
// Strado doesn't read its chats (protobuf inside SQLite).
export type AgentMode = 'claude' | 'codex' | 'opencode' | 'pi';
