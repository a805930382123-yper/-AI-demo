import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server;
let browser;
let origin;
const channel = process.env.DEMO_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined);
const screenshots = process.env.DEMO_SCREENSHOT_DIR;

before(async () => {
  if (screenshots) await mkdir(screenshots, { recursive: true });
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel, headless: true });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const click = (parent, name) => button(parent, name).click();
const section = (page, name) => page.getByRole('navigation', { name, exact: true });
const module = (page, name) => click(section(page, ['首页', '货盘', '任务', '我的'].includes(name) ? '门店主导航' : '工作台主导航'), name);
const pane = (page, name) => click(section(page, '模块页面'), name);
const sum = (page, name) => page.locator('summary, button.store-disclosure').filter({ hasText: name }).first().click();
const stock = (page, sku) => page.locator(`.fact-row[data-sku="${sku}"]`);
const recommendation = (page, sku, kind) => page.locator(`[data-sku="${sku}"][data-type="${kind}"]`);
const check = (parent, label) => parent.getByLabel(label).check();
const choose = (parent, label, value) => parent.getByLabel(label, { exact: true }).selectOption(value);
const internalStoreCopy = /\b(?:SKU|STORE|LOC|RES|PEER)-\d+\b|\b(?:order|task|event|memory)-event-|(?:建议|档案|规则)版本|\bP2\b/;
const askDialog = page => page.getByRole('dialog', { name: '问一问 AI 助手', exact: true });
const listDialog = page => page.getByRole('dialog', { name: '最终经营清单', exact: true });
const checkoutDialog = page => page.getByRole('dialog', { name: '悦合集 · 确认订单（模拟页）', exact: true });
const orderTicket = (page, id) => page.locator(`.order-ticket${id ? `[data-order-id="${id}"]` : ''}`);
const archiveTab = (page, name) => click(section(page, '门店档案标签'), name);
const planRow = (page, planId, revision = 1) => page.locator(`[data-plan-row="${planId}"][data-plan-revision="${revision}"]`);

async function openPlan(page, planId, revision = 1) {
  await module(page, '执行与成效');
  await click(planRow(page, planId, revision), '查看详情');
  return page.locator(`article[data-plan-id="${planId}"][data-plan-revision="${revision}"]`);
}

async function capture(page, name, { mobile = false, target, keepVisible } = {}) {
  if (!screenshots) return;
  const original = page.viewportSize();
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  if (target) await target.evaluate(node => node.scrollIntoView({ block: 'start' }));
  if (keepVisible) await keepVisible.evaluate(node => node.scrollIntoView({ block: 'nearest' }));
  await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
  await page.setViewportSize(original);
}

async function opened(details) {
  const toggle = details.locator(':scope > summary, :scope > button.store-disclosure');
  if (!await details.evaluate(node => node instanceof HTMLDetailsElement ? node.open : node.firstElementChild?.getAttribute('aria-expanded') === 'true')) {
    await toggle.click();
  }
}

async function view(page, name) {
  await page.setViewportSize({ width: name === '门店手机端' ? 390 : 1280, height: 900 });
  await useDemoTool(page, name);
}

async function useDemoTool(page, name) {
  const tool = button(page, name);
  await revealDemoControl(page, tool);
  await tool.click();
}

async function revealDemoControl(page, control) {
  if (!await control.isVisible()) await click(page, '演示工具');
}

async function chooseStore(page, storeId) {
  const store = page.getByLabel('样板门店', { exact: true });
  await revealDemoControl(page, store);
  await store.selectOption(storeId);
}

async function checkpoint(page, id) {
  await page.setViewportSize({ width: id === 'platform-trial' ? 1280 : 390, height: 900 });
  const checkpoints = page.getByLabel('演示检查点', { exact: true });
  await revealDemoControl(page, checkpoints);
  await checkpoints.selectOption(id);
  page.once('dialog', dialog => dialog.accept());
  await click(page, '加载检查点');
}

async function actions(page, name) {
  await module(page, '任务');
  if (name) await page.locator('.task-action-grid').getByRole('button', { name: new RegExp('^' + name) }).click();
}

async function progress(page, stage) {
  await module(page, '任务');
  await click(page, '进度与订单');
  const region = page.getByRole('region', { name: '进度与订单' });
  if (stage) await click(region, stage);
  return region;
}

async function openList(page) {
  await click(page.getByLabel('待确认的经营清单'), '查看经营清单');
  return listDialog(page);
}

async function assertInPhone(page, dialog) {
  assert.equal(await dialog.evaluate(node => !!node.closest('.fact-phone')), true);
  const phone = await page.locator('.fact-phone').boundingBox();
  const overlay = await dialog.boundingBox();
  const content = await dialog.locator('.yue-dialog-inner').boundingBox();
  assert.ok(phone && overlay && content);
  for (const box of [overlay, content]) {
    assert.ok(box.x >= phone.x && box.y >= phone.y && box.x + box.width <= phone.x + phone.width + 1 &&
      box.y + box.height <= phone.y + phone.height + 1, JSON.stringify({ phone, box }));
  }
}

async function assertVisibleInput(input) {
  assert.ok(await input.isVisible());
  await input.evaluate(node => node.blur());
  const style = await input.evaluate(node => {
    const computed = getComputedStyle(node);
    return { border: computed.borderTopWidth, radius: computed.borderRadius, background: computed.backgroundColor, placeholder: node.placeholder };
  });
  assert.ok(parseFloat(style.border) >= 1);
  assert.equal(style.radius, '8px');
  assert.equal(style.background, 'rgb(247, 248, 250)');
  assert.ok(style.placeholder);
  await input.focus();
  assert.equal(await input.evaluate(node => getComputedStyle(node).outlineColor), 'rgb(198, 40, 40)');
}

async function beginCount(page, sku) {
  await module(page, '货盘');
  await click(page, '主动盘点');
  await choose(page, '重点商品', sku);
  await click(page, '开始重点盘点');
}

async function beginArea(page, location, sku) {
  await module(page, '货盘');
  await click(page, '主动盘点');
  await click(page, '区域盘点');
  await choose(page, '盘点区域', location);
  await click(page, '开始区域盘点');
  await choose(page, '盘点商品', sku);
}

async function readLocation(page, location, units) {
  await choose(page, '盘点位置', location);
  if (units === null) await check(page, '记录为未知');
  else await page.getByLabel('实盘数量', { exact: true }).fill(String(units));
  await click(page, '存入盘点草稿');
}

async function submitCount(page, complete = false, activate = false) {
  await click(page, '查看差异摘要');
  if (complete) await check(page, /已核实全部存放位置/);
  if (activate) await check(page, /确认.*在售/);
  await click(page, '确认提交');
}

async function quoteToCart(page, name) {
  await click(page.getByRole('region', { name, exact: true }), '保存并加入经营清单');
  await submitPlatformOrder(page);
}

async function holidayPlan(page) {
  await module(page, '首页');
  await click(page, '国庆备货');
  return page.getByRole('region', { name: '国庆备货', exact: true });
}

