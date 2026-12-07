import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server;
let browser;
let origin;
const channel = process.env.DEMO_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined);

before(async () => {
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
const module = (page, name) => click(section(page, name === '今日' || name === '货盘' || name === '任务' || name === '我的' ? '门店主导航' : '工作台主导航'), name);
const pane = (page, name) => click(section(page, '模块页面'), name);
const sum = (page, name) => page.locator('summary, button.store-disclosure').filter({ hasText: name }).first().click();
const stock = (page, sku) => page.locator(`.fact-row[data-sku="${sku}"]`);
const recommendation = (page, sku, kind) => page.locator(`[data-sku="${sku}"][data-type="${kind}"]`);
const check = (parent, label) => parent.getByLabel(label).check();
const choose = (parent, label, value) => parent.getByLabel(label, { exact: true }).selectOption(value);
const internalStoreCopy = /\b(?:SKU|STORE|LOC|RES|PEER)-\d+\b|\b(?:order|task|event|memory)-event-|(?:建议|档案|规则)版本|\bP2\b/;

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

async function actions(page) {
  await module(page, '任务');
  await pane(page, '经营动作');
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

async function quoteToCart(page, sku, kind) {
  const rec = recommendation(page, sku, kind);
  if (kind !== 'replenish') await opened(rec);
  const names = { replenish: '加入进货清单', trial: '加入试卖清单' };
  await click(rec, names[kind]);
  const bag = page.getByRole('dialog', { name: '进货清单' });
  if (!await bag.isVisible()) await click(page.getByLabel('待下单的进货清单'), '去悦合集下单');
  await submitPlatformOrder(page);
}

async function holidayPlan(page) {
  await module(page, '今日');
  await click(page, '国庆备货');
  return page.getByRole('region', { name: '国庆假期备货' });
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
  const bag = page.getByRole('dialog', { name: '进货清单' });
  await click(bag, '确认清单，去悦合集下单');
  const platform = page.getByRole('dialog', { name: '悦合集 · 确认订单' });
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
  const today = page.getByRole('region', { name: '今日经营简报' });
  const quickWater = today.locator('[data-sku="SKU-001"][data-type="replenish"]');
  assert.match(await quickWater.textContent(), /3 箱.*¥108/);
  assert.doesNotMatch(await today.textContent(), internalStoreCopy);
  await click(page, '问一问 AI 助手');
  await click(page, '今天补什么');
  await choose(page, '问答商品', 'SKU-001');
  await click(page, '查询或预览');
  assert.match(await page.getByRole('article', { name: '问答结果' }).textContent(), /3 箱.*¥108/);
  await click(page.getByRole('dialog', { name: '问一问 AI 助手' }), '关闭');
  await actions(page);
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
  await click(quickWater, '加入进货清单');
  await click(page.getByRole('dialog', { name: '进货清单' }), '确认清单，去悦合集下单');
  const platform = page.getByRole('dialog', { name: '悦合集 · 确认订单' });
  assert.equal(await platform.locator('[data-cart-status]').getAttribute('data-cart-status'), 'confirmed');
  const cartId = await platform.locator('[data-cart-id]').getAttribute('data-cart-id');
  await click(platform, '暂不提交，返回 AI 助手');
  assert.doesNotMatch(await page.locator('.mobile-stage').textContent(), internalStoreCopy);
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^0 瓶/);
  await click(page, '盘点记录');
  assert.equal(await page.getByRole('region', { name: '盘点历史' }).count(), 0);
  await actions(page);
  await click(page, '暂停进货');
  const pause = recommendation(page, 'SKU-004', 'pause');
  await opened(pause);
  await click(pause, '确认暂停 14 天');
  await click(page, '促销活动');
  const expiry = recommendation(page, 'SKU-005', 'expiry');
  assert.match(await expiry.textContent(), /6 杯/);
  assert.match(await expiry.textContent(), /清货参考/);
  assert.doesNotMatch(await expiry.textContent(), internalStoreCopy);
  await click(page.getByLabel('待下单的进货清单'), '去悦合集下单');
  const savedCart = page.getByRole('dialog', { name: '进货清单' }).locator('[data-cart-id]');
  assert.equal(await savedCart.getAttribute('data-cart-id'), cartId);
  assert.equal(await savedCart.getAttribute('data-cart-status'), 'confirmed');
  await click(savedCart, '去悦合集下单');
  assert.equal(await platform.locator('[data-cart-id]').getAttribute('data-cart-id'), cartId);
  await click(platform, '暂不提交，返回 AI 助手');
  await pane(page, '任务中心');
  await click(page, '待处理');
  await click(page, '店内待办');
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
  const today = page.getByRole('region', { name: '今日经营简报' });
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
    await click(receipt, '返回今日经营');
    await page.reload();
    await module(page, '货盘');
    assert.match(await tea.locator('[data-position-id="LOC-001"]').textContent(), new RegExp(`常温饮料区${shelf} 瓶`));
    assert.match(await tea.locator('[data-position-id="LOC-005"]').textContent(), new RegExp(`后仓${backroom} 瓶`));
    assert.match(await tea.locator('[data-fact="effective"]').textContent(), /^25 瓶/);
    assert.match(await tea.locator('[data-fact="book"]').textContent(), /^30 瓶/);
    assert.match(await tea.locator('[data-fact="incoming"]').textContent(), /^30 瓶/);
  }
  await checkpoint(page, 'tea-audit');
  await click(await verifyTea(page), '稍后再补');
  await click(page, '问一问 AI 助手');
  const ask = page.getByRole('dialog', { name: '问一问 AI 助手' });
  await click(ask, '确认已补架');
  await choose(ask, '问答商品', 'SKU-002');
  await click(ask, '查询或预览');
  assert.match(await ask.getByRole('article', { name: '操作预览' }).textContent(), /12 瓶/);
  await click(ask, '确认执行');
  assert.equal(await button(ask, '确认执行').count(), 0);
  await click(ask, '关闭');
  await page.reload();
  await module(page, '货盘');
  assert.match(await tea.locator('[data-position-id="LOC-001"]').textContent(), /常温饮料区12 瓶/);
  assert.match(await tea.locator('[data-position-id="LOC-005"]').textContent(), /后仓13 瓶/);
  await module(page, '任务');
  await click(page, '已完成');
  const completed = page.locator('[data-fulfillment-task-type="shelf-transfer"]');
  assert.equal(await completed.getAttribute('data-task-status'), 'completed');
  await view(page, '彩华平台运营');
  await module(page, '门店资产');
  const store = page.locator('[data-asset-store="STORE-002"]');
  assert.match(await store.textContent(), /3\/7 · 42.9%/);
  await click(store, '查看门店档案');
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
  assert.match(await page.locator('.fact-history').textContent(), /72 瓶/);
  const water = stock(page, 'SKU-001');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /未知/);
  await beginCount(page, 'SKU-001');
  await readLocation(page, 'LOC-001', 8);
  await readLocation(page, 'LOC-005', null);
  await submitCount(page, false, true);
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /未知/);
  assert.match(await water.locator('[data-position-id="LOC-005"]').textContent(), /未知/);
  await beginCount(page, 'SKU-001');
  await readLocation(page, 'LOC-005', 16);
  await submitCount(page, true);
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^24 瓶/);
  assert.match(await water.locator('[data-fact="sales"]').textContent(), /未知|暂无销售记录/);
  assert.match(await page.getByLabel('库存核验覆盖').textContent(), /1 款.*总数待确认/);
  await actions(page);
  await sum(page, '补充估计销量');
  await page.getByLabel('估计日销量').fill('10');
  await check(page, '确认当前无在途');
  await click(page, '保存销量估计');
  const estimate = recommendation(page, 'SKU-001', 'estimate');
  assert.match(await estimate.textContent(), /1 箱/);
  assert.equal(await button(estimate, '加入进货清单').count(), 0);
  await view(page, '彩华平台运营');
  await module(page, '门店资产');
  await click(page.locator('[data-asset-store="STORE-003"]'), '查看门店档案');
  await pane(page, '货盘档案');
  assert.equal(await stock(page, 'SKU-001').count(), 0);
  assert.match(await page.locator('.fact-history').textContent(), /72 瓶/);
}));

