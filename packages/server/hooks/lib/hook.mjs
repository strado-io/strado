// What Claude Code's hook scripts share.
import { requestJson } from './transport.mjs';

/** The JSON object Claude writes to a hook's stdin; null for none, or none within `timeoutMs`. */
export function readStdinPayload(timeoutMs) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve(null);
    let data = '';
    const timer = setTimeout(() => resolve(null), timeoutMs);
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(data);
        resolve(parsed && typeof parsed === 'object' ? parsed : null);
      } catch {
        resolve(null);
      }
    });
    process.stdin.on('error', () => { clearTimeout(timer); resolve(null); });
  });
}

/** requestJson's body on a 2xx, null on anything else. Never throws. */
export async function jsonOrNull(opts) {
  try {
    const { status, json } = await requestJson(opts);
    return status >= 200 && status < 300 ? json : null;
  } catch {
    return null;
  }
}
