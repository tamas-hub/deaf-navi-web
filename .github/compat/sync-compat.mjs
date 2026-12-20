import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, ORIGIN, validateSnapshot } from './compat-snapshot.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_BYTES = 16 * 1024 * 1024;
const arguments_ = process.argv.slice(2);
if (arguments_.length !== 0 && (arguments_.length !== 1 || arguments_[0] !== '--check')) {
  throw new Error('usage: node scripts/sync-compat.mjs [--check]');
}

async function download(path) {
  try {
    const response = await fetch(new URL(path, ORIGIN), {
      headers: { 'User-Agent': 'DeafNaviLegacySync/1.0' },
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });
    if (response.status !== 200) throw new Error('HTTP ' + response.status);
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    const accepted = path.endsWith('.json')
      ? /^application\/(?:json|[\w.+-]+\+json)$/.test(mime)
      : /^(?:text\/xml|application\/(?:xml|rss\+xml))$/.test(mime);
    if (!accepted || !response.body) throw new Error('unexpected Content-Type (' + mime + ') or missing body');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('response exceeds size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    throw new Error(path + ': ' + error.message, { cause: error });
  }
}

const downloaded = new Map();
for (const path of FILES) downloaded.set(path, await download(path));

const previous = new Map();
for (const path of FILES) {
  try { previous.set(path, await readFile(join(ROOT, path))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const status = validateSnapshot(downloaded, previous);
if (arguments_[0] === '--check') {
  console.log('Validated ' + FILES.length + ' compatibility files from ' + ORIGIN +
    ' (manifest ' + status.generatedAt + ', no writes).');
} else {
  const changed = FILES.filter((path) => !downloaded.get(path).equals(previous.get(path) ?? Buffer.alloc(0)));
  if (changed.length > 0) {
    const stage = await mkdtemp(join(ROOT, '.deafnavi-sync-'));
    if (dirname(resolve(stage)) !== ROOT) throw new Error('unexpected temporary directory');
    try {
      for (const [index, path] of changed.entries()) {
        await writeFile(join(stage, String(index)), downloaded.get(path));
        await mkdir(dirname(join(ROOT, path)), { recursive: true });
      }
      for (const [index, path] of changed.entries()) await rename(join(stage, String(index)), join(ROOT, path));
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  // CI does not push unless this command and the separate verifier both succeed.
  // This checkout is not the serving directory. The remote commit is the release boundary.
  console.log('Validated ' + FILES.length + ' files; staged ' + changed.length +
    ' updates from ' + ORIGIN + ' (manifest ' + status.generatedAt + ').');
}