test('S05 coordinates 14 boxes and advances real fulfillment to D10, with shared order IDs', async context => testOnPage(context, async page => {
  const plan = await holidayPlan(page);
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /14 箱.*¥504/);
  await page.setViewportSize({ width: 320, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await assertForecast(plan, 36);
  await page.setViewportSize({ width: 390, height: 900 });
  assert.match(await plan.locator('[data-holiday-total]').textContent(), /14 箱.*¥504/);
  assert.match(await plan.locator('[data-holiday-daily]').textContent(), /0 箱/);
  assert.match(await plan.locator('[data-holiday-additional]').textContent(), /14 箱.*¥504/);
  await module(page, '今日');
  await click(page, '日常进货');
  await quoteToCart(page, 'SKU-001', 'replenish');
  await holidayPlan(page);
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /11 箱.*¥396/);
  assert.match(await plan.locator('[data-holiday-total]').textContent(), /14 箱.*¥504/);
  assert.match(await plan.locator('[data-holiday-daily]').textContent(), /3 箱.*¥108/);
  assert.match(await plan.locator('[data-holiday-additional]').textContent(), /11 箱.*¥396/);
  await click(plan, '加入备货清单，去悦合集下单');
  await submitPlatformOrder(page);
  await module(page, '货盘');
  const water = stock(page, 'SKU-001');
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^336 瓶/);
  await useDemoTool(page, '安排日常与节日履约');
  assert.match(await page.getByLabel('下一步事件', { exact: true }).textContent(), /预计到货 48 瓶/);
  await click(page, '推进至此事件');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^66 瓶/);
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^288 瓶/);
  await module(page, '任务');
  await click(page, '进行中');
  await click(page, '采购订单');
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
  await pane(page, '任务中心');
  await click(page, '采购与订单');
  assert.equal(await partial.getAttribute('data-order-id'), orderId);
  await page.reload();
  for (let i = 0; i < 12; i++) await click(page, '推进至此事件');
  assert.equal(await button(page, '推进至此事件').count(), 0);
  await useDemoTool(page, '推进 1 天');
  await module(page, '货盘');
  assert.match(await water.locator('[data-fact="effective"]').textContent(), /^12 瓶/);
  assert.match(await water.locator('[data-fact="incoming"]').textContent(), /^0 瓶/);
  await module(page, '任务');
  await click(page, '已完成');
  await click(page, '采购订单');
  assert.equal(await page.locator('[data-fulfillment-task-type="purchase"][data-task-status="completed"]').count(), 2);
}));