async function assertForecast(plan, holidayUnits) {
  const bars = plan.locator('[data-forecast-date][data-forecast-units]:visible');
  const expected = [
    ['2026-09-28', 30], ['2026-09-29', 30], ['2026-09-30', 30],
    ...Array.from({ length: 7 }, (_, day) => [`2026-10-0${day + 1}`, holidayUnits]),
  ];
  assert.deepEqual(await bars.evaluateAll(nodes => nodes.map(bar =>
    [bar.dataset.forecastDate, Number(bar.dataset.forecastUnits)])), expected);
  assert.deepEqual(await bars.evaluateAll(nodes => nodes.map(bar =>
    [bar.querySelector('time')?.dateTime, Number(bar.querySelector('strong')?.innerText)])), expected);
}

async function submitPlatformOrder(page, planId) {
  const bag = listDialog(page);
  if (!await bag.isVisible()) await openList(page);
  await click(bag, '确认采购，去悦合集下单');
  const platform = checkoutDialog(page);
  assert.equal(await platform.locator('[data-cart-status]').getAttribute('data-cart-status'), 'confirmed');
  if (planId) assert.match(await platform.locator(`[data-plan-id="${planId}"]`).textContent(), /彩华商业推广/);
  await click(platform, '提交悦合集订单（模拟）');
  assert.equal(await platform.locator('[data-cart-status]').getAttribute('data-cart-status'), 'handed-off');
  await click(platform, '返回 AI 助手查看订单');
}

async function testOnPage(context, body) {
  const page = await browser.newPage({ viewport: { width: 390, height: 880 } });
  context.after(() => page.close());
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
  page.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`${request.url()} ${request.failure()?.errorText}`);
  });
  await page.goto(origin);
  await body(page);
  assert.deepEqual(errors, []);
}

test('S01 queries water without inventory, confirms a draft, pause and limited expiry', async context => testOnPage(context, async page => {
  const today = page.getByRole('region', { name: '首页' });
  const quickWater = today.locator('[data-sku="SKU-001"][data-type="replenish"]');
  assert.match(await quickWater.textContent(), /3 箱.*¥108/);
  assert.doesNotMatch(await today.textContent(), internalStoreCopy);
  await click(page, '问一问 AI 助手');
  const ask = askDialog(page);
  await assertInPhone(page, ask);
  await click(ask, '今天补什么货？');
  assert.equal(await ask.getByRole('combobox').count(), 0);
  assert.match(await ask.getByRole('article', { name: '问答结果' }).textContent(), /3 箱.*¥108/);
  await click(ask, '打开日常补货单');
  const water = recommendation(page, 'SKU-001', 'replenish');
  assert.match(await water.textContent(), /3 箱.*¥108/);
  const id = await water.getAttribute('data-recommendation-id');
  await view(page, '经营智能体中台');
  await module(page, '决策与任务');
  const flow = page.getByRole('group', { name: '决策追溯链路' });
  assert.equal(await flow.getByRole('button').count(), 5);
  const trace = page.locator(`[data-trace-recommendation="${id}"]`);
  await opened(trace);
  assert.match(await trace.innerText(), /规则版本\s+retail-rules-3\.1/);
  assert.match(await trace.innerText(), /档案版本\s+\d+/);
  assert.match(await trace.innerText(), /净缺口\s+72/);
  const pos = trace.getByRole('button', { name: /近 28 天 POS 记录.*28 条/ });
  const evidence = trace.getByRole('table', { name: 'POS 销售证据' });
  assert.equal(await pos.getAttribute('aria-expanded'), 'false');
  assert.equal(await evidence.count(), 0);
  await pos.click();
  assert.equal(await evidence.locator('tbody tr').count(), 28);
  assert.match(await evidence.textContent(), /sales-STORE-001-SKU-001-2026-09-27/);
  await pane(page, '经营动作');
  assert.equal(await recommendation(page, 'SKU-001', 'replenish').getAttribute('data-recommendation-id'), id);
  await view(page, '门店手机端');
  await click(quickWater, '核对日常进货');
  await click(page.getByRole('region', { name: '日常补货单' }), '保存并加入经营清单');
  const bag = listDialog(page);
  await assertInPhone(page, bag);
  await click(bag, '确认采购，去悦合集下单');
  const platform = checkoutDialog(page);
  await assertInPhone(page, platform);
  assert.equal(await platform.locator('[data-cart-status]').getAttribute('data-cart-status'), 'confirmed');
  const cartId = await platform.locator('[data-cart-id]').getAttribute('data-cart-id');
  await click(platform, '暂不提交，返回 AI 助手');
  assert.doesNotMatch(await page.locator('.mobile-stage').textContent(), internalStoreCopy);
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^0 瓶/);
  await click(page, '盘点记录');
  assert.equal(await page.getByRole('region', { name: '盘点历史' }).count(), 0);
  await actions(page, '暂停进货');
  const pause = recommendation(page, 'SKU-004', 'pause');
  await opened(pause);
  await click(pause, '暂停进货 14 天');
  const pauseConfirmation = page.getByRole('dialog', { name: '确认暂停进货' });
  await assertInPhone(page, pauseConfirmation);
  await click(pauseConfirmation, '确认暂停');
  await actions(page, '促销活动');
  const expiry = recommendation(page, 'SKU-005', 'expiry');
  assert.match(await expiry.textContent(), /6 杯/);
  assert.match(await expiry.textContent(), /清货参考/);
  assert.doesNotMatch(await expiry.textContent(), internalStoreCopy);
  await openList(page);
  const savedCart = bag.locator('[data-cart-id]');
  assert.equal(await savedCart.getAttribute('data-cart-id'), cartId);
  assert.equal(await savedCart.getAttribute('data-cart-status'), 'confirmed');
  await click(savedCart, '去悦合集下单');
  assert.equal(await platform.locator('[data-cart-id]').getAttribute('data-cart-id'), cartId);
  await click(platform, '暂不提交，返回 AI 助手');
  await progress(page, '待处理');
  assert.equal(await page.locator('[data-fulfillment-task-type="pause-review"]').count(), 1);
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-004').locator('[data-fact="effective"]').textContent(), /^30 瓶/);
  await view(page, '经营智能体中台');
  await module(page, '决策与任务');
  await pane(page, '经营动作');
  await click(page, '促销活动');
  assert.match(await expiry.textContent(), /6 杯.*扩展场景/);
}));

async function verifyTea(page) {
  const today = page.getByRole('region', { name: '首页' });
  await click(today.locator('[data-sku="SKU-002"]'), '去核对库存');
  const count = page.getByRole('region', { name: '快速核对库存' });
  assert.equal(await count.getByLabel('后仓实盘数量').inputValue(), '');
  await click(count, '货架没货了');
  await count.getByLabel('后仓实盘数量').fill('25');
  assert.match(await count.textContent(), /实盘 25 瓶 · 比系统记录少 5 瓶/);
  await click(count, '核对完成');
  return page.getByRole('region', { name: '核验结果' });
}

