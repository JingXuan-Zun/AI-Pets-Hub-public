import { strToU8, zipSync } from 'fflate';
import { normalizePluginManifest, readFrontMatter, toId } from '../../electron/pluginManifestRules.cjs';

// DeepSeek Harness (dsh) plugins in our plugin market (2026-11-21, user: "what plugins it has, we
// can see and install too"). dsh plugins are npm packages with a `dsh` field; most are Cordis
// code that only runs inside dsh, but many carry SKILL.md skills we can install as our own skill
// plugins. There is no official dsh registry: the catalog is built from npm (keyword dsh-plugin,
// most popular first) and refreshed bit by bit by the scheduled job (15 packages per run keeps
// each run under the free plan's 50 outside requests). Only installable packages are listed. Packages are read through jsDelivr.
//
//   GET /dsh/plugins                          the catalog (kind: skills / skills-partial / dsh-only)
//   GET /dsh/plugins/<name>                   one package's skills (name + description), cached
//   GET /dsh/skills/<name>/<index>/package    that skill as our plugin zip: { sha256, size, url }
//   GET /dsh/zips/<key>.zip                   the zip, as built and stored
//
// Only packages in the catalog are read, only text files of a skill folder are packed (no
// scripts), and every zip is checked by the app against the sha256 it was given.

// 2026-11-21 (user): show only what can be installed, and find more of them. Most dsh packages
// run only inside dsh, so the pass scans the top 3000 and keeps the installable ones; the job
// runs every minute (15 packages per run), so a pass takes about 3.3 hours.
export const DSH_LIMITS = {
  scanSize: 3000,
  catalogSize: 1000,
  perRun: 15,
  refreshAfterMs: 20 * 60 * 60 * 1000,
  skillsListed: 40,
  filesPerSkill: 40,
  bytesPerSkill: 1_500_000,
};

const NPM = 'https://registry.npmjs.org';
const JSDELIVR_DATA = 'https://data.jsdelivr.com/v1/packages/npm';
const JSDELIVR_CDN = 'https://cdn.jsdelivr.net/npm';
const CATALOG_KEY = 'dsh/catalog.json';
const NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;
// Only what a skill reads; programs and scripts in a skill folder are left out.
const TEXT_FILE = /\.(?:md|markdown|txt|json|ya?ml|csv|tsv|html?|css|svg)$/iu;
const SKILL_LOADER = '@deepseek-ai/dsh-skill-filesystem';

export function isDshPackageName(name) {
  return typeof name === 'string' && name.length <= 214 && NAME_PATTERN.test(name);
}

/** Files of a jsDelivr listing, flattened to paths. */
export function flattenListing(files, prefix = '') {
  return (Array.isArray(files) ? files : []).flatMap((file) => (file.type === 'directory'
    ? flattenListing(file.files, `${prefix}${file.name}/`)
    : [{ path: `${prefix}${file.name}`, size: Number(file.size) || 0 }]));
}

