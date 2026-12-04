import { expect, test, type Page } from '@playwright/test';

function inventoryFlow(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const productButton = (name: string) => page.getByRole('button', { name: new RegExp(name) });
  const store = (id: string) => page.getByLabel('样板门店').selectOption(id);
  const save = () => button('保存当前商品录入').click();
  const confirm = () => button('确认并更新货盘').click();
  const start = () => button('开始盘点').click();
  const countField = (label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value);
  const verifyAll = () => page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  const openInventory = async () => {
    await button('货盘').click();
    await button('智能盘点').click();
  };
  return { button, productButton, store, save, confirm, start, countField, verifyAll, openInventory };
}

test('S02–S03 多次核验累积货盘，三视角共享问题', async ({ page }) => {
  const flow = inventoryFlow(page);
  const coverage = (value: string) => expect(page.getByText(value, { exact: true })).toBeVisible();
  async function countArea(location: string, product: string, unit: string, quantity: number, verifiedAll = false) {
    await flow.button('区域盘点').click();
    await page.getByLabel('盘点区域').selectOption({ label: location });
    await page.getByRole('checkbox', { name: product, exact: true }).check();
    await flow.start();
    await flow.countField(`${location}（${unit}）`, String(quantity));
    await flow.save();
    if (verifiedAll) await flow.verifyAll();
    await flow.confirm();
    await expect(page.getByText('盘点已确认，最新事实已写入货盘。')).toBeVisible();
    await flow.button('返回盘点范围').click();
  }

  await page.goto('/');
  await flow.store('STORE-002');
  await coverage('2/7');
  await flow.productButton('统一冰红茶 · 账实差异需核验').click();
  const issueId = page.getByRole('region', { name: '问题详情' }).locator('.demo-data-id').first();
  const reference = await issueId.textContent();
  expect(reference).toBeTruthy();
  await flow.button('在区域诊断中查看').click();
  await expect(flow.button('区域诊断')).toHaveAttribute('aria-pressed', 'true');
  await expect(issueId).toHaveText(reference!);
  await flow.button('在全店诊断中查看').click();
  await expect(flow.button('全店诊断')).toHaveAttribute('aria-pressed', 'true');
  await expect(issueId).toHaveText(reference!);

  await flow.button('核对这款商品').click();
  await expect(page.getByRole('checkbox', { name: '统一冰红茶' })).toBeChecked();
  await flow.start();
  await flow.countField('常温饮料区（瓶）', '0');
  await flow.button('后仓标为未知').click();
  await flow.save();
  await expect(page.getByRole('checkbox', { name: '已核实所有位置' })).toBeDisabled();
  await expect(page.getByRole('region', { name: '账实差异预览' })).toContainText('暂不更新');
  await flow.confirm();
  await flow.button('今日').click();
  await coverage('2/7');

  await flow.openInventory();
  await flow.productButton('重点盘点 统一冰红茶 部分确认').click();
  await flow.countField('后仓（瓶）', '25');
  await flow.save();
  await flow.verifyAll();
  const review = page.getByRole('region', { name: '账实差异预览' });
  for (const value of ['30瓶', '25瓶', '-5瓶']) await expect(review).toContainText(value);
  await flow.confirm();
  await flow.button('今日').click();
  await coverage('3/7');

  await flow.openInventory();
  await countArea('常温饮料区', '冰糖雪梨饮料', '瓶', 6);
  await flow.button('今日').click();
  await coverage('3/7');
  await flow.openInventory();
  await countArea('后仓', '冰糖雪梨饮料', '瓶', 13, true);
  await flow.button('今日').click();
  await coverage('4/7');
  await flow.openInventory();
  await countArea('零食区', '乐事薯片', '包', 8);
  await countArea('后仓', '乐事薯片', '包', 10, true);
  await expect(page.getByText('6 次', { exact: true })).toBeVisible();
  await flow.button('今日').click();
  await coverage('5/7');

  await flow.button('经营智能体中台').click();
  await flow.button('数据与货盘').click();
  for (const [product, quantity] of [['统一冰红茶', '25瓶'], ['冰糖雪梨饮料', '19瓶'], ['乐事薯片', '18包']]) {
    await expect(page.getByRole('row', { name: new RegExp(product) })).toContainText(quantity);
  }
  await flow.button('经营诊断').click();
  await flow.button('全店诊断').click();
  await coverage('5/7');
  await flow.productButton('统一冰红茶 · 账实差异').click();
  await expect(issueId).toHaveText(reference!);

  await page.reload();
  await flow.store('STORE-002');
  await coverage('5/7');
  await flow.openInventory();
  await expect(page.getByText('6 次', { exact: true })).toBeVisible();
});

