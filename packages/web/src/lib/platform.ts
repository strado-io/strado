/** On a Mac: ⌘ is the app's modifier; elsewhere it is Ctrl. */
export const isMac = (): boolean => window.strado?.platform === 'darwin' || /Mac/i.test(navigator.platform);
