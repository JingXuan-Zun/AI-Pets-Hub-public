// A character studies a DeepSeek Harness plugin before making our own version of it
// (2026-11-21): find it on npm by words, then read what it is — the package description, its
// README, the files it has, and the opening of its main code. Read-only, straight from npm and
// jsDelivr (works without our plugin market).

const NPM = 'https://registry.npmjs.org';
const JSDELIVR_DATA = 'https://data.jsdelivr.com/v1/packages/npm';
const JSDELIVR_CDN = 'https://cdn.jsdelivr.net/npm';
const NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;
const CODE_FILE = /\.(?:m?js|cjs|ts|tsx|jsx|py|json|ya?ml|md)$/iu;
const LIMITS = { files: 80, readme: 8000, code: 9000, codeFiles: 3 };

async function getJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function getText(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

function flatten(files, prefix = '') {
  return (Array.isArray(files) ? files : []).flatMap((file) => (file.type === 'directory'
    ? flatten(file.files, `${prefix}${file.name}/`)
    : [{ path: `${prefix}${file.name}`, size: Number(file.size) || 0 }]));
}

/** Up to 10 dsh plugins on npm matching the words, most downloaded first. */
async function searchDsh(query, fetchImpl = globalThis.fetch) {
  const words = String(query ?? '').trim().slice(0, 80);
  try {
    const page = await getJson(fetchImpl, `${NPM}/-/v1/search?text=${encodeURIComponent(`keywords:dsh-plugin ${words}`)}&size=10&popularity=0.6&quality=0.2&maintenance=0.2`);
    return {
      ok: true,
      results: (page.objects ?? []).map((object) => ({
        description: String(object.package?.description ?? '').slice(0, 200),
        downloads: Number(object.downloads?.monthly) || 0,
        name: String(object.package?.name ?? ''),
      })).filter((item) => NAME_PATTERN.test(item.name)),
    };
  } catch (error) {
    return { error: `连不上 npm：${error?.message || error}`, ok: false };
  }
}

function mainFiles(meta, paths) {
  const declared = [meta.dsh?.entry, meta.dsh?.main, meta.module, meta.main, typeof meta.exports === 'string' ? meta.exports : meta.exports?.['.']?.import ?? meta.exports?.['.']?.default ?? meta.exports?.['.']]
    .filter((item) => typeof item === 'string').map((item) => item.replace(/^\.\//u, ''));
  const guesses = paths.filter((item) => /^(src\/)?(index|plugin|main)\.(m?js|cjs|ts)$/u.test(item) || /(^|\/)(tools?|prompts?)\.(m?js|ts|json|md)$/u.test(item));
  return [...new Set([...declared, ...guesses])].filter((item) => paths.includes(item)).slice(0, LIMITS.codeFiles);
}

/** What the plugin is and does, for the character to rebuild it our way. */
async function studyDsh(name, fetchImpl = globalThis.fetch) {
  const packageName = String(name ?? '').trim();
  if (!NAME_PATTERN.test(packageName)) return { error: '这不是 npm 包名（例如 dsh-weather 或 @作者/dsh-xxx）。', ok: false };
  let meta;
  try {
    meta = await getJson(fetchImpl, `${NPM}/${packageName.replace('/', '%2f')}/latest`);
  } catch (error) {
    return { error: String(error?.message) === '404' ? `npm 上没有 ${packageName}。` : `连不上 npm：${error?.message || error}`, ok: false };
  }
  const version = String(meta.version ?? 'latest');
  let paths = [];
  try {
    paths = flatten((await getJson(fetchImpl, `${JSDELIVR_DATA}/${packageName}@${version}`)).files)
      .map((file) => file.path).filter((item) => !/(^|\/)(node_modules|test|tests|__tests__|dist\/.*\.map)\//u.test(item));
  } catch { /* the file list is a bonus */ }
  const readFile = (file, max) => getText(fetchImpl, `${JSDELIVR_CDN}/${packageName}@${version}/${file}`).then((text) => text.slice(0, max)).catch(() => '');
  const readmeFile = paths.find((item) => /^readme(\.md)?$/iu.test(item));
  const readme = readmeFile ? await readFile(readmeFile, LIMITS.readme) : String(meta.readme ?? '').slice(0, LIMITS.readme);
  const code = [];
  for (const file of mainFiles(meta, paths)) {
    const text = await readFile(file, LIMITS.code);
    if (text) code.push({ file, text });
  }
  const skillFiles = paths.filter((item) => /(^|\/)SKILL\.md$/iu.test(item));
  return {
    code,
    description: String(meta.description ?? '').slice(0, 300),
    dsh: meta.dsh && typeof meta.dsh === 'object' ? JSON.stringify(meta.dsh).slice(0, 800) : '',
    files: paths.filter((item) => CODE_FILE.test(item)).slice(0, LIMITS.files),
    homepage: typeof meta.homepage === 'string' ? meta.homepage.slice(0, 300) : '',
    keywords: Array.isArray(meta.keywords) ? meta.keywords.slice(0, 12) : [],
    license: typeof meta.license === 'string' ? meta.license.slice(0, 60) : '',
    name: packageName,
    npm: `https://www.npmjs.com/package/${packageName}`,
    ok: true,
    readme,
    skillFiles: skillFiles.slice(0, 20),
    version,
  };
}

module.exports = { searchDsh, studyDsh };
