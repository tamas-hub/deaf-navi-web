import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, ORIGIN, validateSnapshot } from './compat-snapshot.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const snapshot = new Map(await Promise.all(FILES.map(async (path) => [path, await readFile(join(ROOT, path))])));
const status = validateSnapshot(snapshot);
const redirectFiles = ['index.html', '404.html', 'guide.html', 'about.html', 'otomado/index.html',
  'redirect.js', 'sw.js', 'robots.txt'];
const redirects = new Map(await Promise.all(redirectFiles.map(async (path) => {
  const body = await readFile(join(ROOT, path), 'utf8');
  if (!body.trim()) throw new Error(path + ': redirect asset is empty');
  return [path, body];
})));
if (!redirects.get('index.html').includes(ORIGIN) || !redirects.get('index.html').includes('redirect.js')) {
  throw new Error('root redirect is invalid');
}
if (!redirects.get('guide.html').includes(ORIGIN + 'guide.html')) throw new Error('guide redirect is invalid');
if (!redirects.get('redirect.js').includes('location.replace(target)')) throw new Error('redirect script is invalid');
console.log('Legacy verification passed (' + FILES.length + ' compatibility files, manifest ' +
  status.generatedAt + '): ' + JSON.stringify(status.counts));
