import { expect, test, type Page } from '@playwright/test';

function decisionFlow(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const suggestion = (name: string) => page.getByRole('button', { name: new RegExp(name) });
  const details = page.getByRole('region', { name: '建议详情' });
  const cart = page.getByRole('article', { name: '采购草稿详情' });
  const category = (kind: string) => page.getByLabel('建议类别').selectOption(kind);
  const daily = async () => {
    await button('今日').click();
    await button('日常补货').click();
    await suggestion('农夫山泉饮用水 · 日常补货').click();
  };
  const seasonal = async () => {
    await button('今日').click();
    await button('节日备货').click();
    await suggestion('农夫山泉饮用水 · 节日备货').click();
  };
  return { button, suggestion, details, cart, category, daily, seasonal };
}

test('S01 无盘点即可补货，调整量、草稿与暂停单独记录', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await flow.daily();
  await expect(flow.details).toContainText('建议采购3 箱');
  await expect(flow.details).toContainText('建议金额¥108.00');
  await expect(flow.details).toContainText('需求时窗合计 90 瓶，当前可售 18 瓶。');
  const suggestionId = await flow.details.locator('.demo-data-id').first().textContent();

  await page.getByRole('button', { name: '农夫山泉饮用水减一' }).click();
  await flow.button('采纳并加入采购草稿').click();
  await expect(flow.details).toContainText('确认采购2 箱');
  await flow.button('查看采购草稿').click();
  await expect(flow.cart).toContainText('2 箱 · 48瓶');
  await expect(flow.cart).toContainText('草稿总金额¥72.00');
  await page.getByRole('button', { name: '农夫山泉饮用水加一' }).click();
  await expect(flow.cart).toContainText('草稿总金额¥108.00');
  await flow.button('店主确认草稿').click();
  await expect(flow.cart).toContainText('已确认 · 待下单');

  await flow.button('货盘').click();
  await flow.suggestion('农夫山泉饮用水').click();
  const product = page.getByRole('region', { name: '商品档案' });
  await expect(product).toContainText('有效总库存18瓶');
  await expect(product).toContainText('已确认在途0瓶');
  await flow.button('任务').click();
  await flow.button('经营建议').click();
  await flow.category('pause');
  await flow.suggestion('冰糖雪梨饮料 · 暂停进货').click();
  await expect(flow.details).toContainText('建议周期14 天');
  await flow.button('采纳建议').click();
  await expect(flow.details).toContainText('到期复核 · 2026-10-12');

  await flow.button('任务').click();
  await flow.button('经营建议').click();
  await flow.category('expiry');
  await flow.suggestion('芒果布丁 · 批次效期').click();
  await expect(flow.details).toContainText('涉及数量6杯');
  await expect(flow.details).toContainText('P2 扩展');

  await flow.button('经营智能体中台').click();
  await flow.button('决策与任务').click();
  await page.getByLabel('建议状态').selectOption('history');
  await flow.category('replenish');
  await flow.suggestion('农夫山泉饮用水 · 日常补货').click();
  await expect(flow.details.locator('.demo-data-id').first()).toHaveText(suggestionId!);
  await expect(flow.details).toContainText('规则版本retail-decision-v1');
  await expect(flow.details).toContainText('确认采购2 箱');
  await flow.button('彩华运营端').click();
  await flow.button('经营机会').click();
  await page.getByLabel('建议状态').selectOption('history');
  await flow.category('replenish');
  await flow.suggestion('农夫山泉饮用水 · 日常补货').click();
  await expect(flow.details.locator('.demo-data-id').first()).toHaveText(suggestionId!);
  await expect(flow.details.getByRole('button', { name: '采纳并加入采购草稿' })).toHaveCount(0);
});

