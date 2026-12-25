export const isMac = () => window.strado?.platform === 'darwin' || /Mac|iPhone|iPad/.test(navigator.platform);

/** What to call the machine the app runs on, beside runner names. */
export const thisMachine = () => (isMac() ? 'This Mac' : 'This machine');
