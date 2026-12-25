/** A one-shot timer. Injected in tests. */
export type Schedule = (fn: () => void, ms: number) => { cancel(): void };

/** setTimeout that never keeps the process alive. */
export const defaultSchedule: Schedule = (fn, ms) => {
  const t = setTimeout(fn, ms);
  t.unref();
  return { cancel: () => clearTimeout(t) };
};
