import { expect, test, type Page } from '@playwright/test';

function fulfillmentFlow(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const rowAction = (name: string) => page.getByRole('button', { name: new RegExp(name) });
  const order = page.getByRole('region', { name: '订单详情' });
  const orderId = () => order.locator('.demo-data-id').first().textContent();
  const task = page.getByRole('region', { name: '任务详情' });
  const openWater = async () => {
    await button('货盘').click();
    await rowAction('农夫山泉饮用水').click();
    return page.getByRole('region', { name: '商品档案' });
  };
  const buyWater = async (type: '日常补货' | '节日备货', expectedAt?: string) => {
    await button('今日').click();
    await button(type).click();
    await rowAction(`农夫山泉饮用水 · ${type}`).click();
    await button('采纳并加入采购草稿').click();
    await button('查看采购草稿').click();
    await button('店主确认草稿').click();
    await button('模拟平台下单').click();
    if (expectedAt) await page.getByLabel('预计到货（北京时间，可选）').fill(expectedAt);
    await button('确认模拟下单').click();
    await expect(order).toContainText('待配送');
    return (await orderId())!;
  };
  const openOrder = async (id: string, section = '任务') => {
    await button(section).click();
    await button('采购履约').click();
    await rowAction(id).click();
    await expect(order.locator('.demo-data-id').first()).toHaveText(id);
  };
  return { button, rowAction, order, orderId, task, openWater, buyWater, openOrder };
}

test('S05 模拟采购独立确单，部分收货及 D10 复盘账平', async ({ page }) => {
  const flow = fulfillmentFlow(page);
  await page.goto('/');
  await flow.button('安排国庆履约演示').click();
  await expect(page.getByRole('alert')).toContainText('先分别确认日常 3 箱和节日追加 11 箱');
  const daily = await flow.buyWater('日常补货', '2026-09-28T09:30');
  await expect(flow.order.getByRole('row', { name: /农夫山泉饮用水/ })).toContainText('72瓶0瓶72瓶0瓶');
  const holiday = await flow.buyWater('节日备货', '2026-09-30T15:00');
  await expect(flow.order.getByRole('row', { name: /农夫山泉饮用水/ })).toContainText('264瓶0瓶264瓶0瓶');
  expect(holiday).not.toBe(daily);
  const stock = await flow.openWater();
  await expect(stock).toContainText('已确认在途336瓶');
  await expect(stock).toContainText('有效总库存18瓶');

  await flow.button('安排国庆履约演示').click();
  await expect(page.getByText(/国庆履约演示已安排/)).toBeVisible();
  await flow.button('推进 1 天').click();
  await expect(stock).toContainText('有效总库存36瓶');
  await expect(stock).toContainText('已确认在途288瓶');
  await flow.openOrder(daily);
  await expect(flow.order).toContainText('部分收货');
  await expect(flow.order.getByRole('row', { name: /农夫山泉饮用水/ })).toContainText('72瓶48瓶24瓶0瓶');
  await expect(flow.order).toContainText('S05-RECEIVE-D0');

  await page.reload();
  await expect(page.locator('time')).toContainText('2026-09-29 09:00');
  await flow.openOrder(daily);
  await expect(flow.order).toContainText('部分收货');
  await flow.button('推进 1 天').click();
  await expect(flow.order).toContainText('已收齐');
  await expect(flow.order).toContainText('S05-RECEIVE-D1');
  for (let day = 2; day < 10; day++) await flow.button('推进 1 天').click();
  await expect(page.locator('time')).toContainText('2026-10-08 09:00');

  await flow.openWater();
  await expect(stock).toContainText('有效总库存12瓶');
  await expect(stock).toContainText('已确认在途0瓶');
  await flow.button('任务').click();
  await flow.button('经营复盘').click();
  const review = page.getByRole('region', { name: '经营复盘' });
  for (const value of ['累计销量342', '累计收货336', '期末有效库存12', '期末在途0']) await expect(review).toContainText(value);

  await flow.button('经营智能体中台').click();
  await flow.openOrder(holiday, '决策与任务');
  await expect(flow.order).toContainText('已收齐');
  await expect(flow.order).toContainText('S05-RECEIVE-D2');
  await flow.button('彩华运营端').click();
  await flow.openOrder(daily, '经营机会');
  await expect(flow.order).toContainText('已收齐');
  await expect(flow.button('登记实际收货')).toHaveCount(0);
});