test('S05 节日天气、预算和日常承诺重算同一采购需求', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await flow.seasonal();
  await expect(flow.details).toContainText('建议采购14 箱');
  await expect(flow.details).toContainText('建议金额¥504.00');
  await expect(flow.details).toContainText('需求时窗合计 342 瓶');
  await page.getByText('计算与版本', { exact: true }).click();
  await expect(page.getByRole('table', { name: '逐日库存预测' }).getByRole('row')).toHaveCount(11);

  await page.getByLabel('模拟天气').selectOption('rain');
  await expect(flow.details).toContainText('已失效');
  await flow.button('查看最新版本').click();
  await expect(flow.details).toContainText('建议采购12 箱');
  await page.getByLabel('模拟天气').selectOption('normal');
  await flow.button('查看最新版本').click();
  await expect(flow.details).toContainText('建议采购14 箱');

  await flow.button('返回建议列表').click();
  await page.getByText('采购预算 · ¥800.00', { exact: true }).click();
  await page.getByLabel('采购预算（元）').fill('100');
  await flow.button('保存采购预算').click();
  await flow.suggestion('农夫山泉饮用水 · 节日备货').click();
  await expect(flow.details).toContainText('超出采购预算');
  await flow.button('返回建议列表').click();
  await page.getByText('采购预算 · ¥100.00', { exact: true }).click();
  await page.getByLabel('采购预算（元）').fill('800');
  await flow.button('保存采购预算').click();

  await flow.daily();
  await flow.button('采纳并加入采购草稿').click();
  await flow.button('查看采购草稿').click();
  await flow.button('店主确认草稿').click();
  await flow.seasonal();
  await expect(flow.details).toContainText('建议采购11 箱');
  await expect(flow.details).toContainText('建议金额¥396.00');
  await expect(flow.details).toContainText('已确认内部承诺 72 瓶');
  await flow.button('采购草稿').click();
  await flow.button('取消此草稿').click();
  await flow.button('确认取消草稿').click();
  await expect(flow.cart).toContainText('已取消');
  await flow.seasonal();
  await expect(flow.details).toContainText('建议采购14 箱');
});

test('S02 冰红茶实盘后建议补架，新增采购为零', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await page.getByLabel('样板门店').selectOption('STORE-002');
  await flow.suggestion('统一冰红茶 · 账实差异需核验').click();
  await flow.button('核对这款商品').click();
  await flow.button('开始盘点').click();
  await page.getByLabel('常温饮料区（瓶）', { exact: true }).fill('0');
  await page.getByLabel('后仓（瓶）', { exact: true }).fill('25');
  await flow.button('保存当前商品录入').click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await flow.button('确认并更新货盘').click();
  await flow.button('任务').click();
  await flow.category('shelf_transfer');
  await flow.suggestion('统一冰红茶 · 店内补架').click();
  await expect(flow.details).toContainText('涉及数量12瓶');
  await expect(flow.details).toContainText('补架来源后仓');
  await expect(flow.details).toContainText('预测 24 瓶/天');
  await expect(flow.details).toContainText('新增采购 0 箱');
});

test('已编辑草稿遇到天气变动，需要店主主动复核原量', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await flow.seasonal();
  await flow.button('采纳并加入采购草稿').click();
  await flow.button('查看采购草稿').click();
  await expect(flow.cart).toContainText('14 箱');
  await page.getByLabel('模拟天气').selectOption('heat');
  await flow.button('店主确认草稿').click();
  await expect(flow.cart.getByRole('alert')).toBeVisible();
  await expect(flow.cart).toContainText('编辑中');
  await expect(flow.cart).toContainText('14 箱');
  await flow.button('重新核对并保留原量').click();
  await expect(flow.cart.getByRole('alert')).toHaveCount(0);
  await expect(flow.cart).toContainText('当前订货量无法覆盖');
  await flow.button('店主确认草稿').click();
  await expect(flow.cart).toContainText('已确认 · 待下单');
  await expect(flow.cart).toContainText('14 箱');
});