test('S02 verifies tea from Today, preserves ERP and incoming orders, and completes shelf transfer', async context => testOnPage(context, async page => {
  await checkpoint(page, 'tea-audit');
  const tea = stock(page, 'SKU-002');
  for (const [shelf, backroom] of [[12, 13], [10, 15]]) {
    if (shelf !== 12) await checkpoint(page, 'tea-audit');
    const result = await verifyTea(page);
    const summary = await result.textContent();
    assert.match(summary, /实际还有 25 瓶（货架 0 · 后仓 25）/);
    assert.match(summary, /原系统记录 30 瓶/);
    assert.match(summary, /新增 0 箱.*30 瓶在途/);
    assert.match(summary, /后仓拿 12 瓶/);
    for (let units = 12; units > shelf; units--) await click(result, '统一冰红茶减一');
    await click(result, `已补好 ${shelf} 瓶`);
    const receipt = page.getByRole('region', { name: '补架结果' });
    assert.match(await receipt.textContent(), new RegExp(`货架 ${shelf} 瓶 · 后仓 ${backroom} 瓶 · 总库存 25 瓶`));
    await click(receipt, '返回首页');
    await page.reload();
    await module(page, '货盘');
    assert.match(await tea.locator('[data-fact="effective"]').textContent(), new RegExp(`常温饮料区 ${shelf} 瓶 · 后仓 ${backroom} 瓶`));
    assert.match(await tea.locator('[data-fact="effective"]').textContent(), /^25 瓶/);
    assert.match(await tea.locator('[data-fact="book"]').textContent(), /^30 瓶/);
    assert.match(await tea.locator('[data-fact="incoming"]').textContent(), /^30 瓶/);
  }
  await checkpoint(page, 'tea-audit');
  await click(await verifyTea(page), '稍后再补');
  await click(page, '问一问 AI 助手');
  const ask = askDialog(page);
  await click(ask, '我已补好货架');
  assert.equal(await ask.getByRole('combobox').count(), 0);
  assert.match(await ask.getByRole('article', { name: '问答结果' }).textContent(), /12 瓶/);
  await click(ask, '确认补架');
  assert.equal(await button(ask, '确认补架').count(), 0);
  await click(ask, '关闭');
  await page.reload();
  await module(page, '货盘');
  assert.match(await tea.locator('[data-fact="effective"]').textContent(), /常温饮料区 12 瓶 · 后仓 13 瓶/);
  await progress(page, '已完成');
  const completed = page.locator('[data-fulfillment-task-type="shelf-transfer"]');
  assert.equal(await completed.getAttribute('data-task-status'), 'completed');
  await view(page, '彩华平台运营');
  await module(page, '门店资产');
  const store = page.locator('[data-asset-store="STORE-002"]');
  assert.match(await store.textContent(), /3\/7 · 42.9%/);
  await click(store, '查看门店档案');
  await archiveTab(page, '货盘与诊断');
  await pane(page, '货盘档案');
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /3\/7/);
  await pane(page, '经营诊断');
  await click(page, '全店诊断');
  assert.match(await page.getByLabel('全店诊断数据边界').textContent(), /42.9%/);
}));

test('S03 accumulates partial counts, then shows the same issue across the three diagnoses', async context => testOnPage(context, async page => {
  await checkpoint(page, 'local-counts');
  await beginArea(page, 'LOC-001', 'SKU-004');
  await readLocation(page, 'LOC-001', 6);
  await submitCount(page);
  await module(page, '货盘');
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /3\/7/);
  await beginArea(page, 'LOC-005', 'SKU-004');
  await readLocation(page, 'LOC-005', 13);
  await submitCount(page, true);
  await module(page, '货盘');
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /4\/7/);
  await beginCount(page, 'SKU-003');
  await readLocation(page, 'LOC-002', 8);
  await readLocation(page, 'LOC-005', 10);
  await submitCount(page, true);
  await page.reload();
  await module(page, '货盘');
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /5\/7/);
  for (const [sku, units] of [['SKU-002', 25], ['SKU-003', 18], ['SKU-004', 19]]) {
    assert.match(await stock(page, sku).locator('[data-fact="effective"]').textContent(), new RegExp('^' + units));
  }
  await click(page, '待处理异常');
  const issue = page.locator('[data-issue-id*="stock-difference/SKU-004"]');
  const issueId = await issue.getAttribute('data-issue-id');
  await click(page, '按区域看');
  await choose(page, '诊断区域', 'LOC-001');
  assert.equal(await issue.getAttribute('data-issue-id'), issueId);
  await click(page, '全店体检');
  assert.equal(await issue.getAttribute('data-issue-id'), issueId);
  assert.match(await page.getByLabel('全店诊断数据边界').textContent(), /71.4%.*100%.*周转待核实/);
  await click(page, '盘点记录');
  assert.equal(await page.getByRole('region', { name: '盘点历史' }).locator('[data-session-id]').count(), 4);
}));

test('S04 distinguishes purchase history, unknown positions, verified total and sales estimates', async context => testOnPage(context, async page => {
  await checkpoint(page, 'store-onboarding');
  await module(page, '首页');
  await click(page, '问一问 AI 助手');
  const ask = askDialog(page);
  await click(ask, '今天补什么货？');
  const answer = ask.getByRole('article', { name: '问答结果' });
  assert.match(await answer.textContent(), /历史采购记录.*盘点实际库存.*日销量和在途/);
  assert.doesNotMatch(await answer.textContent(), /¥|建议采购/);
  await click(ask, '关闭');
  await module(page, '货盘');
  assert.match(await page.locator('.fact-history').textContent(), /72 瓶/);
  const water = stock(page, 'SKU-001');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /未知/);
  await beginCount(page, 'SKU-001');
  await readLocation(page, 'LOC-001', 8);
  await readLocation(page, 'LOC-005', null);
  await submitCount(page, false, true);
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /未知/);
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /后仓 未知/);
  await beginCount(page, 'SKU-001');
  await readLocation(page, 'LOC-005', 16);
  await submitCount(page, true);
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^24 瓶/);
  assert.match(await water.locator('[data-fact="sales"]').textContent(), /未知|暂无销售记录/);
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /1 款.*总数待确认/);
  await actions(page, '日常进货');
  await sum(page, '补充估计销量');
  const estimateInput = page.getByLabel('估计日销量');
  await assertVisibleInput(estimateInput);
  await estimateInput.fill('10');
  await check(page, '确认当前无在途');
  await click(page, '保存销量估计');
  const estimate = recommendation(page, 'SKU-001', 'estimate');
  assert.match(await estimate.textContent(), /1 箱/);
  assert.equal(await button(estimate, '加入进货清单').count(), 0);
  await view(page, '彩华平台运营');
  await module(page, '门店资产');
  await click(page.locator('[data-asset-store="STORE-003"]'), '查看门店档案');
  await archiveTab(page, '货盘与诊断');
  await pane(page, '货盘档案');
  assert.equal(await stock(page, 'SKU-001').count(), 0);
  assert.match(await page.locator('.fact-history').textContent(), /72 瓶/);
}));

