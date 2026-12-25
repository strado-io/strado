import { secretFile } from './stateFiles.js';

// The user's own ElevenLabs API key, for command-box voice (Scribe v2
// Realtime). It never leaves the server process: the renderer gets a
// single-use token minted with it (routes/voice.ts), never the key. Same
// storage rules as the other keys: ~/.strado JSON, mode 600, honours STRADO_HOME.
export const { read: readVoiceCredential, write: writeVoiceCredential } = secretFile('voice-credential.json', 'elevenlabsApiKey');