async function startTrial(page) {
  await checkpoint(page, 'platform-trial');
  const plan = page.locator('[data-plan-id]').first();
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
  await module(page, '任务');
  await pane(page, '门店活动');
  await click(page, '查看计划');
  await click(page, '采纳此计划');
  await click(page, '查看进货清单');
  await submitPlatformOrder(page, planId);
  await chooseStore(page, 'STORE-002');
  await pane(page, '门店活动');
  await click(page, '查看计划');
  await page.getByLabel('拒绝原因（选填）').fill('本周暂不引入新品');
  await click(page, '拒绝此计划');
  await chooseStore(page, 'STORE-003');
  assert.equal(await page.locator('[data-store-plan]').count(), 0);
  await chooseStore(page, 'STORE-001');
  await useDemoTool(page, '推进 1 天');
  await pane(page, '任务中心');
  await click(page, '进行中');
  await click(page, '采购订单');
  const order = page.locator('[data-order-id]').first();
  const orderId = await order.getAttribute('data-order-id');
  await opened(order);
  await click(order, '开始配送');
  await order.getByRole('spinbutton').first().fill('15');
  await click(order, '确认本次收货或缺货');
  await click(page, '待处理');
  await click(page, '活动试卖');
  const trial = page.locator('[data-fulfillment-task-type="trial"]');
  await opened(trial);
  const taskId = await trial.getAttribute('data-task-id');
  await click(trial, '开始试卖');
  await click(page, '进行中');
  await click(page, '活动试卖');
  assert.equal(await trial.getAttribute('data-task-id'), taskId);
  assert.equal(await trial.getAttribute('data-task-status'), 'working');
  return { planId, orderId, taskId };
}