/** Folders holding a SKILL.md (outside node_modules and tests), in a stable order. */
export function skillFolders(paths) {
  return [...new Set(paths
    .filter((path) => /(^|\/)SKILL\.md$/iu.test(path) && !/(^|\/)(node_modules|test|tests|__tests__|fixtures)\//iu.test(path))
    .map((path) => path.replace(/\/?SKILL\.md$/iu, '')))].sort();
}

/** The plugin rows a dsh bundle patch inserts (`name:` lines under `insert:`). */
export function patchPluginNames(patchText) {
  return [...String(patchText ?? '').matchAll(/^\s*(?:-\s*)?name:\s*['"]?([^'"\s#]+)['"]?/gmu)].map((match) => match[1]);
}

/**
 * skills: only dsh's standard skill loader → the skills stand alone; skills-partial: the
 * package has skills but also its own code (its tools or pages will be missing here);
 * dsh-only: no skills, only runs inside dsh.
 */
export function classifyDshPackage({ paths, patchText }) {
  const skills = skillFolders(paths);
  if (!skills.length) return { kind: 'dsh-only', skills };
  const rows = patchPluginNames(patchText);
  return { kind: rows.length && rows.every((name) => name === SKILL_LOADER) ? 'skills' : 'skills-partial', skills };
}

async function getJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

async function getText(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${response.status}`);
  return response.text();
}

async function readCatalog(env) {
  const object = await env.PLUGINS.get(CATALOG_KEY);
  if (!object) return { items: [], queue: [], scanned: 0, startedAt: 0, total: 0, updatedAt: null };
  const catalog = await object.json();
  return {
    items: Array.isArray(catalog.items) ? catalog.items : [],
    queue: Array.isArray(catalog.queue) ? catalog.queue : [],
    scanned: Number(catalog.scanned) || 0,
    startedAt: Number(catalog.startedAt) || 0,
    total: Number(catalog.total) || 0,
    updatedAt: catalog.updatedAt ?? null,
  };
}

async function writeCatalog(env, catalog) {
  await env.PLUGINS.put(CATALOG_KEY, JSON.stringify(catalog), { httpMetadata: { contentType: 'application/json' } });
}

/** The most popular npm packages tagged dsh-plugin, as {name, version, description, downloads}. */
async function searchDshPackages(fetchImpl, size) {
  const found = [];
  for (let from = 0; from < size; from += 250) {
    const page = await getJson(fetchImpl, `${NPM}/-/v1/search?text=keywords:dsh-plugin&popularity=1.0&quality=0.0&maintenance=0.0&size=${Math.min(250, size - from)}&from=${from}`);
    for (const object of page.objects ?? []) {
      const pkg = object.package ?? {};
      if (!isDshPackageName(pkg.name)) continue;
      found.push({ description: String(pkg.description ?? '').slice(0, 300), downloads: Number(object.downloads?.monthly) || 0, name: pkg.name, npm: `https://www.npmjs.com/package/${pkg.name}`, version: String(pkg.version ?? '') });
    }
    if ((page.objects ?? []).length < 250) break;
  }
  return found;
}

/** Reads and classifies one package (2–3 outside requests). Null when it is not a dsh plugin. */
export async function describeDshPackage(fetchImpl, entry) {
  const meta = await getJson(fetchImpl, `${NPM}/${entry.name.replace('/', '%2f')}/${encodeURIComponent(entry.version)}`);
  if (!meta || typeof meta.dsh !== 'object') return null;
  const listing = await getJson(fetchImpl, `${JSDELIVR_DATA}/${entry.name}@${entry.version}`);
  const files = flattenListing(listing.files);
  const paths = files.map((file) => file.path);
  const patchPath = typeof meta.dsh?.bundle?.patch === 'string' ? meta.dsh.bundle.patch.replace(/^\.\//u, '') : '';
  const patchText = skillFolders(paths).length && patchPath ? await getText(fetchImpl, `${JSDELIVR_CDN}/${entry.name}@${entry.version}/${patchPath}`).catch(() => '') : '';
  const { kind, skills } = classifyDshPackage({ paths, patchText });
  return {
    ...entry,
    homepage: typeof meta.homepage === 'string' ? meta.homepage.slice(0, 300) : '',
    keywords: Array.isArray(meta.keywords) ? meta.keywords.filter((word) => typeof word === 'string').slice(0, 12) : [],
    kind,
    skillCount: skills.length,
  };
}

/**
 * One step of the scheduled refresh: start a new pass (npm search) when the last one is done and
 * old enough, else describe the next few packages of the queue.
 */
export async function refreshDshCatalog(env, { fetchImpl = fetch, now = Date.now(), limits = DSH_LIMITS } = {}) {
  const catalog = await readCatalog(env);
  if (!catalog.queue.length) {
    if (catalog.startedAt && now - catalog.startedAt < limits.refreshAfterMs) return { idle: true };
    const queue = await searchDshPackages(fetchImpl, limits.scanSize);
    // A new pass: the installable ones found last time stay listed until they are checked again.
    await writeCatalog(env, { ...catalog, queue, scanned: 0, startedAt: now, total: queue.length });
    return { queued: queue.length };
  }
  const batch = catalog.queue.slice(0, limits.perRun);
  const described = [];
  for (const entry of batch) {
    try {
      const item = await describeDshPackage(fetchImpl, entry);
      // Only what can be installed is listed (dsh-only packages are counted as checked, not shown).
      if (item && item.kind !== 'dsh-only') described.push(item);
    } catch { /* skipped this pass; tried again next pass */ }
  }
  const names = new Set(batch.map((entry) => entry.name));
  const items = [...catalog.items.filter((item) => !names.has(item.name)), ...described]
    .sort((a, b) => b.downloads - a.downloads).slice(0, limits.catalogSize);
  await writeCatalog(env, { items, queue: catalog.queue.slice(batch.length), scanned: catalog.scanned + batch.length, startedAt: catalog.startedAt, total: catalog.total, updatedAt: new Date(now).toISOString() });
  return { described: described.length, left: catalog.queue.length - batch.length };
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);
}

