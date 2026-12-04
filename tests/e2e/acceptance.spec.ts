import { expect, test, type Page } from '@playwright/test';

function shell(page: Page) {
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const askView = () => btn('经营问答').click();
  const ask = async (text: string) => {
    await page.getByLabel('向助手提问').fill(text);
    await btn('发送经营问题').click();
  };
  const openProduct = async (name: string) => {
    await btn('货盘').click();
    await page.getByRole('region', { name: '货盘档案' }).getByRole('button', { name: new RegExp(name) }).click();
    return page.getByRole('region', { name: '商品档案' });
  };
  const console = () => page.getByText('模拟控制台', { exact: true }).click();
  return { btn, askView, ask, openProduct, console };
}

test('问答共享补货、区域诊断和外采确认，适配窄屏', async ({ page }) => {
  const ui = shell(page);
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/');
  await ui.askView();
  await ui.btn('查看日常补货建议').click();
  const answer = page.getByRole('region', { name: '问答结果' });
  await expect(answer).toContainText('按箱取整 3 箱');
  await expect(answer).toContainText('预计 108 元');
  await ui.btn('查看补货建议').click();
  await expect(page.getByRole('heading', { name: '日常补货', exact: true })).toBeVisible();

  await ui.btn('今日').click();
  await ui.askView();
  await ui.ask('看一下冷柜区诊断');
  await expect(answer).toContainText('冷柜区');
  await ui.btn('进入经营诊断').click();
  await expect(ui.btn('区域诊断')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('诊断区域')).toHaveValue('LOC-003');
  await ui.btn('今日').click();
  await ui.askView();
  await ui.ask('饮用水外采12瓶已到货');
  await expect(answer).toContainText('12瓶 · 已到货');
  await ui.btn('取消预览').click();
  await ui.ask('饮用水外采12瓶已到货');
  await ui.btn('确认录入报备').click();
  await expect(answer).toContainText('报备已录入');
  const stock = await ui.openProduct('农夫山泉饮用水');
  await expect(stock).toContainText('有效总库存18瓶');
  await ui.btn('任务').click();
  await ui.btn('外部采购').click();
  await ui.btn('确认这笔外部采购').click();
  await ui.openProduct('农夫山泉饮用水');
  await expect(stock).toContainText('有效总库存30瓶');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('故事线预览、原会话导出、错误与有效恢复', async ({ page }) => {
  const ui = shell(page);
  await page.goto('/');
  await ui.btn('推进 1 天').click();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  await ui.console();
  const downloaded = page.waitForEvent('download');
  await ui.btn('导出当前快照').click();
  const snapshot = await (await downloaded).path();
  expect(snapshot).toBeTruthy();

  await page.getByLabel('故事线检查点').selectOption('b-verification');
  await ui.btn('预览加载检查点').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('冰红茶实盘草稿已保存');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  await ui.btn('预览加载检查点').click();
  await ui.btn('确认加载检查点').click();
  await expect(page.getByLabel('样板门店')).toHaveValue('STORE-002');
  await expect(page.locator('time')).toContainText('2026-09-28 09:00');
  await page.getByRole('button', { name: /重点盘点 统一冰红茶 草稿/ }).click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await expect(page.getByRole('region', { name: '账实差异预览' })).toContainText('-5瓶');
  await ui.btn('确认并更新货盘').click();

  await ui.console();
  await page.getByLabel('导入快照').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ invalid') });
  await ui.btn('确认恢复快照').click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('样板门店')).toHaveValue('STORE-002');
  await page.getByLabel('导入快照').setInputFiles(snapshot!);
  await ui.btn('确认恢复快照').click();
  await expect(page.getByText('已恢复此快照。', { exact: true })).toBeVisible();
  await expect(page.getByLabel('样板门店')).toHaveValue('STORE-001');
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  await page.reload();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
});

test('模拟销售、下次到货及过期下架由实际业务更新事实', async ({ page }) => {
  const ui = shell(page);
  await page.goto('/');
  await ui.console();
  await page.getByLabel('模拟销售商品').selectOption('SKU-001');
  const units = page.getByLabel('模拟销售数量（瓶）');
  await units.fill('99');
  await ui.btn('预览模拟销售').click();
  await ui.btn('确认模拟销售').click();
  await expect(page.getByRole('alert')).toContainText('不能超过可售库存');
  await units.fill('5');
  await ui.btn('预览模拟销售').click();
  await ui.btn('确认模拟销售').click();
  await expect(page.getByText('模拟销量已登记。')).toBeVisible();
  await ui.btn('预览下一笔到货').click();
  await expect(page.getByRole('region', { name: '模拟操作预览' })).toContainText('2026-09-28 15:00');
  await ui.btn('确认模拟到货').click();
  await expect(page.locator('time')).toContainText('2026-09-28 15:00');
  await ui.console();
  const stock = await ui.openProduct('农夫山泉饮用水');
  await expect(stock).toContainText('有效总库存13瓶');
  await ui.btn('返回商品列表').click();
  await page.getByRole('button', { name: /纯牛奶/ }).click();
  await expect(stock).toContainText('有效总库存42盒');
  await expect(stock).toContainText('已确认在途0盒');

  for (let day = 0; day < 4; day++) await ui.btn('推进 1 天').click();
  await ui.btn('返回商品列表').click();
  await page.getByRole('button', { name: /芒果布丁/ }).click();
  await expect(stock).toContainText('有效总库存24杯');
  await ui.btn('隔离过期批次').click();
  await expect(stock).toContainText('6杯 · 已隔离');
  await ui.btn('登记下架损耗').click();
  await ui.btn('确认过期下架').click();
  await expect(stock).toContainText('有效总库存18杯');
});

test('彩华表单改变适配门店及固化条件，桌面窄屏导航与权限正常', async ({ page }) => {
  const ui = shell(page);
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/');
  await ui.btn('彩华运营端').click();
  await ui.btn('资源与策略').click();
  await page.getByRole('button', { name: /社区店无糖茶试卖 RES-003/ }).click();
  const matching = page.getByLabel('适配结果');
  await expect(matching).toContainText('2 家适配');
  await page.getByText('配置活动条件', { exact: true }).click();
  await page.getByLabel('活动预算要求（元）').fill('100');
  await page.getByLabel('试卖箱报价（元）').fill('65');
  await page.getByLabel('售罄率目标（%）').fill('75');
  await page.getByLabel('补充参与条件').fill('需冷柜旁陈列');
  await page.getByLabel('复盘反馈指标').fill('七日售罄率');
  await expect(matching).toContainText('1 家适配');
  await expect(matching.getByRole('listitem', { name: '翠湖邻里便利店' }).getByRole('checkbox')).toBeDisabled();
  await ui.btn('保存计划草稿').click();
  await ui.btn('发布计划').click();
  await ui.btn('确认发布计划').click();
  await expect(page.getByRole('region', { name: '运营计划详情' })).toContainText('资源价格¥65.00 / 箱');

  await ui.btn('门店手机端').click();
  await ui.btn('任务').click();
  await ui.btn('彩华活动').click();
  await page.getByRole('button', { name: /社区店无糖茶试卖 彩华商业推广/ }).click();
  const activity = page.getByRole('region', { name: '门店活动详情' });
  for (const term of ['采购价格¥65.00 / 箱', '售罄目标75%', '补充参与条件需冷柜旁陈列', '复盘反馈指标七日售罄率']) {
    await expect(activity).toContainText(term);
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test('问答确认补架与原任务共同更新货架和后仓', async ({ page }) => {
  const ui = shell(page);
  await page.goto('/');
  await ui.console();
  await page.getByLabel('故事线检查点').selectOption('b-verification');
  await ui.btn('预览加载检查点').click();
  await ui.btn('确认加载检查点').click();
  await page.getByRole('button', { name: /重点盘点 统一冰红茶 草稿/ }).click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await ui.btn('确认并更新货盘').click();
  await ui.btn('任务').click();
  await page.getByLabel('建议类别').selectOption('shelf_transfer');
  await page.getByRole('button', { name: /统一冰红茶 · 店内补架/ }).click();
  await ui.btn('采纳建议').click();
  await expect(ui.btn('查看关联任务')).toBeVisible();
  await expect(page.getByLabel('样板门店')).toHaveValue('STORE-002');
  await ui.btn('今日').click();
  await ui.askView();
  await ui.ask('统一冰红茶已补架12瓶');
  await expect(page.getByRole('region', { name: '问答结果' })).toContainText('从后仓转到货架 12 瓶');
  await ui.btn('确认执行补架').click();
  await expect(page.getByText('补架已确认，位置库存和任务已更新。')).toBeVisible();
  const stock = await ui.openProduct('统一冰红茶');
  for (const value of ['有效总库存25瓶', '常温饮料区12瓶', '后仓13瓶']) await expect(stock).toContainText(value);
  await ui.btn('任务').click();
  await ui.btn('执行任务').click();
  await page.getByRole('button', { name: /统一冰红茶 · 店内补架/ }).click();
  await expect(page.getByRole('region', { name: '任务详情' })).toContainText('已完成');
});

test('运营总览、门店分群和跟进与中台决策统计共用记录', async ({ page }) => {
  const ui = shell(page);
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/');
  await ui.btn('我的').click();
  await page.getByLabel('常规覆盖（天）').fill('4');
  await ui.btn('保存经营约束').click();
  await ui.btn('今日').click();
  await ui.btn('日常补货').click();
  await page.getByRole('button', { name: /农夫山泉饮用水 · 日常补货/ }).click();
  const recommendation = page.getByRole('region', { name: '建议详情' });
  await expect(recommendation).toContainText('建议采购5 箱');
  await page.getByRole('button', { name: '农夫山泉饮用水减一' }).click();
  await ui.btn('采纳并加入采购草稿').click();

  await ui.btn('经营智能体中台').click();
  await ui.btn('效果评估').click();
  const decision = page.getByRole('region', { name: '建议及执行统计' });
  await expect(decision).toContainText('建议采纳1');
  await expect(decision).toContainText('确认改量1');
  await page.getByText(/经营规则变更 ·/).click();
  await expect(decision).toContainText('经营约束调整');

  await ui.btn('彩华运营端').click();
  const overview = page.getByRole('region', { name: '运营范围' });
  await expect(overview).toContainText('近 7 日活跃1');
  await expect(overview).toContainText('只读参照样本20');
  await page.getByText('经营问题分布', { exact: true }).click();
  await expect(overview).toContainText('账实差异需核验');
  await ui.btn('浏览授权门店').click();
  await page.getByText(/授权门店列表 · 3 家/).click();
  await ui.btn('华东 · 社区便利店 · 2 家').click();
  await expect(page.getByLabel('门店区域')).toHaveValue('华东');
  await page.getByLabel('搜索门店').fill('翠湖');
  await page.getByRole('button', { name: /翠湖邻里便利店 华东/ }).click();
  const follow = page.getByRole('region', { name: '门店跟进' });
  await expect(follow).toContainText('翠湖邻里便利店');
  await page.getByLabel('门店跟进记录').fill('约定周五复核饮料区库存');
  await ui.btn('保存跟进记录').click();
  await expect(follow.getByRole('listitem')).toContainText('约定周五复核饮料区库存');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