test('S05 coordinates 14 boxes and advances real fulfillment to D10, with shared order IDs', async context => testOnPage(context, async page => {
  const plan = await holidayPlan(page);
  const holidayWater = recommendation(page, 'SKU-001', 'holiday');
  assert.equal(await holidayWater.getAttribute('data-purchase-packs'), '11');
  await page.setViewportSize({ width: 320, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await assertForecast(plan, 36);
  await page.setViewportSize({ width: 390, height: 900 });
  await module(page, '首页');
  await click(page, '日常进货');
  await quoteToCart(page, '日常补货单');
  await holidayPlan(page);
  assert.equal(await holidayWater.getAttribute('data-purchase-packs'), '11');
  assert.match(await holidayWater.textContent(), /11 箱.*¥396/);
  assert.match(await plan.locator('.purchase-budget-totals').textContent(), /日常已占¥108/);
  for (const sku of ['SKU-002', 'SKU-003']) {
    const optional = recommendation(page, sku, 'holiday').getByRole('checkbox');
    if (await optional.isChecked()) await optional.uncheck();
  }
  await click(plan, '保存并加入经营清单');
  const listWater = listDialog(page).locator('[data-cart-sku="SKU-001"]');
  assert.equal(await listWater.getAttribute('data-source-holiday'), '11');
  assert.equal(await listWater.getAttribute('data-source-daily'), null);
  await submitPlatformOrder(page);
  await module(page, '货盘');
  const water = stock(page, 'SKU-001');
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^336 瓶/);
  await useDemoTool(page, '安排日常与节日履约');
  assert.match(await page.getByLabel('下一步事件', { exact: true }).textContent(), /预计到货 48 瓶/);
  await click(page, '推进至此事件');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^66 瓶/);
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^288 瓶/);
  await progress(page, '进行中');
  const partial = page.locator('[data-order-status="partial"]');
  const orderId = await partial.getAttribute('data-order-id');
  assert.match(await partial.textContent(), /未收 24/);
  await view(page, '经营智能体中台');
  await module(page, '决策与任务');
  await pane(page, '任务中心');
  await click(page, '采购与订单');
  assert.equal(await partial.getAttribute('data-order-id'), orderId);
  await view(page, '彩华平台运营');
  await module(page, '门店资产');
  await click(page.locator('[data-asset-store="STORE-001"]'), '查看门店档案');
  await archiveTab(page, '采购及任务');
  await click(page, '采购与订单');
  assert.equal(await partial.getAttribute('data-order-id'), orderId);
  await page.reload();
  for (let i = 0; i < 12; i++) await click(page, '推进至此事件');
  assert.equal(await button(page, '推进至此事件').count(), 0);
  await useDemoTool(page, '推进 1 天');
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^12 瓶/);
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^0 瓶/);
  await progress(page, '已完成');
  assert.equal(await page.locator('[data-fulfillment-task-type="purchase"][data-task-status="completed"]').count(), 2);
}));

async function startTrial(page) {
  await checkpoint(page, 'platform-trial');
  const plan = page.locator('article[data-plan-id]');
  const planId = await plan.getAttribute('data-plan-id');
  await module(page, '资源与策略');
  const resource = page.locator('[data-resource-id="RES-003"]');
  await click(resource, '查看已有计划');
  assert.equal(await plan.getAttribute('data-plan-id'), planId);
  assert.deepEqual(await plan.locator('[data-match-status]').evaluateAll(nodes => nodes.map(node => node.dataset.matchStatus)), ['eligible', 'eligible', 'pending']);
  assert.match(await plan.innerText(), /2026-09-28\s*至\s*2026-10-04/);
  assert.match(await plan.innerText(), /15\s*瓶\s*\/\s*箱\s*¥60/);
  assert.match(await plan.locator('[data-match-store="STORE-001"]').textContent(), /幸福里社区便利店.*3 次.*¥150 \/ 30瓶.*1 箱/);
  assert.match(await plan.locator('[data-match-store="STORE-002"]').textContent(), /翠湖邻里便利店.*2 次.*¥80 \/ 15瓶.*1 箱/);
  assert.match(await plan.locator('[data-match-store="STORE-003"]').textContent(), /新港路好邻居.*待补充数据.*暂不纳入发布/);
  assert.equal(await plan.getByRole('checkbox', { name: /纳入发布/, checked: true }).count(), 2);
  await click(plan, '确认发布计划');
  assert.match(await plan.getByLabel('计划漏斗').textContent(), /采纳率—/);
  await view(page, '门店手机端');
  await progress(page, '待处理');
  await click(page, '查看计划');
  await click(page, '采纳试卖');
  await submitPlatformOrder(page, planId);
  await chooseStore(page, 'STORE-002');
  await progress(page, '待处理');
  await click(page, '查看计划');
  const reject = page.getByRole('dialog', { name: '确认拒绝活动' });
  const feedback = page.getByRole('dialog', { name: '补充拒绝原因' });
  await click(page, '拒绝活动');
  await assertInPhone(page, reject);
  await click(reject, '再想想');
  assert.ok(await button(page, '拒绝活动').isVisible());
  await click(page, '拒绝活动');
  await click(reject, '确认拒绝');
  assert.equal(await page.locator('[data-store-plan][data-plan-response="declined"]').count(), 1);
  await assertInPhone(page, feedback);
  await click(feedback, '本周暂不引入新品');
  await click(feedback, '提交反馈');
  await chooseStore(page, 'STORE-003');
  assert.equal(await page.locator('[data-store-plan]').count(), 0);
  await chooseStore(page, 'STORE-001');
  await useDemoTool(page, '推进 1 天');
  const tasks = await progress(page, '进行中');
  const order = orderTicket(page).first();
  const orderId = await order.getAttribute('data-order-id');
  await opened(order);
  await click(order, '开始配送');
  await order.getByRole('spinbutton').first().fill('15');
  await click(order, '确认本次收货或缺货');
  await click(tasks, '待处理');
  const trial = page.locator('[data-fulfillment-task-type="trial"]');
  await opened(trial);
  const taskId = await trial.getAttribute('data-task-id');
  await click(trial, '开始试卖');
  await click(tasks, '进行中');
  assert.equal(await trial.getAttribute('data-task-id'), taskId);
  assert.equal(await trial.getAttribute('data-task-status'), 'working');
  return { planId, orderId, taskId };
}

