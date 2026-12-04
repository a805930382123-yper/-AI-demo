import { mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = realpathSync(join(root, 'dist'));
const builtIndex = join(dist, 'index.html');
const { values } = parseArgs({ options: { output: { type: 'string' } } });
const output = values.output ? resolve(values.output) : join(root, '悦合集门店AI经营助手-分享版.html');
if (output === builtIndex) throw new Error('分享版输出路径不能覆盖生产入口。');

const buildOrigin = 'https://share-build.invalid';
const htmlUrl = new URL('/index.html', buildOrigin);
const mimeTypes = new Map(Object.entries({
  '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
}));

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(join(directory, entry.name)) : entry.isFile() ? [join(directory, entry.name)] : []);
}

function attributePattern(name) {
  return new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\x60]+))`, 'i');
}

function attribute(tag, name) {
  const found = attributePattern(name).exec(tag);
  return found?.[2] ?? found?.[3] ?? found?.[4];
}

function isEmbedded(reference) {
  return /^data:/i.test(reference) || reference.startsWith('#');
}

function findAsset(reference, base = htmlUrl) {
  const url = new URL(reference, base);
  if (url.origin !== buildOrigin) throw new Error(`分享版不能加载外部资源 ${reference}。`);
  const path = realpathSync(resolve(dist, `.${decodeURIComponent(url.pathname)}`));
  if (!path.startsWith(dist + sep)) throw new Error(`资源不在生产目录内 ${reference}。`);
  return { path, url };
}

function dataUri(bytes, mime) {
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

const embeddedFiles = new Map();
function embedAsset(path) {
  const known = embeddedFiles.get(path);
  if (known) return known;
  const mime = mimeTypes.get(extname(path).toLowerCase());
  if (!mime) throw new Error(`未识别的静态资源类型 ${relative(dist, path)}。`);
  const value = dataUri(readFileSync(path), mime);
  embeddedFiles.set(path, value);
  return value;
}

function inlineCss(path, url) {
  const source = readFileSync(path, 'utf8');
  if (/@import\s/i.test(source)) throw new Error('生产 CSS 仍有独立导入，无法生成完整分享版。');
  const css = source.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi, (match, double, single, bare) => {
    const reference = double ?? single ?? bare;
    if (isEmbedded(reference)) return match;
    const asset = findAsset(reference, url);
    return `url("${embedAsset(asset.path)}${asset.url.hash}")`;
  });
  return /<\/style[\s/>]/i.test(css)
    ? `<link rel="stylesheet" href="${dataUri(Buffer.from(css), 'text/css')}">`
    : `<style>\n${css}\n</style>`;
}

function inlineScript(path, assets) {
  let source = readFileSync(path, 'utf8');
  for (const asset of assets) {
    const pathname = '/' + relative(dist, asset).split(sep).join('/');
    const child = './' + relative(dirname(path), asset).split(sep).join('/');
    for (const reference of [pathname, encodeURI(pathname), child]) {
      if (!source.includes(`"${reference}"`) && !source.includes(`'${reference}'`)) continue;
      const url = embedAsset(asset);
      source = source.replaceAll(`"${reference}"`, `"${url}"`).replaceAll(`'${reference}'`, `'${url}'`);
    }
  }
  if (/<\/script[\s/>]|<!--/i.test(source)) {
    return `<script type="module" src="${dataUri(Buffer.from(source), 'text/javascript')}"></script>`;
  }
  return `<script type="module">\n${source}\n</script>`;
}

const productionFiles = filesUnder(dist);
const assets = productionFiles.filter(path => mimeTypes.has(extname(path).toLowerCase()));
const entryScripts = new Set();
const generatedBlocks = [];
const styles = new Set();
const stash = element => `<!-- SHARE_BLOCK_${generatedBlocks.push(element) - 1} -->`;

const index = readFileSync(builtIndex, 'utf8')
  .replace(/<script\b[^>]*>\s*<\/script\s*>/gi, tag => {
    const reference = attribute(tag, 'src');
    if (!reference) return tag;
    const { path } = findAsset(reference);
    if (attribute(tag, 'type') !== 'module' || !path.endsWith('.js')) throw new Error('找不到相应的 Vite 模块入口。');
    entryScripts.add(path);
    return stash(inlineScript(path, assets));
  })
  .replace(/<link\b[^>]*>/gi, tag => {
    const rel = attribute(tag, 'rel');
    const href = attribute(tag, 'href');
    if (!href || isEmbedded(href)) return tag;
    if (rel === 'modulepreload') {
      findAsset(href);
      return '';
    }
    const { path, url } = findAsset(href);
    if (rel === 'stylesheet') {
      styles.add(path);
      return stash(inlineCss(path, url));
    }
    return tag.replace(attributePattern('href'), `$1"${embedAsset(path)}"`);
  })
  .replace(/<(?:img|source|audio|video)\b[^>]*>/gi, tag => {
    if (attribute(tag, 'srcset')) throw new Error('分享版需要先由 Vite 内联 srcset 资源。');
    return ['src', 'poster'].reduce((result, attr) => {
      const value = attribute(result, attr);
      return value && !isEmbedded(value)
        ? result.replace(attributePattern(attr), `$1"${embedAsset(findAsset(value).path)}"`)
        : result;
    }, tag);
  });

if (!entryScripts.size || !styles.size || !index.includes('id="root"')) throw new Error('生产目录缺少新版应用入口。');
if (productionFiles.some(path => /\.(m?js|css)$/i.test(path) && !entryScripts.has(path) && !styles.has(path))) {
  throw new Error('生产构建含独立脚本或样式分片，无法保证分享版脱离 dist 运行。');
}
if (assets.some(path => !embeddedFiles.has(path))) {
  const missing = assets.filter(path => !embeddedFiles.has(path)).map(path => relative(dist, path));
  throw new Error(`生产资源未能内联 ${missing.join('、')}。`);
}

const generated = index.replace(/<!-- SHARE_BLOCK_(\d+) -->/g, (_, id) => generatedBlocks[Number(id)])
  .replace(/<!doctype html>/i, '<!doctype html>\n<!-- 由新版 Vite 生产构建生成 -->');
const saveDirectory = mkdtempSync(join(dirname(output), '.share-build-'));
try {
  const temporaryFile = join(saveDirectory, 'share.html');
  writeFileSync(temporaryFile, generated);
  renameSync(temporaryFile, output);
} finally {
  rmSync(saveDirectory, { recursive: true, force: true });
}
console.log(`已生成 ${output}（${Buffer.byteLength(generated)} 字节）`);
