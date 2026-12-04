import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, expect } from '@playwright/test';

const { values } = parseArgs({ options: { file: { type: 'string' } } });
const file = values.file ? resolve(values.file) : fileURLToPath(new URL('../悦合集门店AI经营助手-分享版.html', import.meta.url));
const html = await readFile(file, 'utf8');
assert.match(html, /由新版 Vite 生产构建生成/, '期望验证新版打包产物。');
const storedState = 'yuehe-retail-demo-v2';
const legacyKey = 'yuehe-retail-demo-v1';
const savedLegacy = '{"sample":"old-demo"}';

async function checkBoot(page) {
  await expect(page.getByRole('button', { name: '门店手机端', exact: true })).toBeVisible();
  await expect(page.locator('time')).toContainText('2026-09-28 09:00');
  await expect(page.locator('.demo-bar-inner').first()).toHaveCSS('display', 'flex');
}

async function verifyReload(page) {
  await page.getByRole('button', { name: '推进 1 天', exact: true }).click();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  const persisted = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storedState);
  assert.equal(persisted.schemaVersion, 2);
  assert.equal(persisted.stores['STORE-001'].orders[0].status, 'complete');
  await page.reload();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
}

async function verifyCheckpoint(page) {
  await page.getByText('模拟控制台', { exact: true }).click();
  await page.getByLabel('故事线检查点').selectOption('b-verification');
  await page.getByRole('button', { name: '预览加载检查点', exact: true }).click();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  await expect(page.getByRole('dialog', { name: '加载故事线检查点？' })).toContainText('后仓 25 瓶');
  await page.getByRole('button', { name: '确认加载检查点', exact: true }).click();
  await expect(page.locator('time')).toContainText('2026-09-28 09:00');
  await expect(page.getByLabel('样板门店')).toHaveValue('STORE-002');
  await expect(page.getByRole('heading', { name: '继续盘点', exact: true })).toBeVisible();
  await page.reload();
  const persisted = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storedState);
  assert.equal(persisted.stores['STORE-002'].sessions[0].status, 'draft');
  assert.equal(persisted.stores['STORE-002'].ledger['SKU-002'].total.quantity, null);
}

const paths = [];
const server = createServer((request, response) => {
  paths.push(request.url);
  if (request.url !== '/') {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(html);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
let browser;
try {
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const http = await browser.newContext();
  const outOfOrigin = [];
  await http.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    outOfOrigin.push(url.href);
    return route.abort();
  });
  const page = await http.newPage();
  const exceptions = [];
  page.on('pageerror', error => exceptions.push(error.message));
  await page.goto(origin);
  await checkBoot(page);
  await page.evaluate(([key, sample]) => localStorage.setItem(key, sample), [legacyKey, savedLegacy]);
  await verifyReload(page);
  await verifyCheckpoint(page);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyKey), savedLegacy);
  assert.deepEqual(outOfOrigin, [], 'HTTP 分享版不应尝试外部网络请求。');
  assert.deepEqual(paths, ['/', '/', '/'], 'HTTP 启动和两次刷新均只加载 HTML 本身。');
  assert.deepEqual(exceptions, [], 'HTTP 分享版交互不应出现页面异常。');
  await http.close();
  console.log('HTTP 分享版验证通过：启动、CSS、跨日、检查点确认、刷新持久化、无其他请求。');

  const local = await browser.newContext();
  const filePage = await local.newPage();
  const fileExternal = [];
  const fileExceptions = [];
  filePage.on('pageerror', error => fileExceptions.push(error.message));
  await local.route(/^https?:\/\//, route => {
    fileExternal.push(route.request().url());
    return route.abort();
  });
  try {
    await filePage.goto(pathToFileURL(file).href);
    await checkBoot(filePage);
    const storageAccess = await filePage.evaluate(() => {
      try {
        localStorage.getItem('probe');
        return { available: true };
      } catch (error) {
        return { available: false, message: String(error) };
      }
    });
    if (storageAccess.available) {
      await verifyReload(filePage);
      console.log('file:// 分享版验证通过：启动、CSS、跨日、刷新持久化。');
    } else {
      console.log(`file:// 应用已启动，此浏览器限制本地存储。${storageAccess.message}`);
    }
    assert.deepEqual(fileExternal, [], 'file:// 分享版不应尝试外部网络请求。');
    assert.deepEqual(fileExceptions, [], 'file:// 应用不应出现页面异常。');
  } catch (error) {
    if (!/ERR_BLOCKED_BY_ADMINISTRATOR|ERR_ACCESS_DENIED|ERR_DISALLOWED_URL_SCHEME|Not allowed to load local resource/i.test(String(error))) throw error;
    console.log(`file:// 直接打开受当前浏览器环境限制。${String(error).split('\n')[0]}`);
  } finally {
    await local.close();
  }
} finally {
  await browser?.close();
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
}