test('S06 publishes a shared plan, captures A and B responses, and displays a 50% funnel', async context => testOnPage(context, async page => {
  const ids = await startTrial(page);
  await view(page, '彩华平台运营');
  const plan = await openPlan(page, ids.planId);
  assert.equal(await plan.getAttribute('data-plan-id'), ids.planId);
  const funnel = plan.getByLabel('计划漏斗');
  assert.match(await funnel.getByLabel('匹配与实际触达').textContent(), /符合匹配 2 家 · 实际触达 2 家/);
  assert.equal(await funnel.getByLabel('主转化漏斗').textContent(), '触达2查看2采纳1执行1完成0复盘0');
  assert.match(await funnel.getByLabel('查看后分支').textContent(), /待决定 0.*已拒绝 1/);
  assert.match(await funnel.textContent(), /采纳率50%.*实收金额¥60/);
  const accepted = plan.locator('[data-execution-store="STORE-001"]');
  assert.match(await accepted.textContent(), /幸福里社区便利店/);
  assert.equal(await accepted.locator(`[data-order-id="${ids.orderId}"]`).count(), 1);
  assert.equal(await accepted.locator(`[data-task-id="${ids.taskId}"]`).count(), 1);
  const declined = plan.locator('[data-execution-store="STORE-002"]');
  assert.match(await declined.textContent(), /翠湖邻里便利店[\s\S]*本周暂不引入新品/);
  const planCopy = await plan.innerText();
  assert.doesNotMatch(planCopy, /\b(?:SKU|STORE|LOC|RES|PEER)-\d+\b|demand-STORE-/);
  assert.equal(planCopy.includes(ids.orderId), false);
  assert.equal(planCopy.includes(ids.taskId), false);
  await view(page, '门店手机端');
  await chooseStore(page, 'STORE-002');
  await progress(page, '已完成');
  await click(page, '重新考虑');
  await view(page, '彩华平台运营');
  await openPlan(page, ids.planId);
  const reconsidered = await plan.getByLabel('计划漏斗').textContent();
  for (const term of ['查看2', '采纳1', '已拒绝 0', '待决定 1', '采纳率50%']) assert.ok(reconsidered.includes(term), term);
  await view(page, '门店手机端');
  await progress(page, '待处理');
  await click(page, '拒绝活动');
  await click(page.getByRole('dialog', { name: '确认拒绝活动' }), '确认拒绝');
  await click(page.getByRole('dialog', { name: '补充拒绝原因' }), '跳过');
  await page.reload();
  await view(page, '彩华平台运营');
  await openPlan(page, ids.planId);
  const rejectedAgain = await plan.getByLabel('计划漏斗').textContent();
  for (const term of ['查看2', '采纳1', '已拒绝 1', '采纳率50%']) assert.ok(rejectedAgain.includes(term), term);
  await module(page, '门店资产');
  assert.equal(await page.locator('article[data-asset-store]:visible').count(), 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.match(await page.getByText('只读合成样本 · 20 家', { exact: true }).textContent(), /20 家/);
  await sum(page, '参照门店样本明细');
  const samples = page.getByRole('table', { name: '参照门店样本' });
  assert.equal(await samples.locator('tbody tr').count(), 20);
  assert.equal(await samples.getByRole('rowheader', { name: '彩华内部' }).count(), 12);
  assert.equal(await samples.getByRole('rowheader', { name: '外部可比' }).count(), 8);
  await module(page, '数据与权限');
  assert.match(await page.getByRole('heading', { name: '数据与权限', exact: true }).textContent(), /数据与权限/);
  assert.equal(await page.getByRole('table', { name: '门店授权矩阵' }).locator('[data-permission-store]').count(), 3);
}));

test('S07 records seven sales days, reviews 15/12/3, and uses then withdraws a confirmed first-trial rule', async context => testOnPage(context, async page => {
  await startTrial(page);
  await module(page, '我的');
  await pane(page, '经营习惯');
  await sum(page, '想试卖什么新品');
  await page.getByRole('region', { name: '经营习惯' }).getByRole('combobox').selectOption('SKU-009');
  await page.getByLabel('留出货架位（瓶）').fill('30');
  await page.getByLabel('单次试卖预算（元）').fill('150');
  await click(page, '记下来，有合适货源提醒我');
  await actions(page, '新品试卖');
  const nextTrial = recommendation(page, 'SKU-009', 'trial');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await useDemoTool(page, '模拟销售');
  await sum(page, '模拟销售登记');
  const taskCenter = page.getByRole('region', { name: '进度与订单' });
  await taskCenter.getByRole('combobox').selectOption('SKU-006');
  for (const [index, units] of [2, 1, 2, 1, 2, 2, 2].entries()) {
    if (index) await useDemoTool(page, '推进 1 天');
    await taskCenter.getByLabel('售出数量').fill(String(units));
    await click(taskCenter, '确认模拟销售');
  }
  await useDemoTool(page, '推进 1 天');
  await click(taskCenter, '进行中');
  const task = page.locator('[data-fulfillment-task-type="trial"]');
  await opened(task);
  await click(task, '完成任务');
  assert.equal(await button(taskCenter, '已完成').getAttribute('aria-pressed'), 'true');
  const review = page.locator('[data-evaluation-status]');
  await opened(review);
  await click(review, '确认试卖复盘');
  assert.equal(await review.getAttribute('data-evaluation-status'), 'evaluated');
  const observed = await review.textContent();
  for (const term of ['实收15', '已售12', '余货3', '售罄率80%', '销售收入¥72', '已售毛利¥24', '余货成本¥12']) assert.ok(observed.includes(term), term);
  await click(page, '记住这个习惯');
  await actions(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /1 箱/);
  await view(page, '经营智能体中台');
  await module(page, '决策与任务');
  const trace = page.locator('[data-trace-recommendation*="trial/SKU-009"]').first();
  await opened(trace);
  assert.match(await trace.textContent(), /实际记忆引用 memory-/);
  const usedMemory = await trace.getByText(/实际记忆引用/).locator('code').textContent();
  await page.getByRole('button', { name: /^记忆引用/ }).click();
  assert.ok((await page.getByRole('table', { name: '建议实际引用' }).textContent()).includes(usedMemory));
  const memoryId = usedMemory.slice(0, usedMemory.lastIndexOf('/'));
  const previousVersions = page.locator(`[data-memory-id="${memoryId}"][data-memory-status="corrected"]`);
  const versionCount = await previousVersions.count();
  await module(page, '效果评估');
  assert.equal(await page.locator('[data-evaluation-status="evaluated"]').count(), 1);
  await view(page, '门店手机端');
  await module(page, '我的');
  await pane(page, '经营习惯');
  const active = page.locator('[data-memory-status="active"]');
  assert.equal(await active.getAttribute('data-memory-id'), memoryId);
  const habit = page.getByRole('dialog', { name: '新品第一次进多少' });
  await click(active, '修改');
  await assertInPhone(page, habit);
  await habit.getByLabel('首次试卖上限（箱）').fill('2');
  await click(habit, '保存');
  assert.equal(await active.getAttribute('data-memory-id'), memoryId);
  assert.match(await active.textContent(), /最多 2 箱/);
  await view(page, '经营智能体中台');
  await module(page, '记忆中枢');
  assert.equal(await previousVersions.count(), versionCount + 1);
  await view(page, '门店手机端');
  await actions(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await module(page, '我的');
  await pane(page, '经营习惯');
  await click(active, '修改');
  await habit.getByLabel('首次试卖上限（箱）').fill('1');
  await click(habit, '保存');
  await click(active, '不再使用');
  await actions(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await quoteToCart(page, '新品试卖单');
}));

test('V6 keeps drawers in the phone, retains input drafts, and restores a saved session', async context => testOnPage(context, async page => {
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await section(page, '门店主导航').getByRole('button').count(), 4);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `viewport ${width}`);
  }
  const ask = askDialog(page);
  const askButton = button(page, '问一问 AI 助手');
  await askButton.click();
  await assertInPhone(page, ask);
  const question = ask.getByRole('textbox', { name: '问题', exact: true });
  await assertVisibleInput(question);
  await question.fill('饮用水为什么补 3 箱？');
  await question.press('Escape');
  assert.equal(await ask.isVisible(), false);
  assert.equal(await askButton.evaluate(node => node === document.activeElement), true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await askButton.click();
  await assertInPhone(page, ask);
  assert.equal(await question.inputValue(), '饮用水为什么补 3 箱？');
  await click(ask, '问一问');
  assert.match(await ask.getByRole('article', { name: '问答结果' }).textContent(), /3 箱.*¥108/);
  await click(ask, '登记其他渠道进货');
  await click(ask, '核对登记');
  assert.match(await ask.getByRole('article', { name: '操作预览' }).textContent(), /外采草稿/);
  await ask.click({ position: { x: 8, y: 8 } });
  assert.equal(await ask.isVisible(), false);
  await actions(page, '日常进货');
  await sum(page, '其他渠道进货登记（非悦合集下单）');
  for (const id of ['external-packs', 'external-arrival']) await assertVisibleInput(page.locator('#' + id));
  assert.equal(await button(page, '确认报备').count(), 0);
  await module(page, '首页');
  await askButton.click();
  await click(ask, '保存登记');
  await click(ask, '确认报备');
  await click(ask, '关闭');
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^24 瓶/);
  await checkpoint(page, 'trial-review');
  const reviewCenter = page.getByRole('region', { name: '进度与订单' });
  assert.equal(await button(reviewCenter, '已完成').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-evaluation-status="ready"]').count(), 1);
  assert.equal(await button(reviewCenter, '确认试卖复盘').isVisible(), true);
  await page.reload();
  await useDemoTool(page, '恢复上次进度');
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^24 瓶/);
  page.once('dialog', dialog => dialog.accept());
  await useDemoTool(page, '重置演示数据');
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^0 瓶/);
}));

