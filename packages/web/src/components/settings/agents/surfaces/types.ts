import type { SurfaceValue } from '../../../../api';

// Every per-surface widget takes the same props. `onChange` commits
// immediately (list surfaces: mcp-list, hook-list). `onStage`
// batches an edit behind the group's Save button (scalar surfaces: enum,
// toggle, kv, permissions, markdown, raw) — list widgets never receive it,
// so it's optional.
export type SurfaceProps = {
  surface: SurfaceValue;
  onChange: (value: unknown) => Promise<void>;
  onStage?: (value: unknown) => void;
  /** Takes back what was staged: what is typed now can't be saved. */
  onUnstage?: () => void;
};
