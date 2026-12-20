import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = 'app/v1/';
const rich = ['domestic.json', 'world-jp.json', 'world-original.json'];
const flat = ['ios-news-v1.json', 'ios-news-v2.json', 'ios-world-jp-v1.json',
  'ios-world-jp-v2.json', 'ios-world-original-v1.json', 'ios-world-original-v2.json'];
const files = ['articles.json', 'articles-old.json', 'articles-world.json',
  'feed.xml', 'feed-world.xml', 'feed-world-original.xml', 'feed-world-en.xml',
  'sitemap.xml', 'sitemap-world.xml',
  ...['manifest.json', 'index.json', ...rich, 'world-multilingual.json', ...flat].map((name) => app + name)];
const scripts = ['sync-compat.mjs', 'verify.mjs', 'compat-snapshot.mjs'];
const support = ['index.html', '404.html', 'guide.html', 'about.html', 'otomado/index.html',
  'redirect.js', 'sw.js', 'robots.txt'];
const preload = String.raw`
import { readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
globalThis.fetch = async (value, options) => {
  const url = new URL(value);
  const name = url.pathname.replace(/^\/deaf-navi-web\//, '/').slice(1);
  appendFileSync(join(process.env.SNAPSHOT_TEST_ROOT, 'requests.log'),
    JSON.stringify([url.origin, name, options?.redirect, Boolean(options?.signal)]) + '\n');
  const fault = process.env.SNAPSHOT_TEST_KIND;
  const target = process.env.SNAPSHOT_TEST_PATH;
  if (name === target && fault === '503') return new Response('unavailable', {status:503});
  if (name === target && fault === 'timeout') throw new DOMException('fixture timed out', 'TimeoutError');
  if (name === target && fault === 'real-html-mime') {
    return new Response('<html>Maintenance</html>', {headers:{'content-type':'text/html'}});
  }
  if (name === target && fault === 'html') {
    return new Response('<html>Maintenance</html>', {headers:{'content-type':'application/json'}});
  }
  const body = readFileSync(join(process.env.SNAPSHOT_TEST_ROOT, 'next', name));
  return new Response(body, {headers:{'content-type':name.endsWith('.json')
    ? 'application/json; charset=utf-8' : 'application/xml; charset=utf-8'}});
};
`;

async function copy(rootDir, rel) {
  const dest = join(rootDir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(join(root, rel), dest);
}
const json = (v) => Buffer.from(JSON.stringify(v));
const newer = (v, hours) => new Date(Date.parse(v) + hours * 3_600_000).toISOString().replace('.000Z', 'Z');
const snapshot = async (dir) => Promise.all([...files, ...support].map(async (rel) =>
  createHash('sha256').update(await readFile(join(dir, rel))).digest('hex')));
function run(dir, kind, name, args) {
  return spawnSync(process.execPath,
    ['--import', pathToFileURL(join(dir, 'mock-upstream.mjs')).href, join(dir, '.github/compat/sync-compat.mjs'), ...args],
    { cwd: dir, encoding: 'utf8', timeout: 30_000, env: {
      ...process.env, SNAPSHOT_TEST_ROOT: dir, SNAPSHOT_TEST_KIND: kind ?? '', SNAPSHOT_TEST_PATH: name ?? '',
    } });
}
async function fixture(t, change = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), 'legacy-sync-case-'));
  assert.equal(dirname(dir), tmpdir());
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const rel of [...files, ...support, ...scripts.map(s => '.github/compat/' + s)]) {
    try { await copy(dir, rel); } catch (e) {
      if (e.code !== 'ENOENT' || !rel.endsWith('compat-snapshot.mjs')) throw e;
    }
  }
  const next = new Map(await Promise.all(files.map(async (name) => [name, await readFile(join(dir, name))])));
  for (const name of [...rich, 'world-multilingual.json', 'manifest.json', 'index.json']) {
    const v = JSON.parse(next.get(app + name));
    v.generatedAt = newer(v.generatedAt, 1);
    next.set(app + name, json(v));
  }
  change(next);
  for (const [name, data] of next) {
    const dest = join(dir, 'next', name);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data);
  }
  await writeFile(join(dir, 'mock-upstream.mjs'), preload);
  return { dir, next };
}
function verify(dir) {
  return spawnSync(process.execPath, [join(dir, '.github/compat/verify.mjs')],
    { cwd: dir, encoding: 'utf8', timeout: 30_000 });
}