test('V6 applies authorization and switches multi-product holiday forecasts with weather', async context => testOnPage(context, async page => {
  await checkpoint(page, 'platform-trial');
  const plan = page.locator('article[data-plan-id]');
  const planId = await plan.getAttribute('data-plan-id');
  await click(plan, '确认发布计划');
  const match = plan.locator('[data-match-store="STORE-002"]');
  assert.match(await match.textContent(), /预算 ¥80.*建议 1 箱/);
  const purchasePermission = page.locator('[data-permission-store="STORE-002"] [data-authorization-scope="purchase"]');
  await module(page, '数据与权限');
  assert.equal((await purchasePermission.textContent()).trim(), '已授权');
  await view(page, '门店手机端');
  await chooseStore(page, 'STORE-002');
  await module(page, '我的');
  await pane(page, '经营习惯');
  await page.getByLabel('采购与收货', { exact: true }).uncheck();
  await view(page, '彩华平台运营');
  await module(page, '数据与权限');
  assert.equal((await purchasePermission.textContent()).trim(), '未授权');
  await openPlan(page, planId);
  assert.match(await match.textContent(), /门店未授权采购明细/);
  assert.doesNotMatch(await match.textContent(), /¥80|建议 1 箱|demand-STORE-002-1/);
  await view(page, '门店手机端');
  await chooseStore(page, 'STORE-001');
  const holiday = await holidayPlan(page);
  assert.equal(await recommendation(page, 'SKU-001', 'holiday').getAttribute('data-purchase-packs'), '11');
  await click(holiday, '统一冰红茶');
  assert.deepEqual(await holiday.locator('[data-kind="holiday"]').evaluateAll(nodes => nodes.map(node => Number(node.dataset.forecastUnits))), Array(7).fill(16));
  await click(holiday, '乐事薯片');
  assert.deepEqual(await holiday.locator('[data-kind="holiday"]').evaluateAll(nodes => nodes.map(node => Number(node.dataset.forecastUnits))), Array(7).fill(10));
  await click(holiday, '农夫山泉饮用水');
  await click(holiday, '炎热');
  await assertForecast(holiday, 42);
  await click(holiday, '降雨');
  await assertForecast(holiday, 30);
  await click(holiday, '常态');
  await assertForecast(holiday, 36);
  const weather = page.getByLabel('模拟控制台').getByLabel('模拟天气', { exact: true });
  await revealDemoControl(page, weather);
  await weather.selectOption('hot');
  await assertForecast(holiday, 42);
  await module(page, '首页');
  await click(page, '问一问 AI 助手');
  const ask = askDialog(page);
  await ask.getByRole('textbox', { name: '问题', exact: true }).fill('区域诊断');
  await click(ask, '问一问');
  await ask.getByRole('combobox').selectOption('LOC-001');
  await click(ask, '前往区域诊断');
  assert.equal(await page.getByLabel('诊断区域', { exact: true }).inputValue(), 'LOC-001');
}));

test('V6 shares the 1,000/800/600 yuan budget, rejects overspend and preserves both sources', async context => testOnPage(context, async page => {
  await actions(page, '日常进货');
  const daily = page.getByRole('region', { name: '日常补货单', exact: true });
  await assertVisibleInput(daily.getByLabel('本次进货预算（元）'));
  await click(daily, '保存并加入经营清单');
  const bag = listDialog(page);
  await click(bag, '关闭');
  const holiday = await holidayPlan(page);
  const water = recommendation(page, 'SKU-001', 'holiday');
  const tea = recommendation(page, 'SKU-002', 'holiday');
  const chips = recommendation(page, 'SKU-003', 'holiday');
  const budget = holiday.getByLabel('本轮采购预算（元）');
  const totals = holiday.locator('.purchase-budget-totals');
  const gauge = holiday.getByRole('progressbar', { name: '本轮预算占用' });
  for (const [budgetAmount, total, remaining, selected, deferred] of [
    [1000, 876, 124, [11, 4, 4], [0, 0, 0]], [800, 780, 20, [11, 4, 2], [0, 0, 2]], [600, 594, 6, [11, 2, 0], [0, 2, 4]],
  ]) {
    await budget.fill(String(budgetAmount));
    await budget.press('Enter');
    await click(holiday, '按预算重排');
    assert.match(await totals.textContent(), new RegExp(`日常已占¥108.*本轮合计¥${total}.*剩余¥${remaining}`));
    assert.equal(await gauge.evaluate(node => node.position), total / budgetAmount);
    for (const [index, row] of [water, tea, chips].entries()) {
      assert.equal(await row.getAttribute('data-purchase-packs'), String(selected[index]));
      assert.equal(await row.getAttribute('data-deferred-packs'), String(deferred[index]));
    }
  }
  await click(chips, '乐事薯片加一');
  assert.match(await holiday.getByRole('alert').textContent(), /超出预算 ¥42/);
  await click(holiday, '保存并加入经营清单');
  assert.equal(await button(bag, '确认采购，去悦合集下单').isDisabled(), true);
  await click(bag, '关闭');
  await click(holiday, '¥1,000');
  await click(holiday, '按预算重排');
  await click(holiday, '保存并加入经营清单');
  const merged = bag.locator('[data-cart-sku="SKU-001"]');
  assert.equal(await merged.getAttribute('data-source-daily'), '3');
  assert.equal(await merged.getAttribute('data-source-holiday'), '11');
  assert.match(await merged.textContent(), /14 箱.*¥504.*日常 3 箱 \+ 国庆追加 11 箱 = 14 箱/);
  assert.ok(await button(bag, '确认采购，去悦合集下单').isEnabled());
  await click(bag, '取消这份清单');
  const cancellation = page.getByRole('dialog', { name: '取消经营清单' });
  await assertInPhone(page, cancellation);
  await click(cancellation, '保留清单');
  assert.equal(await merged.getAttribute('data-source-holiday'), '11');
  await click(bag, '取消这份清单');
  await click(cancellation, '确认取消');
  assert.equal(await merged.count(), 0);
  await click(bag, '关闭');
  await actions(page, '日常进货');
  await click(daily, '保存并加入经营清单');
  assert.equal(await bag.locator('[data-cart-sku="SKU-001"]').getAttribute('data-source-daily'), '3');
}));

test('V6 pauses only after confirmation and restores an active pause without changing stock', async context => testOnPage(context, async page => {
  await click(page, '问一问 AI 助手');
  const ask = askDialog(page);
  await click(ask, '哪些货卖不动？');
  const slow = ask.locator('[data-sku="SKU-004"]');
  await click(slow, '暂停进货 14 天');
  const confirmation = page.getByRole('dialog', { name: '确认暂停进货' });
  await assertInPhone(page, confirmation);
  await page.keyboard.press('Escape');
  assert.ok(await button(slow, '暂停进货 14 天').isVisible());
  await click(slow, '暂停进货 14 天');
  await click(confirmation, '确认暂停');
  await click(ask, '关闭');
  await page.reload();
  await progress(page, '待处理');
  const pause = page.locator('[data-fulfillment-task-type="pause-review"]');
  assert.equal(await pause.getAttribute('data-task-status'), 'pending');
  await opened(pause);
  await click(pause, '提前恢复进货');
  await actions(page, '暂停进货');
  assert.equal(await recommendation(page, 'SKU-004', 'pause').count(), 1);
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-004').locator('[data-fact="effective"]').textContent(), /^30 瓶/);
}));

