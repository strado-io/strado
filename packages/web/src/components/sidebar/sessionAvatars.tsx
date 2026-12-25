import type { SessionChip } from '../../hooks/sessions';
import { GlobeIcon, MODE_ICON } from '../hub/icons';

// One colour per session kind.
export const SESSION_COLOR: Record<SessionChip['mode'], string> = {
  claude: 'text-amber-300',
  codex: 'text-sky-300',
  opencode: 'text-violet-300',
  pi: 'text-rose-300',
  antigravity: 'text-fuchsia-300',
  shell: 'text-zinc-300',
  browser: 'text-emerald-400',
};

export function SessionAvatarIcon({ chip }: { chip: SessionChip }) {
  // A shell someone launched an agent inside wears that agent's face.
  const mode = chip.mode === 'shell' && chip.hostedAgent ? chip.hostedAgent : chip.mode;
  if (mode === 'browser') return <GlobeIcon className="h-3 w-3" />;
  const Icon = MODE_ICON[mode];
  return <Icon size={12} />;
}
