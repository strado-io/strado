import { secretFile } from './stateFiles.js';

// The user's own OpenRouter API key, used only by the command box's fast
// decision step (Jev, services/jevRouter.ts). Kept apart from the Anthropic
// key on purpose: that one is threaded into sandboxes, this one never leaves
// the server process. Same storage rules: ~/.strado JSON, mode 600, honours
// STRADO_HOME, never returned to the renderer.
export const { read: readRouterCredential, write: writeRouterCredential } = secretFile('router-credential.json', 'openrouterApiKey');
