import { useCallback, useEffect, useState } from 'react';

const SHOW_TIME_KEY = 'strado:hub-show-time';
const SHOW_STATUS_KEY = 'strado:hub-show-status';
/** The bottom bar (location + command box). Off, it shows only while ⌘K holds the keyboard. */
const SHOW_DOCK_KEY = 'strado:show-dock';
const CHANGE_EVENT = 'strado:hub-display-change';

// All three start off: a quiet hub by default. Only an explicit "on" shows them.
function readPreference(key: string): boolean {
  return localStorage.getItem(key) === 'true';
}

function usePreference(key: string): [boolean, (value: boolean) => void] {
  const [on, setOn] = useState(() => readPreference(key));
  useEffect(() => {
    const sync = () => setOn(readPreference(key));
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, [key]);
  const set = useCallback((value: boolean) => {
    localStorage.setItem(key, String(value));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [key]);
  return [on, set];
}

export function useHubDisplayPreferences() {
  const [showTime, setShowTime] = usePreference(SHOW_TIME_KEY);
  const [showStatus, setShowStatus] = usePreference(SHOW_STATUS_KEY);
  const [showDock, setShowDock] = usePreference(SHOW_DOCK_KEY);

  return { showTime, setShowTime, showStatus, setShowStatus, showDock, setShowDock };
}
