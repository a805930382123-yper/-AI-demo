import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const channel = process.env.DEMO_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined);

test('the standalone HTML works offline and restores a simulated order after refresh', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'yuehe-share-'));
  const filename = '悦合集门店AI经营助手-分享版.html';
  const localCopy = join(directory, filename);
  const url = pathToFileURL(localCopy).href;
  let browser;
  t.after(async () => {
    await browser?.close();
    await rm(localCopy, { force: true });
    await rmdir(directory);
  });
  await copyFile(new URL(`../${filename}`, import.meta.url), localCopy);
  browser = await chromium.launch({ channel, headless: true });
  t.diagnostic(`Chromium ${browser.version()} (${channel ?? 'Playwright Chromium'})`);

  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
  page.on('request', request => requests.push(request.url()));

  await page.goto(url);
  assert.equal(new URL(page.url()).protocol, 'file:');
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  const shell = page.locator('.demo-shell');
  assert.equal(await shell.evaluate(node => getComputedStyle(node).position), 'relative');
  assert.ok(await page.getByRole('region', { name: '首页', exact: true }).isVisible());

  const mobileNav = page.getByRole('navigation', { name: '门店主导航', exact: true });
  const click = (parent, name) => parent.getByRole('button', { name, exact: true }).click();
  const today = page.getByRole('region', { name: '首页', exact: true });
  const water = today.locator('[data-sku="SKU-001"][data-type="replenish"]');
  const incoming = page.locator('.fact-row[data-sku="SKU-001"] [data-fact="incoming"]');
  assert.match(await water.textContent(), /3 箱.*¥108/);
  await click(page, '问一问 AI 助手');
  const ask = page.getByRole('dialog', { name: '问一问 AI 助手', exact: true });
  await click(ask, '今天补什么货？');
  assert.match(await ask.getByRole('article', { name: '问答结果' }).textContent(), /3 箱.*¥108/);
  assert.equal(await ask.getByRole('combobox').count(), 0);
  await click(ask, '打开日常补货单');
  await click(page.getByRole('region', { name: '日常补货单' }), '保存并加入经营清单');
  const bag = page.getByRole('dialog', { name: '最终经营清单', exact: true });
  await click(bag, '确认采购，去悦合集下单');
  const platform = page.getByRole('dialog', { name: '悦合集 · 确认订单（模拟页）', exact: true });
  assert.equal(await platform.evaluate(node => !!node.closest('.fact-phone')), true);
  const checkout = platform.locator('[data-cart-id]');
  const cartId = await checkout.getAttribute('data-cart-id');
  assert.ok(cartId);
  assert.equal(await checkout.getAttribute('data-cart-status'), 'confirmed');
  await click(platform, '暂不提交，返回 AI 助手');
  await click(mobileNav, '货盘');
  assert.match(await incoming.textContent(), /^0 瓶/);

  await click(page.getByLabel('待确认的经营清单'), '查看经营清单');
  await click(bag, '去悦合集下单');
  assert.equal(await checkout.getAttribute('data-cart-id'), cartId);
  await click(platform, '提交悦合集订单（模拟）');
  assert.equal(await checkout.getAttribute('data-cart-status'), 'handed-off');
  await click(platform, '返回 AI 助手查看订单');
  const order = page.locator('.order-ticket[data-order-id]').filter({ hasText: '未收 72' });
  const orderId = await order.getAttribute('data-order-id');
  assert.ok(orderId);

  await page.reload();
  await click(mobileNav, '货盘');
  assert.match(await incoming.textContent(), /^72 瓶/);
  await click(mobileNav, '任务');
  await click(page, '进度与订单');
  await click(page.getByRole('region', { name: '进度与订单' }), '进行中');
  assert.equal(await order.getAttribute('data-order-id'), orderId);

  await page.setViewportSize({ width: 1280, height: 900 });
  const workbench = page.getByRole('navigation', { name: '工作台主导航', exact: true });
  for (const [view, overview] of [['经营智能体中台', '运行总览'], ['彩华平台运营', '运营总览']]) {
    await click(page, '演示工具');
    await click(page, view);
    await workbench.getByRole('button', { name: overview, exact: true }).waitFor();
  }
  const metrics = page.getByLabel('平台运营指标');
  assert.match(await metrics.getByRole('button', { name: /^接入门店/ }).textContent(), /3 家/);
  assert.match(await metrics.getByRole('button', { name: /^AI 关联订货额/ }).textContent(), /¥108/);
  await click(workbench, '门店资产');
  await click(page.locator('[data-asset-store="STORE-001"]'), '查看门店档案');
  const archive = page.getByRole('region', { name: '门店经营档案' });
  assert.match(await archive.textContent(), /幸福里社区便利店/);
  await click(archive.getByRole('navigation', { name: '门店档案标签' }), '经营习惯');
  assert.match(await archive.textContent(), /¥800/);
  await click(page, '‹ 返回门店列表');
  assert.equal(await page.locator('[data-asset-store]').count(), 3);
  await click(page, '演示工具');
  await page.getByLabel('演示检查点', { exact: true }).selectOption('platform-trial');
  page.once('dialog', dialog => dialog.accept());
  await click(page, '加载检查点');
  assert.match(await page.getByRole('region', { name: '发布前核对' }).textContent(), /售罄率至少\s*70%/);
  const planId = await page.locator('article[data-plan-id]').getAttribute('data-plan-id');
  await click(page, '‹ 返回计划列表');
  const row = page.getByRole('table', { name: '计划列表' }).locator(`[data-plan-row="${planId}"]`);
  await click(row, '查看详情');
  assert.equal(await page.locator('article[data-plan-id]').getAttribute('data-plan-id'), planId);

  assert.ok(requests.length > 0);
  assert.deepEqual(requests.filter(request => request !== url && !request.startsWith('data:')), []);
  assert.deepEqual(errors, []);
});