test('V6 keeps ordinary advice actionable until refusal is confirmed and can restore it from history', async context => testOnPage(context, async page => {
  await actions(page, '促销活动');
  const advice = recommendation(page, 'SKU-005', 'expiry');
  await opened(advice);
  await click(advice, '暂缓或拒绝');
  await click(advice, '拒绝建议');
  const confirmation = page.getByRole('dialog', { name: '确认拒绝建议' });
  await assertInPhone(page, confirmation);
  await click(confirmation, '再想想');
  assert.ok(await advice.isVisible());
  await click(advice, '拒绝建议');
  await click(confirmation, '确认拒绝');
  assert.equal(await advice.count(), 0);
  await page.reload();
  await progress(page, '已完成');
  await sum(page, '经营记录');
  await click(page, '重新关注');
  await actions(page, '促销活动');
  assert.ok(await advice.isVisible());
}));

test('R6 shows the resource target and actual feedback metric names before a plan is published', async context => testOnPage(context, async page => {
  await checkpoint(page, 'platform-trial');
  const draft = page.locator('[data-plan-id][data-plan-revision="1"]').first();
  const initialPlanId = await draft.getAttribute('data-plan-id');
  const confirmation = draft.getByRole('region', { name: '发布前核对' });
  assert.match(await confirmation.textContent(), /预期目标.*售罄率至少 70%/);
  assert.match(await confirmation.textContent(), /反馈指标.*触达.*查看.*采纳.*开始试卖.*完成.*已复盘.*拒绝.*采纳率.*草稿金额.*已确认采购.*实收金额/);
  await click(draft, '确认发布计划');
  const funnel = draft.getByLabel('计划漏斗');
  const publishedMetrics = await funnel.textContent();
  for (const metric of ['触达2', '查看0', '采纳0', '已拒绝 0', '执行0', '复盘0', '采纳率—']) {
    assert.ok(publishedMetrics.includes(metric), metric);
  }
  await click(draft, '撤回此版本');
  await click(draft, '创建下一版本');
  const nextDraft = page.locator(`[data-plan-id="${initialPlanId}"][data-plan-revision="2"]`);
  assert.equal(await button(nextDraft, '确认发布计划').isEnabled(), true);
  await click(page, '‹ 返回计划列表');
  const previous = planRow(page, initialPlanId);
  assert.match(await previous.textContent(), /历史记录/);
  assert.match(await previous.textContent(), /已撤回/);
  await click(previous, '查看详情');
  assert.equal(await button(page.locator(`article[data-plan-id="${initialPlanId}"][data-plan-revision="1"]`), '确认发布计划').count(), 0);

  await module(page, '资源与策略');
  const resource = page.locator('[data-resource-id="RES-004"]');
  await click(resource, '创建计划草稿');
  const promotion = page.locator('[data-plan-id]').first().getByRole('region', { name: '发布前核对' });
  assert.match(await promotion.textContent(), /该资源未设置量化目标/);
  assert.match(await promotion.textContent(), /开始执行/);
  assert.doesNotMatch(await promotion.textContent(), /至少 70%|开始试卖/);
}));

test('A3 platform dashboard keeps independent KPIs, draws its own scope and links to deduplicated demand', async context => testOnPage(context, async page => {
  await view(page, '彩华平台运营');
  const metrics = page.getByLabel('平台运营指标');
  const connected = metrics.getByRole('button', { name: /^接入门店/ });
  const amount = metrics.getByRole('button', { name: /^AI 关联订货额/ });
  assert.match(await connected.textContent(), /接入门店3 家近 7 天活跃 0 家/);
  assert.match(await metrics.getByRole('button', { name: /^活动采纳率/ }).textContent(), /—.*暂无已发布活动/);
  assert.match(await amount.textContent(), /¥0.*去重后待确认 ¥996/);
  assert.match(await metrics.getByRole('button', { name: /^待跟进门店/ }).textContent(), /2 家.*8 项/);
  await chooseStore(page, 'STORE-003');
  assert.match(await connected.textContent(), /接入门店3 家/);
  const platform = page.getByRole('region', { name: '彩华运营工作台' });
  assert.match(await platform.getByRole('heading', { name: '运营总览' }).textContent(), /运营总览/);
  await click(page, '近 28 天');
  assert.match(await connected.textContent(), /近 28 天活跃 0 家/);
  await click(page, '近 7 天');
  await capture(page, '01-dashboard');
  await amount.click();
  const demand = page.getByRole('table', { name: '去重后待确认需求' });
  const water = demand.getByRole('row').filter({ hasText: '幸福里社区便利店' }).filter({ hasText: '农夫山泉饮用水' });
  assert.equal(await water.count(), 1);
  assert.match(await water.textContent(), /14 箱.*¥504/);
  await click(page, '‹ 返回运营总览');
  await click(page, '查看待跟进门店');
  assert.equal(await page.locator('article[data-asset-store]').count(), 2);
}));

