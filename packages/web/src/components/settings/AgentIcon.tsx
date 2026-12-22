import type { AgentMode } from '../../api';
import { AntigravityIcon, ClaudeIcon, CodexIcon, OpencodeIcon, PiIcon } from '../hub/icons';
import { KIND_ICON, TabTile } from '../hub/TabTile';

const ICON = { claude: ClaudeIcon, codex: CodexIcon, opencode: OpencodeIcon, pi: PiIcon, antigravity: AntigravityIcon };

/** An agent's icon on its tile, as on its tabs. `name`: it stands alone, so hovering it and a screen reader say whose it is. */
export function AgentIcon({ id, name }: { id: AgentMode; name?: string }) {
  const Icon = ICON[id];
  return (
    <span title={name} className="inline-flex shrink-0">
      <TabTile mode={id} icon={<Icon size={12} className={KIND_ICON[id]} />} />
      {name && <span className="sr-only">{name}</span>}
    </span>
  );
}

/** Several agents' icons in a row. The spaces keep the names apart when read out. */
export function AgentIcons({ agents, className = '' }: { agents: { id: AgentMode; label: string }[]; className?: string }) {
  return <span className={`flex flex-wrap gap-1 ${className}`}>{agents.map((a) => <span key={a.id} className="inline-flex"><AgentIcon id={a.id} name={`${a.label} `} /></span>)}</span>;
}