test('外采确认前不写事实，确认后按到货状态更新', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await flow.button('任务').click();
  await flow.button('外部采购').click();
  await page.getByLabel('报备数量（瓶）').fill('24');
  await flow.button('保存报备待复核').click();
  await expect(page.getByText('报备已保存，待店主确认。')).toBeVisible();
  await flow.button('货盘').click();
  await flow.suggestion('农夫山泉饮用水').click();
  const product = page.getByRole('region', { name: '商品档案' });
  await expect(product).toContainText('已确认在途0瓶');

  await flow.button('任务').click();
  await flow.button('外部采购').click();
  await flow.button('确认这笔外部采购').click();
  await page.getByLabel('到货情况').selectOption('arrived');
  await page.getByLabel('报备数量（瓶）').fill('12');
  await flow.button('保存报备待复核').click();
  await flow.button('确认这笔外部采购').click();
  await flow.button('货盘').click();
  await flow.suggestion('农夫山泉饮用水').click();
  await expect(product).toContainText('已确认在途24瓶');
  await expect(product).toContainText('有效总库存30瓶');
});

test('S04 店主估算补货保留可信度边界', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await page.getByLabel('样板门店').selectOption('STORE-003');
  await flow.button('货盘').click();
  await flow.suggestion('农夫山泉饮用水').click();
  await flow.button('核对这款商品').click();
  await flow.button('开始盘点').click();
  await page.getByLabel('常温饮料区（瓶）', { exact: true }).fill('8');
  await page.getByLabel('后仓（瓶）', { exact: true }).fill('16');
  await flow.button('保存当前商品录入').click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await page.getByRole('checkbox', { name: '确认商品在售' }).check();
  await flow.button('确认并更新货盘').click();
  await flow.button('任务').click();
  await flow.category('replenish');
  await page.getByText('补充估算销量', { exact: true }).click();
  await page.getByLabel('估计日销量（瓶）').fill('10');
  await page.getByRole('checkbox', { name: '已确认此商品无在途' }).check();
  await flow.button('保存销量估计').click();
  await flow.suggestion('农夫山泉饮用水 · 日常补货').click();
  await expect(flow.details).toContainText('估算参考');
  await expect(flow.details).toContainText('净需求 6 瓶');
  await expect(flow.details).toContainText('建议采购1 箱');
  await expect(flow.button('采纳并加入采购草稿')).toHaveCount(0);
});

test('暂停期间的采购例外需明确确认，保留原复核', async ({ page }) => {
  const flow = decisionFlow(page);
  await page.goto('/');
  await flow.button('任务').click();
  await flow.button('经营建议').click();
  await flow.category('pause');
  await flow.suggestion('冰糖雪梨饮料 · 暂停进货').click();
  await flow.button('采纳建议').click();
  await expect(flow.details).toContainText('到期复核 · 2026-10-12');

  await flow.button('货盘').click();
  await flow.suggestion('冰糖雪梨饮料').click();
  await flow.button('核对这款商品').click();
  await flow.button('开始盘点').click();
  await page.getByLabel('常温饮料区（瓶）', { exact: true }).fill('0');
  await page.getByLabel('后仓（瓶）', { exact: true }).fill('0');
  await flow.button('保存当前商品录入').click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await flow.button('确认并更新货盘').click();
  await flow.button('任务').click();
  await flow.category('replenish');
  await flow.suggestion('冰糖雪梨饮料 · 日常补货').click();
  await expect(flow.details).toContainText('建议采购1 箱');
  await expect(flow.button('采纳并加入采购草稿')).toBeDisabled();
  await page.getByRole('checkbox', { name: '仅本次采购例外，保留暂停及复核' }).check();
  await flow.button('采纳并加入采购草稿').click();
  await expect(flow.details).toContainText('确认采购1 箱');
  await flow.button('返回建议列表').click();
  await flow.category('pause');
  await page.getByLabel('建议状态').selectOption('history');
  await flow.suggestion('冰糖雪梨饮料 · 暂停进货').click();
  await expect(flow.details).toContainText('到期复核 · 2026-10-12');
});
