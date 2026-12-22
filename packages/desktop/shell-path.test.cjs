'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { askShellPath, shellPath } = require('./shell-path.cjs');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'strado-path-')), 'shell-path');

test('the first launch waits for the shell and remembers its answer', async () => {
  const f = file();
  const r = await shellPath({ file: f, ask: async () => '/a:/b', platform: 'darwin' });
  assert.equal(r.path, '/a:/b');
  assert.equal(await r.fresh, null);
  assert.equal(fs.readFileSync(f, 'utf8'), '/a:/b');
});

test('later launches use the last answer at once; a changed one follows and is kept', async () => {
  const f = file();
  fs.writeFileSync(f, '/old');
  let say;
  const r = await shellPath({ file: f, ask: () => new Promise((res) => { say = res; }), platform: 'darwin' });
  assert.equal(r.path, '/old'); // the shell has not answered yet
  say('/new');
  assert.equal(await r.fresh, '/new');
  assert.equal(fs.readFileSync(f, 'utf8'), '/new');
});

test('the same answer, or none, changes nothing', async () => {
  const f = file();
  fs.writeFileSync(f, '/old');
  for (const said of ['/old', null]) {
    const r = await shellPath({ file: f, ask: async () => said, platform: 'linux' });
    assert.equal(r.path, '/old');
    assert.equal(await r.fresh, null);
    assert.equal(fs.readFileSync(f, 'utf8'), '/old');
  }
});

test('askShellPath reads PATH past rc chatter; a missing shell gives null', async () => {
  const dir = path.dirname(file());
  const sh = path.join(dir, 'fakesh');
  fs.writeFileSync(sh, '#!/bin/sh\necho hello from rc\nprintf "__STRADO_PATH__/x:/y__END__"\n', { mode: 0o755 });
  assert.equal(await askShellPath(sh), '/x:/y');
  assert.equal(await askShellPath(path.join(dir, 'nope')), null);
});

test('a shell that hangs after answering is still ended', async () => {
  const dir = path.dirname(file());
  const sh = path.join(dir, 'slowsh');
  fs.writeFileSync(sh, `#!/bin/sh\necho $$ > ${dir}/pid\nprintf "__STRADO_PATH__/x__END__"\nexec sleep 30\n`, { mode: 0o755 });
  assert.equal(await askShellPath(sh, 600), '/x');
  const pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8'));
  process.kill(pid, 0); // still there
  await new Promise((r) => setTimeout(r, 900));
  assert.throws(() => process.kill(pid, 0));
});