test('S04 历史采购、扫码建档及未知库存分别可追踪', async ({ page }) => {
  const flow = inventoryFlow(page);
  const product = page.getByRole('region', { name: '商品档案' });
  await page.goto('/');
  await flow.store('STORE-003');
  await expect(page.getByText('全店范围未知', { exact: true })).toHaveCount(2);
  await flow.button('货盘').click();
  await flow.productButton('农夫山泉饮用水').click();
  await expect(product).toContainText('历史采购量72瓶');
  await expect(product).toContainText('有效总库存未知');

  await flow.openInventory();
  await page.getByText('扫码匹配新商品', { exact: true }).click();
  await page.getByLabel('模拟条码').fill('SIM-UNMATCHED');
  await flow.button('匹配商品').click();
  await expect(page.getByRole('alert')).toContainText('待匹配');
  await page.getByLabel('模拟条码').fill('SIM-SKU-001');
  await flow.button('匹配商品').click();
  await expect(page.getByRole('checkbox', { name: '农夫山泉饮用水' })).toBeChecked();
  await flow.start();

  await flow.countField('常温饮料区（瓶）', '8');
  await flow.button('后仓标为未知').click();
  await flow.save();
  await page.getByRole('checkbox', { name: '确认商品在售' }).check();
  await flow.confirm();
  await flow.button('货盘').click();
  await flow.productButton('农夫山泉饮用水').click();
  await expect(product).toContainText('有效总库存未知');

  await flow.openInventory();
  await flow.productButton('重点盘点 农夫山泉饮用水 部分确认').click();
  await flow.countField('后仓（瓶）', '16');
  await flow.save();
  await flow.verifyAll();
  await flow.confirm();
  await flow.button('今日').click();
  await expect(page.getByText('已核实1款/总数待确认', { exact: true })).toBeVisible();
  await flow.button('货盘').click();
  await flow.productButton('农夫山泉饮用水').click();
  await expect(product).toContainText('有效总库存24瓶');
  await expect(product).toContainText('近 28 天销量未知');

  await flow.button('彩华运营端').click();
  await expect(page.getByText('建档状态 · 建档中', { exact: true })).toBeVisible();
  await flow.button('门店资产').click();
  await expect(page.getByRole('columnheader', { name: '有效总库存' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '近 28 天销量' })).toHaveCount(0);

  await page.reload();
  await flow.store('STORE-003');
  await expect(page.getByText('已核实1款/总数待确认', { exact: true })).toBeVisible();
});

test('模拟采集必须预览，矛盾报数待核实，草稿不改货盘', async ({ page }) => {
  const flow = inventoryFlow(page);
  await page.goto('/');
  await flow.openInventory();
  await page.getByRole('checkbox', { name: '农夫山泉饮用水' }).check();
  await flow.start();
  await page.getByText('批量报数与模拟识别', { exact: true }).click();
  const preview = page.getByLabel('采集预览');
  await flow.button('模拟照片').click();
  await expect(preview).toContainText('模拟照片 · 观察待确认');
  await flow.button('模拟语音').click();
  await expect(preview).toContainText('模拟语音 · 观察待确认');
  await expect(flow.button('确认并更新货盘')).toBeDisabled();
  await page.getByLabel('现场报数').fill('农夫山泉饮用水 常温饮料区 4瓶，后仓2瓶\n农夫山泉饮用水 常温饮料区 9瓶');
  await flow.button('预览报数').click();
  await expect(preview).toContainText('常温饮料区的报数不一致');
  await expect(preview.getByRole('listitem')).toHaveCount(1);
  await expect(preview.getByRole('listitem')).toContainText('后仓 · 2瓶');
  await flow.button('录入这些观察到草稿').click();
  await flow.button('货盘').click();
  await flow.productButton('农夫山泉饮用水').click();
  const product = page.getByRole('region', { name: '商品档案' });
  await expect(product).toContainText('有效总库存18瓶');
  await expect(product).toContainText('后仓6瓶');
  await flow.openInventory();
  await expect(flow.productButton('重点盘点 农夫山泉饮用水 草稿')).toBeVisible();
});
