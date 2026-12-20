const APP = 'app/v1/';
export const ORIGIN = 'https://deafnavi.com/';
const MANIFEST = APP + 'manifest.json';
const INDEX = APP + 'index.json';
const SCHEMA = 'deaf-navi-app-sync.v1';
const ISO_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ARTICLE_KEYS = ['id', 'title', 'summary', 'url', 'publishedAt', 'sourceName', 'sourceURL', 'category'];
const set = (value) => new Set(value.split(' '));
const LEGACY = set('all policy medical education culture sports local general');
const DOMESTIC = set('policy accessibility relay medical education technology culture sports safety event local general');
const WORLD = set('accessibility policy medical education technology culture sports safety general');
const RAW_ARTICLES = ['articles.json', 'articles-old.json', 'articles-world.json'];
const RSS = ['feed.xml', 'feed-world.xml', 'feed-world-original.xml', 'feed-world-en.xml'];
const SITEMAPS = ['sitemap.xml', 'sitemap-world.xml'];
const RICH = {
  'domestic.json': ['deaf-navi-domestic', 'ja-JP'],
  'world-jp.json': ['deaf-navi-world-jp', 'ja-JP', 'jp'],
  'world-original.json': ['deaf-navi-world-original', 'und', 'original'],
  'world-multilingual.json': ['deaf-navi-world-multilingual', 'ja-JP', 'multilingual'],
};
const FLAT = {
  'ios-news-v1.json': LEGACY,
  'ios-news-v2.json': DOMESTIC,
  'ios-world-jp-v1.json': LEGACY,
  'ios-world-jp-v2.json': WORLD,
  'ios-world-original-v1.json': LEGACY,
  'ios-world-original-v2.json': WORLD,
};
export const FILES = Object.freeze([
  ...RAW_ARTICLES, ...RSS, ...SITEMAPS, MANIFEST, INDEX,
  ...[...Object.keys(RICH), ...Object.keys(FLAT)].map((name) => APP + name),
]);

const endpoints = {
  events: 'app/v1/events.json',
  directory: 'connect/sign-cafe/app-v1.json',
  info: 'app/v1/info.json',
  domestic: 'app/v1/domestic.json',
  worldJp: 'app/v1/world-jp.json',
  worldOriginal: 'app/v1/world-original.json',
  worldMultilingual: 'app/v1/world-multilingual.json',
};
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const present = (v) => typeof v === 'string' && v.trim() !== '';
const seconds = (v) => typeof v === 'string' && ISO_SECONDS.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().replace('.000Z', 'Z') === v;

function requireValue(ok, path, description) {
  if (!ok) throw new Error(path + ': ' + description);
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseJson(bytes, path) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(path + ': invalid JSON');
  }
}

function expectArticles(payload, path) {
  requireValue(object(payload) && Array.isArray(payload.articles), path, 'missing articles array');
  requireValue(payload.count === payload.articles.length, path, 'count does not match articles');
  return payload.articles;
}

function verifyManifest(manifest) {
  requireValue(object(manifest) && manifest.schemaVersion === SCHEMA &&
    manifest.siteUrl === ORIGIN && manifest.appBaseUrl === ORIGIN + APP &&
    seconds(manifest.generatedAt), MANIFEST, 'unexpected manifest version, timestamp or origin');
  for (const [name, path] of Object.entries(endpoints)) {
    requireValue(manifest.endpoints?.[name]?.url === ORIGIN + path,
      MANIFEST, 'missing or unexpected endpoint: ' + name);
  }
  for (const [key, raw, flat] of [
    ['domestic', 'articles.json', 'ios-news'],
    ['worldJp', 'articles-world.json', 'ios-world-jp'],
    ['worldOriginal', 'articles-world.json', 'ios-world-original'],
    ['worldMultilingual', 'articles-world.json'],
  ]) {
    const entry = manifest.endpoints[key];
    requireValue(entry.rawJsonUrl === ORIGIN + raw, MANIFEST, 'unexpected raw endpoint: ' + key);
    if (flat) {
      requireValue(entry.iosCompatibleUrl === ORIGIN + APP + flat + '-v2.json' &&
        entry.legacyIosCompatibleUrl === ORIGIN + APP + flat + '-v1.json',
        MANIFEST, 'unexpected compatibility endpoint: ' + key);
    }
  }
}

const optionalType = (v, predicate) => v == null || predicate(v);

