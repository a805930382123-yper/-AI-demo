import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const shareFile = new URL('../悦合集门店AI经营助手-分享版.html', import.meta.url);
const { output } = await build({
  root,
  base: './',
  build: {
    write: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const page = output.find(file => file.fileName === 'index.html');
const script = output.find(file => file.type === 'chunk' && file.isEntry);
const styles = output.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
if (output.length !== 3 || !page || !script || !styles) {
  throw new Error('Expected one HTML page, one JavaScript entry and one stylesheet.');
}

const scriptTag = `<script type="module" crossorigin src="./${script.fileName}"></script>`;
const stylesTag = `<link rel="stylesheet" crossorigin href="./${styles.fileName}">`;
const html = String(page.source);
if (!html.includes(scriptTag) || !html.includes(stylesTag)) {
  throw new Error('Vite output did not contain the expected script and stylesheet tags.');
}

const css = String(styles.source);
if (/<\/script\b/i.test(script.code) || /<\/style\b/i.test(css)) {
  throw new Error('A closing HTML tag in the bundle prevents direct inlining.');
}

const standalone = html
  .replace('<!doctype html>', '<!doctype html>\n<!-- 由 node scripts/build-share.mjs 从当前源码生成。 -->')
  .replace(scriptTag, () => `<script type="module">${script.code}</script>`)
  .replace(stylesTag, () => `<style>${css}</style>`);
await writeFile(shareFile, standalone);
console.log(`Built ${fileURLToPath(shareFile)} (${Buffer.byteLength(standalone)} bytes)`);