/** One package's skills (name + description from each SKILL.md), cached per version. */
async function packageDetail(env, fetchImpl, item, limits) {
  const key = `dsh/detail/${toId(item.name)}@${toId(item.version)}.json`;
  const cached = await env.PLUGINS.get(key);
  if (cached) return cached.json();
  const listing = await getJson(fetchImpl, `${JSDELIVR_DATA}/${item.name}@${item.version}`);
  const files = flattenListing(listing.files);
  const folders = skillFolders(files.map((file) => file.path)).slice(0, limits.skillsListed);
  const skills = [];
  for (const [index, folder] of folders.entries()) {
    const skillPath = folder ? `${folder}/SKILL.md` : 'SKILL.md';
    const markdown = await getText(fetchImpl, `${JSDELIVR_CDN}/${item.name}@${item.version}/${skillPath}`).catch(() => '');
    const front = readFrontMatter(markdown);
    const inFolder = files.filter((file) => (folder ? file.path.startsWith(`${folder}/`) : !file.path.includes('/')) && TEXT_FILE.test(file.path));
    // SKILL.md first (without it nothing installs), then the smallest files, so the cap keeps the most.
    const isSkillFile = (file) => file.path === skillPath;
    inFolder.sort((x, y) => Number(isSkillFile(y)) - Number(isSkillFile(x)) || x.size - y.size);
    skills.push({
      description: cleanText(front.description, 300) || cleanText(markdown.replace(/^---[\s\S]*?---/u, ''), 160),
      files: inFolder.slice(0, limits.filesPerSkill).map((file) => ({ path: file.path, size: file.size })),
      folder,
      index,
      name: cleanText(front.name || front.title || folder.split('/').pop() || item.name, 60),
    });
  }
  const detail = { kind: item.kind, name: item.name, skills, totalSkills: item.skillCount, version: item.version };
  await env.PLUGINS.put(key, JSON.stringify(detail), { httpMetadata: { contentType: 'application/json' } });
  return detail;
}