test('S08 uses one promotion plan and shows the confirmed seven-day result in all three views', async context => testOnPage(context, async page => {
  await view(page, '彩华平台运营');
  await module(page, '资源与策略');
  assert.equal(await page.locator('.ops-service[data-resource-id]').count(), 2);
  assert.equal(await page.locator('.ops-resource[data-resource-id]').count(), 3);
  assert.doesNotMatch(await page.locator('.ops-service').allTextContents().then(rows => rows.join()), /0 家适配/);
  await capture(page, '02-resources');
  await module(page, '经营机会');
  const opportunity = page.locator('[data-opportunity-kind="inventory"][data-sku="SKU-004"]');
  assert.match(await opportunity.textContent(), /冰糖雪梨.*幸福里社区便利店.*1 家适配/);
  await capture(page, '03-opportunities');
  await click(opportunity, '创建计划草稿');
  const plan = page.locator('article[data-plan-id]');
  const planId = await plan.getAttribute('data-plan-id');
  assert.equal(await plan.locator('[data-match-store="STORE-001"]').getAttribute('data-match-status'), 'eligible');
  assert.equal(await plan.locator('[data-match-store="STORE-002"]').getAttribute('data-match-status'), 'pending');
  assert.equal(await plan.locator('[data-match-store="STORE-003"]').getAttribute('data-match-status'), 'pending');
  await module(page, '资源与策略');
  await click(page.locator('[data-resource-id="RES-004"]'), '查看已有计划');
  assert.equal(await plan.getAttribute('data-plan-id'), planId);
  await click(plan, '确认发布计划');
  await click(page, '‹ 返回计划列表');
  assert.equal(await page.getByRole('table', { name: '计划列表' }).locator('tbody tr').count(), 1);
  await capture(page, '04-plan-list');
  await click(planRow(page, planId), '查看详情');
  await capture(page, '05-plan-detail');
  assert.equal(await plan.getByLabel('主转化漏斗').textContent(), '触达1查看0采纳0执行0完成0复盘0');
  assert.equal(await plan.getByLabel('促销复盘成效').count(), 0);

  await view(page, '门店手机端');
  const schedule = button(page, '安排 S08 促销模拟销售');
  await revealDemoControl(page, schedule);
  assert.equal(await schedule.isEnabled(), false);
  const tasks = await progress(page, '待处理');
  await click(tasks.getByRole('region', { name: '门店活动' }), '查看计划');
  await click(tasks.getByRole('region', { name: '门店活动' }), '采纳活动');
  assert.equal(await schedule.isEnabled(), false);
  const promotion = tasks.locator('[data-fulfillment-task-type="promotion"]');
  const taskId = await promotion.getAttribute('data-task-id');
  await click(promotion, '开始促销');
  assert.equal(await promotion.getAttribute('data-task-status'), 'working');
  assert.match(await promotion.textContent(), /开始库存 30 瓶 · 模拟成交价 ¥4\/瓶/);
  await useDemoTool(page, '安排 S08 促销模拟销售');
  assert.equal(await schedule.isEnabled(), false);
  const next = page.getByLabel('下一步事件', { exact: true });
  assert.match(await next.textContent(), /促销模拟销售 2 瓶 · ¥4\/瓶/);
  await click(next, '推进至此事件');
  assert.match(await next.textContent(), /促销模拟销售 3 瓶 · ¥4\/瓶/);
  await useDemoTool(page, '推进至活动结束（D7）');
  assert.equal(await next.count(), 0);
  await click(promotion, '完成促销');
  const review = tasks.locator(`[data-promotion-review="${taskId}"]`);
  assert.equal(await review.getAttribute('data-evaluation-status'), 'ready');
  assert.match(await review.textContent(), /对照期销量0 瓶活动期售出18 瓶销量变化\+18 瓶销量增长率—/);
  assert.match(await review.textContent(), /开始库存30 瓶余货12 瓶库存变化-18 瓶库存减少比例60%/);
  assert.match(await review.textContent(), /销售额¥72已售成本¥54毛利¥18新增采购¥0/);
  if (await button(page, '演示工具').getAttribute('aria-expanded') === 'true') await click(page, '演示工具');
  await capture(page, '08-mobile', { mobile: true, target: review, keepVisible: button(review, '确认促销复盘') });
  await click(review, '确认促销复盘');
  assert.equal(await review.getAttribute('data-evaluation-status'), 'evaluated');

  await view(page, '经营智能体中台');
  await module(page, '效果评估');
  const hub = page.locator(`[data-promotion-review="${taskId}"]`);
  assert.equal(await hub.getAttribute('data-evaluation-status'), 'evaluated');
  assert.match(await hub.textContent(), /销售额¥72已售成本¥54毛利¥18新增采购¥0/);
  await view(page, '彩华平台运营');
  await openPlan(page, planId);
  assert.equal(await plan.getByLabel('主转化漏斗').textContent(), '触达1查看1采纳1执行1完成1复盘1');
  assert.equal(await plan.locator('[data-execution-store="STORE-001"]').locator(`[data-task-id="${taskId}"]`).count(), 1);
  const results = plan.getByRole('region', { name: '促销复盘成效' });
  assert.match(await results.textContent(), /对照期销量0 瓶活动期销量18 瓶销量变化\+18 瓶增长率—/);
  assert.match(await results.textContent(), /库存变化30 → 12 瓶库存减少比例60%销售额¥72已售商品成本¥54已售毛利¥18新增采购¥0/);
  assert.doesNotMatch(await plan.innerText(), internalStoreCopy);
  await capture(page, '06-promotion-review', { target: results });
  await module(page, '门店资产');
  await click(page.locator('[data-asset-store="STORE-001"]'), '查看门店档案');
  await archiveTab(page, '活动及历史成效');
  const history = page.locator(`[data-profile-plan="${planId}"]`).getByLabel('已确认活动成效');
  assert.match(await history.textContent(), /促销销量18 瓶销售额¥72已售毛利¥18/);
}));

test('S09 links the store archive, trial history and confirmed habits with live permissions', async context => testOnPage(context, async page => {
  await checkpoint(page, 'trial-review');
  await click(page, '确认试卖复盘');
  await click(page, '记住这个习惯');
  const profile = page.getByRole('region', { name: '门店经营档案' });
  const habits = profile.getByLabel('生效经营习惯');
  const openProfile = async () => {
    await view(page, '彩华平台运营');
    await module(page, '门店资产');
    await click(page.locator('[data-asset-store="STORE-001"]'), '查看门店档案');
  };
  const ownerHabits = async () => {
    await view(page, '门店手机端');
    await module(page, '我的');
    await pane(page, '经营习惯');
  };
  await openProfile();
  const profileTabs = section(page, '门店档案标签');
  assert.deepEqual(await profileTabs.getByRole('button').allTextContents(), ['经营概况', '货盘与诊断', '采购及任务', '经营习惯', '活动及历史成效']);
  assert.match(await profile.textContent(), /幸福里社区便利店/);
  assert.doesNotMatch(await profile.innerText(), internalStoreCopy);
  await capture(page, '07-store-profile');
  await archiveTab(page, '经营习惯');
  assert.match(await habits.textContent(), /新品首次试卖最多 1 箱/);
  await archiveTab(page, '活动及历史成效');
  const trial = profile.locator('[data-profile-plan]');
  const planId = await trial.getAttribute('data-profile-plan');
  assert.match(await trial.textContent(), /80%.*¥72.*¥24/);
  await click(trial, '查看计划详情');
  assert.equal(await page.locator('article[data-plan-id]').getAttribute('data-plan-id'), planId);
  await module(page, '门店资产');
  await click(page.locator('[data-asset-store="STORE-001"]'), '查看门店档案');
  await click(page, '‹ 返回门店列表');
  assert.equal(await page.locator('article[data-asset-store]').count(), 3);

  const active = page.locator('[data-memory-status="active"]');
  await ownerHabits();
  await click(active, '修改');
  const habit = page.getByRole('dialog', { name: '新品第一次进多少' });
  await habit.getByLabel('首次试卖上限（箱）').fill('2');
  await click(habit, '保存');
  await openProfile();
  await archiveTab(page, '经营习惯');
  assert.match(await habits.textContent(), /新品首次试卖最多 2 箱/);
  await ownerHabits();
  await page.getByLabel('采购与收货', { exact: true }).uncheck();
  await openProfile();
  await archiveTab(page, '经营习惯');
  assert.match(await profile.textContent(), /采购习惯未授权/);
  assert.doesNotMatch(await profile.textContent(), /首次试卖最多 2 箱|¥800|¥150/);
  await ownerHabits();
  await page.getByLabel('采购与收货', { exact: true }).check();
  await page.getByLabel('运营活动与复盘', { exact: true }).uncheck();
  await openProfile();
  await archiveTab(page, '经营习惯');
  assert.match(await profile.textContent(), /经营习惯未授权/);
  await archiveTab(page, '活动及历史成效');
  assert.doesNotMatch(await profile.textContent(), /售罄率 80%|¥72|¥24/);
  assert.equal(await trial.count(), 0);
  await ownerHabits();
  await page.getByLabel('运营活动与复盘', { exact: true }).check();
  await click(active, '不再使用');
  await openProfile();
  await archiveTab(page, '经营习惯');
  assert.doesNotMatch(await profile.textContent(), /首次试卖最多 [12] 箱/);
}));