test('S06 publishes a shared plan, captures A and B responses, and displays a 50% funnel', async context => testOnPage(context, async page => {
  const ids = await startTrial(page);
  await view(page, '彩华平台运营');
  await module(page, '执行与成效');
  const plan = page.locator('[data-plan-id]');
  assert.equal(await plan.getAttribute('data-plan-id'), ids.planId);
  const funnel = await plan.getByLabel('计划漏斗').textContent();
  for (const term of ['符合2', '触达2', '查看2', '采纳1', '拒绝1', '开始试卖1', '采纳率50%', '实收金额¥60']) assert.ok(funnel.includes(term), term);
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
  await module(page, '门店资产');
  assert.equal(await page.locator('article[data-asset-store]:visible').count(), 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.match(await page.getByText('只读合成样本 · 20 家', { exact: true }).textContent(), /20 家/);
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
  await click(page, '确认顾客需求和约束');
  await actions(page);
  await click(page, '新品试卖');
  const nextTrial = recommendation(page, 'SKU-009', 'trial');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await useDemoTool(page, '模拟销售');
  await sum(page, '模拟销售登记');
  const taskCenter = page.getByRole('region', { name: '统一任务中心' });
  await taskCenter.getByRole('combobox').selectOption('SKU-006');
  for (const [index, units] of [2, 1, 2, 1, 2, 2, 2].entries()) {
    if (index) await useDemoTool(page, '推进 1 天');
    await taskCenter.getByLabel('售出数量（零售单位）').fill(String(units));
    await click(taskCenter, '确认模拟销售');
  }
  await useDemoTool(page, '推进 1 天');
  await click(page, '进行中');
  await click(page, '活动试卖');
  const task = page.locator('[data-fulfillment-task-type="trial"]');
  await opened(task);
  await click(task, '完成任务');
  assert.equal(await button(taskCenter, '已完成').getAttribute('aria-pressed'), 'true');
  assert.equal(await button(taskCenter, '活动试卖').getAttribute('aria-pressed'), 'true');
  const review = page.locator('[data-evaluation-status]');
  await opened(review);
  await click(review, '确认试卖复盘');
  assert.equal(await review.getAttribute('data-evaluation-status'), 'evaluated');
  const observed = await review.textContent();
  for (const term of ['实收15', '已售12', '余货3', '售罄率80%', '销售收入¥72', '已售毛利¥24', '余货成本¥12']) assert.ok(observed.includes(term), term);
  await click(page, '记住这个习惯');
  await actions(page);
  await click(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /1 箱/);
  await view(page, '经营智能体中台');
  await module(page, '决策与任务');
  const trace = page.locator('[data-trace-recommendation*="trial/SKU-009"]').first();
  await opened(trace);
  assert.match(await trace.textContent(), /实际记忆引用 memory-/);
  const usedMemory = await trace.getByText(/实际记忆引用/).locator('code').textContent();
  await page.getByRole('button', { name: /^记忆引用/ }).click();
  assert.ok((await page.getByRole('table', { name: '建议实际引用' }).textContent()).includes(usedMemory));
  await module(page, '效果评估');
  assert.equal(await page.locator('[data-evaluation-status="evaluated"]').count(), 1);
  await view(page, '门店手机端');
  await module(page, '我的');
  await pane(page, '经营习惯');
  const active = page.locator('[data-memory-status="active"]');
  await opened(active);
  const memoryId = await active.getAttribute('data-memory-id');
  assert.ok(usedMemory.startsWith(`${memoryId}/`));
  const priorVersions = page.locator(`[data-memory-id="${memoryId}"][data-memory-status="corrected"]`);
  const initialVersions = await priorVersions.count();
  await click(active, '纠正箱数');
  await active.getByLabel('纠正后的箱数').fill('2');
  await click(active, '确认纠正');
  assert.equal(await active.getAttribute('data-memory-id'), memoryId);
  assert.equal(await priorVersions.count(), initialVersions + 1);
  assert.match(await active.textContent(), /首次试卖最多 2 箱/);
  await actions(page);
  await click(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await module(page, '我的');
  await pane(page, '经营习惯');
  await opened(active);
  await click(active, '纠正箱数');
  await active.getByLabel('纠正后的箱数').fill('1');
  await click(active, '确认纠正');
  await opened(active);
  await click(active, '撤回记忆');
  await actions(page);
  await click(page, '新品试卖');
  assert.match(await nextTrial.textContent(), /2 箱/);
  await quoteToCart(page, 'SKU-009', 'trial');
}));

test('R6 four narrow widths, checkpoint reset and recovery, and explicit external purchase confirmation', async context => testOnPage(context, async page => {
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await section(page, '门店主导航').getByRole('button').count(), 4);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `viewport ${width}`);
  }
  await click(page, '问一问 AI 助手');
  await click(page, '其他渠道进货登记');
  await click(page, '查询或预览');
  assert.match(await page.getByRole('article', { name: '操作预览' }).textContent(), /外采草稿/);
  await click(page.getByRole('dialog', { name: '问一问 AI 助手' }), '关闭');
  await actions(page);
  await sum(page, '其他渠道进货登记（非悦合集下单）');
  assert.equal(await button(page, '确认报备').count(), 0);
  await module(page, '今日');
  await click(page, '问一问 AI 助手');
  await click(page, '其他渠道进货登记');
  await click(page, '查询或预览');
  await click(page, '确认执行');
  await click(page, '确认报备');
  await click(page.getByRole('dialog', { name: '问一问 AI 助手' }), '关闭');
  await module(page, '货盘');
  assert.match(await stock(page, 'SKU-001').locator('[data-fact="incoming"]').textContent(), /^24 瓶/);
  await checkpoint(page, 'trial-review');
  const reviewCenter = page.getByRole('region', { name: '统一任务中心' });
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

test('R6 authorization changes affect the historical view and simulation weather changes the live quote', async context => testOnPage(context, async page => {
  await checkpoint(page, 'platform-trial');
  const plan = page.locator('[data-plan-id]');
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
  await module(page, '执行与成效');
  assert.match(await match.textContent(), /门店未授权采购明细/);
  assert.doesNotMatch(await match.textContent(), /¥80|建议 1 箱|demand-STORE-002-1/);
  await view(page, '门店手机端');
  await chooseStore(page, 'STORE-001');
  const holiday = await holidayPlan(page);
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /14 箱/);
  const budget = holiday.getByLabel('本轮采购预算（元）');
  const budgetProgress = holiday.getByRole('progressbar', { name: '本次节日进货占可用预算' });
  const holidayCheckout = button(holiday, '加入备货清单，去悦合集下单');
  await budget.fill('100');
  await budget.press('Enter');
  assert.match(await holiday.textContent(), /超出可用预算/);
  assert.match(await holiday.textContent(), /当前预算最多可买 2 箱/);
  assert.equal(await budgetProgress.evaluate(progress => progress.position), 1);
  assert.equal(await holidayCheckout.isDisabled(), true);
  await budget.fill('800');
  await budget.press('Enter');
  assert.doesNotMatch(await holiday.textContent(), /超出可用预算/);
  assert.equal(await budgetProgress.evaluate(progress => progress.position), 504 / 800);
  assert.equal(await holidayCheckout.isEnabled(), true);
  await click(holiday, '炎热');
  await assertForecast(holiday, 42);
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /16 箱/);
  await click(holiday, '降雨');
  await assertForecast(holiday, 30);
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /12 箱/);
  await click(holiday, '常态');
  await assertForecast(holiday, 36);
  const weather = page.getByLabel('模拟控制台').getByLabel('模拟天气', { exact: true });
  await revealDemoControl(page, weather);
  await weather.selectOption('hot');
  assert.match(await recommendation(page, 'SKU-001', 'holiday').textContent(), /16 箱/);
  await assertForecast(holiday, 42);
  await module(page, '今日');
  await click(page, '问一问 AI 助手');
  await click(page, '区域检查');
  await choose(page, '问答区域', 'LOC-001');
  await click(page, '查询或预览');
  await click(page, '前往区域诊断');
  assert.equal(await page.getByLabel('诊断区域', { exact: true }).inputValue(), 'LOC-001');
}));