function verifyRich(payload, path, [feedId, language, mode]) {
  requireValue(object(payload) && payload.schemaVersion === SCHEMA &&
    payload.feedId === feedId && payload.language === language &&
    (!mode || payload.mode === mode) && seconds(payload.generatedAt), path, 'unexpected rich feed metadata');
  const items = expectArticles(payload, path);
  if (!mode) {
    requireValue(object(payload.refresh) &&
      optionalType(payload.refresh.recommendedTtlSeconds, Number.isFinite), path, 'invalid refresh configuration');
    const display = payload.display;
    requireValue(object(display) && Array.isArray(display.categories) && display.categories.every((category) =>
      object(category) && present(category.id) && optionalType(category.label, (v) => typeof v === 'string') &&
      optionalType(category.excludedFromAll, (v) => typeof v === 'boolean')) &&
      optionalType(display.excludedFromAll, (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')),
    path, 'invalid category configuration');
  }
  for (const [index, article] of items.entries()) {
    const where = path + '[' + index + ']';
    requireValue(object(article) && isHttpUrl(article.url) && present(article.title) &&
      present(article.sourceName) && seconds(article.publishedAt) &&
      optionalType(article.summary, (v) => typeof v === 'string') &&
      optionalType(article.thumbnailURL, isHttpUrl) && optionalType(article.stableId, present),
    where, 'invalid common article fields');
    if (!mode) {
      requireValue(DOMESTIC.has(article.category) && article.id === article.url &&
        isHttpUrl(article.sourceURL) && article.sourceURL === article.sourceUrl &&
        optionalType(article.topicRank, Number.isInteger) &&
        ['topicId', 'newsContext', 'contextLabel', 'categoryLabel', 'sourceTier', 'discoveryMethod', 'region', 'prefecture']
          .every((key) => optionalType(article[key], (v) => typeof v === 'string')),
      where, 'invalid domestic article fields');
    } else {
      requireValue(present(article.topic) && optionalType(article.sourceUrl, isHttpUrl) &&
        optionalType(article.region, (v) => typeof v === 'string'), where, 'invalid world article fields');
      const localized = mode === 'jp' ? object(article.original) && object(article.translation)
        : mode === 'original' ? object(article.translated)
        : object(article.localized?.ja) && object(article.localized?.original);
      requireValue(localized, where, 'missing world localization fields');
    }
  }
  return items.length;
}

function verifyFlat(items, path, categories) {
  requireValue(Array.isArray(items) && items.length !== 0, path, 'missing or empty iOS compatibility feed');
  for (const [index, article] of items.entries()) {
    const where = path + '[' + index + ']';
    requireValue(object(article) && Object.keys(article).join('\0') === ARTICLE_KEYS.join('\0'),
      where, 'unexpected article keys');
    requireValue(isHttpUrl(article.url) && article.id === article.url && present(article.title) &&
      typeof article.summary === 'string' && present(article.sourceName) && isHttpUrl(article.sourceURL) &&
      seconds(article.publishedAt) && categories.has(article.category), where, 'invalid iOS article fields');
  }
  return items.length;
}

function verifyXml(bytes, path, tag) {
  const body = bytes.toString('utf8').trim().replace(/^<\?xml[^?]*\?>\s*/i, '');
  requireValue(new RegExp('^<' + tag + '(\\s|>)').test(body) && body.endsWith('</' + tag + '>'),
    path, 'unexpected XML document root');
}

export function validateSnapshot(snapshot, previous = new Map()) {
  for (const path of FILES) {
    requireValue(Buffer.isBuffer(snapshot.get(path)) && snapshot.get(path).length > 0,
      path, 'missing or empty compatibility file');
  }
  requireValue(snapshot.get(MANIFEST).equals(snapshot.get(INDEX)), INDEX, 'must be byte-identical to manifest.json');
  const manifest = parseJson(snapshot.get(MANIFEST), MANIFEST);
  verifyManifest(manifest);
  const times = new Map([[MANIFEST, manifest.generatedAt]]);
  const counts = {};
  for (const [name, metadata] of Object.entries(RICH)) {
    const path = APP + name;
    const payload = parseJson(snapshot.get(path), path);
    counts[name] = verifyRich(payload, path, metadata);
    times.set(path, payload.generatedAt);
  }
  for (const [name, categories] of Object.entries(FLAT)) {
    const path = APP + name;
    counts[name] = verifyFlat(parseJson(snapshot.get(path), path), path, categories);
  }
  for (const path of RAW_ARTICLES) {
    const payload = parseJson(snapshot.get(path), path);
    expectArticles(payload, path);
    requireValue(typeof payload.generatedAt === 'string' && Number.isFinite(Date.parse(payload.generatedAt)),
      path, 'invalid generation timestamp');
    times.set(path, payload.generatedAt);
  }
  for (const path of RSS) verifyXml(snapshot.get(path), path, 'rss');
  for (const path of SITEMAPS) verifyXml(snapshot.get(path), path, 'urlset');
  for (const [path, current] of times) {
    let old;
    try { old = JSON.parse(previous.get(path)?.toString('utf8'))?.generatedAt; } catch { /* permit repair of invalid old bytes */ }
    requireValue(typeof old !== 'string' || !Number.isFinite(Date.parse(old)) || Date.parse(current) >= Date.parse(old),
      path, 'generation timestamp regressed (' + current + ' < ' + old + ')');
  }
  return { counts, generatedAt: manifest.generatedAt };
}
