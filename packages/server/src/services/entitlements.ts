// The active org's cloud-feature flags, as seen by the LOCAL server.
//
// Most Pro features (runners/remote) are enforced at the cloud API, which holds
// org identity. But Jira and Linear run HERE, on the local server, so this is
// where they must be gated. We resolve the flags by asking the cloud for the
// account's org view (the same /v1/org the sidebar reads) and cache them
// briefly — a ticket board can fan out many calls, and the plan changes rarely.
//
// No account / cloud unreachable ⇒ Free ⇒ no cloud features. That is the safe
// default: a local-only user has no org and therefore no Pro grant.
import { createCloudApi } from './cloudApi.js';

type Features = Record<string, boolean>;

const TTL_MS = 60_000;
// Long enough for one board's burst of calls, not for the user to notice.
const FAILED_TTL_MS = 5_000;
const { token, cloud } = createCloudApi();
let cache: { account: string; until: number; features: Features } | null = null;

async function orgFeatures(): Promise<Features> {
  const account = await token().catch(() => null);
  if (account === null) return {}; // signed out
  if (cache?.account === account && Date.now() < cache.until) return cache.features;
  let features: Features = {};
  let ttl = TTL_MS;
  try {
    const view = await cloud<{ entitlements?: { features?: Features } }>(
      `/v1/org?token=${encodeURIComponent(account)}`,
    );
    features = view?.entitlements?.features ?? {};
  } catch {
    ttl = FAILED_TTL_MS;
  }
  cache = { account, until: Date.now() + ttl, features };
  return features;
}

export async function hasFeature(feature: string): Promise<boolean> {
  return (await orgFeatures())[feature] === true;
}