test('R6 shows the resource target and actual feedback metric names before a plan is published', async context => testOnPage(context, async page => {
  await checkpoint(page, 'platform-trial');
  const draft = page.locator('[data-plan-id][data-plan-revision="1"]').first();
  const initialPlanId = await draft.getAttribute('data-plan-id');
  const confirmation = draft.getByRole('region', { name: '发布前核对' });
  assert.match(await confirmation.textContent(), /预期目标.*售罄率至少 70%/);
  assert.match(await confirmation.textContent(), /反馈指标.*触达.*查看.*采纳.*拒绝.*开始试卖.*已复盘.*采纳率.*草稿金额.*已确认采购.*实收金额/);
  await click(draft, '确认发布计划');
  const funnel = draft.getByLabel('计划漏斗');
  assert.match(await funnel.textContent(), /触达2查看0采纳0拒绝0开始试卖0已复盘0采纳率—/);
  await click(draft, '撤回此版本');
  await click(draft, '创建下一版本');
  const nextDraft = page.locator(`[data-plan-id="${initialPlanId}"][data-plan-revision="2"]`);
  const previous = page.locator(`[data-plan-id="${initialPlanId}"][data-plan-revision="1"]`);
  assert.equal(await button(nextDraft, '确认发布计划').isEnabled(), true);
  assert.match(await previous.textContent(), /历史记录/);
  assert.match(await previous.textContent(), /已撤回/);
  assert.equal(await button(previous, '确认发布计划').count(), 0);

  await module(page, '资源与策略');
  const resource = page.locator('[data-resource-id="RES-004"]');
  await click(resource, '创建计划草稿');
  const promotion = page.locator('[data-plan-id]').first().getByRole('region', { name: '发布前核对' });
  assert.match(await promotion.textContent(), /该资源未设置量化目标/);
  assert.match(await promotion.textContent(), /开始执行/);
  assert.doesNotMatch(await promotion.textContent(), /至少 70%|开始试卖/);
}));