test('valid replacement uses only the canonical origin and exactly the 21 legacy paths', async (t) => {
  const { dir, next } = await fixture(t);
  const result = run(dir, null, null, []);
  assert.equal(result.status, 0, result.stderr);
  const requests = (await readFile(join(dir, 'requests.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(requests.map(x => x[1]).sort(), [...files].sort());
  assert.ok(requests.every(([origin, , redirect, deadline]) =>
    origin === 'https://deafnavi.com' && redirect === 'error' && deadline), JSON.stringify(requests[0]));
  for (const name of files) assert.deepEqual(await readFile(join(dir, name)), next.get(name), name);
  assert.equal(verify(dir).status, 0);
});

test('a fully valid check-only run never writes public files', async (t) => {
  const { dir } = await fixture(t);
  const before = await snapshot(dir);
  const result = run(dir, null, null, ['--check']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await snapshot(dir), before);
});

for (const kind of ['503', 'timeout', 'real-html-mime', 'html']) {
  test(kind + ' on an updated rich feed leaves the whole previous snapshot intact', async (t) => {
    const { dir } = await fixture(t);
    const before = await snapshot(dir);
    const result = run(dir, kind, app + 'world-jp.json', []);
    assert.notEqual(result.status, 0, 'an invalid upstream response was treated as a publishable update');
    assert.match(result.stderr, /world-jp\.json/);
    assert.deepEqual(await snapshot(dir), before);
  });
}

for (const [label, modify] of [
  ['wrong schema', m => m.set(app + 'domestic.json', json({hello:'world'}))],
  ['invalid rich article', m => {
    const p = JSON.parse(m.get(app + 'world-original.json'));
    p.articles[0].topic = 7;
    m.set(app + 'world-original.json', json(p));
  }],
  ['invalid optional app-decoded field', m => {
    const p = JSON.parse(m.get(app + 'domestic.json'));
    p.display.categories[0].id = 123;
    m.set(app + 'domestic.json', json(p));
  }],
  ['invalid old flat feed', m => {
    const p = JSON.parse(m.get(app + 'ios-news-v2.json'));
    p[0].category = 'unsupported';
    m.set(app + 'ios-news-v2.json', json(p));
  }],
  ['manifest/index disagreement', m => m.set(app + 'index.json', Buffer.from(JSON.stringify(JSON.parse(m.get(app + 'index.json')), null, 2)))],
  ['one rich feed regressed despite a newer manifest', m => {
    const p = JSON.parse(m.get(app + 'world-jp.json'));
    p.generatedAt = newer(p.generatedAt, -25);
    m.set(app + 'world-jp.json', json(p));
  }],
]) {
  test(label + ' stops before writing anything', async (t) => {
    const { dir } = await fixture(t, modify);
    const before = await snapshot(dir);
    const result = run(dir, null, null, []);
    assert.notEqual(result.status, 0, 'an invalid upstream snapshot was published');
    assert.deepEqual(await snapshot(dir), before);
  });
}

test('valid newer shorter snapshot replaces previous data', async (t) => {
  const { dir, next } = await fixture(t, m => {
    const p = JSON.parse(m.get(app + 'domestic.json'));
    p.articles = p.articles.slice(0, 1);
    p.count = p.articles.length;
    m.set(app + 'domestic.json', json(p));
  });
  const result = run(dir, null, null, []);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readFile(join(dir, app + 'domestic.json')), next.get(app + 'domestic.json'));
});

test('the existing CI verifier independently rejects malformed current-app news', async (t) => {
  const { dir } = await fixture(t);
  await writeFile(join(dir, app + 'world-jp.json'), '<html>Maintenance</html>');
  const after = verify(dir);
  assert.notEqual(after.status, 0, 'post-sync verifier accepted the malformed current-app news feed');
  assert.match(after.stderr, /world-jp\.json/);
});
