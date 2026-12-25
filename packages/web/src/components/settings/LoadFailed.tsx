import { Note, SECONDARY } from './skills/SkillBits';

/** In place of a setting that couldn't be read: never a guess at its value. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Note tone="bad" alert>
      <p>Couldn’t load {what}.</p>
      <button type="button" onClick={onRetry} className={`${SECONDARY} mt-2`}>Retry</button>
    </Note>
  );
}