/** Builds (once per version) one skill as our plugin zip and returns where it is and its checksum. */
async function skillPackage(env, fetchImpl, item, detail, skill, limits, sha256Hex) {
  const id = toId(`dsh-${item.name.replace(/^@/u, '').replace('/', '-')}-${skill.name}`).slice(0, 63).replace(/[-._]+$/u, '');
  const zipKey = `${id}@${toId(item.version)}`;
  const metaKey = `dsh/zips/${zipKey}.json`;
  const existing = await env.PLUGINS.get(metaKey);
  if (existing) return existing.json();
  const entries = {};
  let total = 0;
  for (const file of skill.files) {
    if (total + file.size > limits.bytesPerSkill) break;
    const bytes = new Uint8Array(await (await fetchImpl(`${JSDELIVR_CDN}/${item.name}@${item.version}/${file.path}`)).arrayBuffer());
    const relative = skill.folder ? file.path.slice(skill.folder.length + 1) : file.path;
    entries[`${id}/${relative}`] = bytes;
    total += bytes.byteLength;
  }
  const { manifest, error } = normalizePluginManifest({
    author: `DeepSeek Harness 插件 ${item.name}`,
    description: skill.description || item.description || skill.name,
    homepage: item.npm,
    id,
    kind: 'skill',
    name: skill.name,
    permissions: ['read-instructions'],
    // Partial packages: the skill may mention tools or pages that only exist inside dsh.
    troubleshooting: item.kind === 'skills-partial' ? ['这个技能原本属于一个 DeepSeek Harness 插件，里面提到的专用工具或页面在这里没有；只用得上它的说明和方法。'] : [],
    useWhen: skill.description,
    version: item.version,
  });
  if (!manifest) throw new Error(error);
  entries[`${id}/plugin.json`] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`);
  const zip = zipSync(entries, { level: 9 });
  const sha256 = await sha256Hex(zip);
  await env.PLUGINS.put(`dsh/zips/${zipKey}.zip`, zip, { httpMetadata: { contentType: 'application/zip' } });
  const result = { id, name: skill.name, sha256, size: zip.byteLength, url: `/dsh/zips/${encodeURIComponent(zipKey)}.zip` };
  await env.PLUGINS.put(metaKey, JSON.stringify(result), { httpMetadata: { contentType: 'application/json' } });
  return result;
}

/** The /dsh/* routes, or null for any other path. */
export async function routeDsh(request, env, now, helpers, { fetchImpl = fetch, limits = DSH_LIMITS } = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith('/dsh/')) return null;
  const { MarketError, enforceQuota, json, requireConfig, sha256Hex, PUBLIC_HEADERS } = helpers;
  if (request.method !== 'GET') throw new MarketError(405, 'method-not-allowed');
  requireConfig(env, false);
  if (path === '/dsh/plugins') {
    await enforceQuota(request, env, 'read', now);
    const { items, updatedAt, queue, scanned, total } = await readCatalog(env);
    return json({ items: items.filter((item) => item.kind !== 'dsh-only'), refreshing: queue.length > 0, scanned, total, updatedAt }, 200, 'public, max-age=300');
  }
  const zip = /^\/dsh\/zips\/([a-z0-9][a-z0-9._@-]{1,120})\.zip$/u.exec(decodeURIComponent(path));
  if (zip) {
    await enforceQuota(request, env, 'download', now);
    const object = await env.PLUGINS.get(`dsh/zips/${zip[1]}.zip`);
    if (!object) throw new MarketError(404, 'not-found');
    return new Response(object.body, { headers: { ...PUBLIC_HEADERS, 'Cache-Control': 'public, max-age=86400, immutable', 'Content-Type': 'application/zip' } });
  }
  const detailMatch = /^\/dsh\/plugins\/(.+)$/u.exec(path);
  const skillMatch = /^\/dsh\/skills\/(.+)\/([0-9]{1,3})\/package$/u.exec(path);
  const name = decodeURIComponent((skillMatch ?? detailMatch)?.[1] ?? '');
  if (!isDshPackageName(name)) throw new MarketError(404, 'not-found');
  const { items } = await readCatalog(env);
  const item = items.find((entry) => entry.name === name);
  if (!item) throw new MarketError(404, 'not-in-catalog');
  if (item.kind === 'dsh-only') throw new MarketError(409, 'needs-dsh');
  await enforceQuota(request, env, skillMatch ? 'download' : 'read', now);
  const detail = await packageDetail(env, fetchImpl, item, limits);
  if (!skillMatch) return json(detail, 200, 'public, max-age=3600');
  const skill = detail.skills.find((entry) => entry.index === Number(skillMatch[2]));
  if (!skill) throw new MarketError(404, 'no-such-skill');
  return json(await skillPackage(env, fetchImpl, item, detail, skill, limits, sha256Hex), 200, 'public, max-age=3600');
}
