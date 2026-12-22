'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// The user's real PATH as seen by an interactive login shell (Homebrew, nvm,
// npm global bin, etc.). A Finder-launched app only inherits a bare system
// PATH, so without this the server can't find claude/codex/code. That shell
// takes 0.6s and more with a busy .zshrc, so the last answer is kept and used
// at once; the shell is asked again in the background.

/** Asks the login shell for its PATH; null when it can't say. */
function askShellPath(shell = process.env.SHELL || '/bin/zsh', timeout = 5000) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    // Runs until the shell is gone, not just until it answered: an exit hook can hang.
    const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* gone */ } resolve(null); }, timeout);
    const gone = () => { clearTimeout(timer); resolve(null); };
    try {
      // -l -i sources login (.zprofile → path_helper) and interactive (.zshrc)
      // configs; a sentinel isolates $PATH from any rc-file chatter.
      child = spawn(shell, ['-lic', 'printf "__STRADO_PATH__%s__END__" "$PATH"'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { gone(); return; }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/__STRADO_PATH__(.*?)__END__/s);
      if (m) resolve(m[1] || null);
    });
    child.on('error', gone);
    child.on('close', gone);
  });
}

/**
 * The PATH to start the server with. `path` is ready at once when a last one
 * is known; `fresh` is what the shell says now when that differs, else null.
 */
async function shellPath({ file, ask = askShellPath, platform = process.platform }) {
  if (platform === 'win32') return { path: null, fresh: Promise.resolve(null) };
  let last = null;
  try { last = fs.readFileSync(file, 'utf8').trim() || null; } catch { /* first launch */ }
  const asked = ask().then((p) => {
    if (p && p !== last) {
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, p); } catch { /* asked again next launch */ }
    }
    return p;
  });
  if (last) return { path: last, fresh: asked.then((p) => (p && p !== last ? p : null)) };
  return { path: await asked, fresh: Promise.resolve(null) };
}

module.exports = { askShellPath, shellPath };
