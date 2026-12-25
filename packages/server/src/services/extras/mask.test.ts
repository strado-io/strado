import { describe, expect, it } from 'vitest';
import { maskSecrets } from './mask.js';

const S = 'hunter2'; // too short and plain to be caught by shape: only the rules around it can hide it

describe('maskSecrets', () => {
  it.each([
    `curl -H "Authorization: Bearer ${S}x" https://x.io`,
    `curl -H 'Authorization: token ${S}' u`,
    `curl -H "X-Api-Key: ${S}" u`,
    `curl -H "Cookie: sid=${S}; b=${S}" u`,
    `curl -u bob:${S} https://x.io`,
    `curl --user "bob:${S}" https://x.io`,
    `curl https://bob:${S}@x.io/a`,
    `git clone https://${S}@github.com/a/b`,
    `curl "https://x.io/a?token=${S}&b=1"`,
    `curl https://hooks.slack.com/services/T0/B0/${S}`,
    `curl https://discord.com/api/webhooks/12/${S}`,
    `TOKEN=${S} run.sh`,
    `GITHUB_TOKEN="${S} two" run.sh`,
    `API_KEY=abc,${S} run.sh`,
    `API_KEY=ab"${S}" run.sh`,
    `export AWS_SECRET_ACCESS_KEY=${S}`,
    `PGPASSWORD=${S} psql`,
    `run --api-key ${S} --verbose`,
    `run --password='${S}' x`,
    `curl -d "{\\"token\\":\\"${S}\\",\\"a\\":1}" u`,
    `curl -d '{"password": "${S}"}' u`,
    `echo \${TOKEN:-${S}}`,
    `mysql -u root -p${S} db`,
    `sshpass -p ${S} ssh x`,
    `docker login -u bob -p ${S}`,
    `curl -b sid=${S} u`,
    `curl -s -b "sid=${S}; b=2" u`,
    `aws configure set aws_secret_access_key ${S}`,
  ])('hides the secret in %s', (command) => {
    const out = maskSecrets(command);
    expect(out).not.toContain(S);
    expect(out).toContain('***');
  });

  it.each([
    'sk-ant-api03-abcdefghijkl', 'ghp_abcdefghijklmnop', 'github_pat_11ABCDEFG0abc', 'xoxb-1234-5678-abc', 'AKIAIOSFODNN7EXAMPLE',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc', 'd41d8cd98f00b204e9800998ecf8427e', 'Ab3dE5fG7hJ9kL1mN3pQ5rS7',
  ])('hides %s wherever it stands', (secret) => {
    expect(maskSecrets(`send ${secret} now`)).toBe('send *** now');
  });

  it.each([
    '[ -n "$STRADO_CLAUDE_HOOK" ] && [ -f "$STRADO_CLAUDE_HOOK" ] && node "$STRADO_CLAUDE_HOOK" working "$STRADO_STATUS_PORT" || true',
    '"${CLAUDE_PLUGIN_ROOT}"/scripts/format.sh',
    'npx prettier --write "$FILE"',
    'run --token $TOKEN --secret "${MY_SECRET}"',
    'TOKEN=$(pass show x) run',
    'run --max-tokens 4000 --token-file /run/x',
    'node "/Users/x/Library/Application Support/App/node-v22.23.2-darwin-arm64/bin/node" hook.mjs',
    'curl -b cookies.txt u; git checkout -b a=b',
    'cat tokens.json; ssh-add ~/.ssh/id_ed25519',
  ])('leaves %s alone', (command) => { expect(maskSecrets(command)).toBe(command); });

  it('keeps what is around a secret, and stays quick and short on huge input', () => {
    expect(maskSecrets('curl -H "Authorization: Bearer abc" https://x.io/a?b=1')).toBe('curl -H "Authorization: Bearer ***" https://x.io/a?b=1');
    const started = Date.now();
    for (const s of ['token', 'a-', '"', '\\"', 'mysql ', ' ', 'authorization: ', 'x://']) expect(maskSecrets(s.repeat(200_000)).length).toBeLessThan(4_100);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