test('S02 冰红茶补架守恒，跨端同步任务并保留待复核', async ({ page }) => {
  const flow = fulfillmentFlow(page);
  await page.goto('/');
  await page.getByLabel('样板门店').selectOption('STORE-002');
  await flow.rowAction('统一冰红茶 · 账实差异需核验').click();
  await flow.button('核对这款商品').click();
  await flow.button('开始盘点').click();
  await page.getByLabel('常温饮料区（瓶）', { exact: true }).fill('0');
  await page.getByLabel('后仓（瓶）', { exact: true }).fill('25');
  await flow.button('保存当前商品录入').click();
  await page.getByRole('checkbox', { name: '已核实所有位置' }).check();
  await flow.button('确认并更新货盘').click();
  await flow.button('任务').click();
  await page.getByLabel('建议类别').selectOption('shelf_transfer');
  await flow.rowAction('统一冰红茶 · 店内补架').click();
  await flow.button('采纳建议').click();
  await flow.button('查看关联任务').click();

  const taskId = await flow.task.locator('.demo-data-id').first().textContent();
  await page.getByLabel('实际补架数量（瓶）').fill('26');
  await flow.button('确认已补架').click();
  await expect(flow.task.getByRole('alert')).toContainText('不能超过来源位置');
  await page.getByLabel('实际补架数量（瓶）').fill('12');
  await flow.button('确认已补架').click();
  await expect(flow.task).toContainText('已完成');
  await expect(flow.task).toContainText('实际补架 12瓶 · 常温饮料区 12瓶 · 后仓 13瓶');
  await expect(flow.button('确认已补架')).toHaveCount(0);
  await flow.button('货盘').click();
  await flow.rowAction('统一冰红茶').click();
  const product = page.getByRole('region', { name: '商品档案' });
  for (const text of ['有效总库存25瓶', '常温饮料区12瓶', '后仓13瓶']) await expect(product).toContainText(text);

  await flow.button('经营智能体中台').click();
  await flow.button('决策与任务').click();
  await flow.button('执行任务').click();
  await flow.rowAction('统一冰红茶 · 店内补架').click();
  await expect(flow.task.locator('.demo-data-id').first()).toHaveText(taskId!);
  await expect(flow.task).toContainText('已完成');

  await flow.button('经营诊断').click();
  await flow.rowAction('统一冰红茶 · 货架缺货').click();
  await expect(page.getByRole('region', { name: '问题详情' })).toContainText('待复核');
});

test('手工履约可处理部分实收、超收、缺货、补送及取消', async ({ page }) => {
  const flow = fulfillmentFlow(page);
  await page.goto('/');
  await flow.buyWater('日常补货');
  await flow.button('标记配送中').click();
  await expect(flow.order).toContainText('配送中');
  await flow.button('登记实际收货').click();
  await page.getByLabel('农夫山泉饮用水本次实收（瓶）').fill('73');
  await flow.button('确认本次实收').click();
  await expect(flow.order.getByRole('alert')).toContainText('当前未收范围');
  await page.getByLabel('农夫山泉饮用水本次实收（瓶）').fill('48');
  await flow.button('确认本次实收').click();
  await expect(flow.order).toContainText('部分收货');
  await flow.button('报缺货待补送').click();
  await page.getByLabel('本次缺货情况').fill('其中一箱未随车到达');
  await flow.button('确认缺货反馈').click();
  await expect(flow.order).toContainText('缺货待补送');
  await expect(flow.order).toContainText('其中一箱未随车到达');
  await flow.button('修改预计到货').click();
  await page.getByLabel('新的预计到货（北京时间）').fill('2026-09-29T10:30');
  await flow.button('确认预计到货').click();
  await expect(flow.order).toContainText('2026-09-29 10:30');
  await flow.button('恢复配送').click();
  await flow.button('取消部分未收').click();
  await page.getByLabel('农夫山泉饮用水本次取消（瓶）').fill('12');
  await flow.button('确认取消未收数量').click();
  await expect(flow.order.getByRole('row', { name: /农夫山泉饮用水/ })).toContainText('72瓶48瓶12瓶12瓶');
  await flow.button('登记实际收货').click();
  await flow.button('填入全部待收数量').click();
  await flow.button('确认本次实收').click();
  await expect(flow.order).toContainText('已结单');
  await expect(flow.order.getByRole('row', { name: /农夫山泉饮用水/ })).toContainText('72瓶60瓶0瓶12瓶');
  await expect(flow.order.getByText('实收记录')).toBeVisible();
  const stock = await flow.openWater();
  await expect(stock).toContainText('有效总库存78瓶');
  await expect(stock).toContainText('已确认在途0瓶');
});
