import { secretFile } from '../stateFiles.js';

// The laptop's Claude setup-token (`claude setup-token`, about a year long, does
// not rotate): what remote sandboxes use instead of logging in. A plain 0600
// ~/.strado JSON like model-credential.json; honors STRADO_HOME.
export const { path: agentLoginsPath, read: readClaudeToken, write: writeClaudeToken } = secretFile('agent-logins.json', 'claudeToken');
