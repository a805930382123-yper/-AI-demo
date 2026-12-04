import { expect, test, type Page } from '@playwright/test';

const trialName = '社区店无糖茶试卖';
const namedStores = ['幸福里社区便利店', '翠湖邻里便利店', '新港路好邻居'];

function platformFlow(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const chooseStore = (id: string) => page.getByLabel('样板门店').selectOption(id);
  const resource = page.getByRole('button', { name: new RegExp(`${trialName} RES-003`) });
  const planDetail = page.getByRole('region', { name: '运营计划详情' });
  const funnel = page.getByRole('region', { name: '运营漏斗' });
  const activity = page.getByRole('region', { name: '门店活动详情' });

  const openActivity = async () => {
    await button('任务').click();
    await button('彩华活动').click();
    await page.getByRole('button', { name: new RegExp(`${trialName} 彩华商业推广`) }).click();
    await expect(activity).toContainText('彩华商业推广');
  };
  const publish = async (entry = '经营机会') => {
    await button('彩华运营端').click();
    await button(entry).click();
    await resource.click();
    await button('保存计划草稿').click();
    await expect(planDetail).toContainText('草稿');
    await button('发布计划').click();
    await button('确认发布计划').click();
    await expect(planDetail).toContainText('已发布');
    return (await planDetail.locator('.demo-data-id').first().textContent())!;
  };
  const operatorPlan = async () => {
    await button('彩华运营端').click();
    await button('执行与成效').click();
    await page.getByRole('button', { name: new RegExp(`${trialName} .*V1`) }).click();
  };
  const receiveTrial = async () => {
    await button('采纳试卖').click();
    await button('确认采纳试卖').click();
    await expect(activity).toContainText('已采纳');
    await button('查看试卖采购草稿').click();
    await expect(page.getByRole('article', { name: '采购草稿详情' })).toContainText('1 箱 · 15瓶');
    await button('店主确认草稿').click();
    await button('模拟平台下单').click();
    await button('确认模拟下单').click();
    await button('登记实际收货').click();
    await button('填入全部待收数量').click();
    await button('确认本次实收').click();
    await expect(page.getByRole('region', { name: '订单详情' })).toContainText('15瓶15瓶0瓶0瓶');
  };
  return { button, chooseStore, resource, planDetail, funnel, activity, openActivity, publish, operatorPlan, receiveTrial };
}

test('S06 两入口共用适配，彩华漏斗由真实查看、采纳、拒绝与试卖更新', async ({ page }) => {
  const flow = platformFlow(page);
  await page.goto('/');
  await flow.button('彩华运营端').click();
  await flow.button('经营机会').click();
  const peers = page.getByRole('region', { name: '参照样本' });
  await expect(peers).toContainText('参照样本20');
  await expect(peers).toContainText('可操作样板店3');
  await flow.resource.click();
  const matches = page.getByLabel('适配结果');
  await expect(matches.getByRole('listitem', { name: namedStores[0] })).toContainText('适配');
  await expect(matches.getByRole('listitem', { name: namedStores[1] })).toContainText('适配');
  const excluded = matches.getByRole('listitem', { name: namedStores[2] });
  await expect(excluded).toContainText('待核验');
  await expect(excluded.getByRole('checkbox')).toBeDisabled();
  const evidence = await matches.innerText();
  await flow.button('资源与策略').click();
  await flow.resource.click();
  await expect(matches).toHaveText(evidence, { useInnerText: true });
  const plan = await flow.publish('资源与策略');
  await expect(flow.funnel).toContainText('符合2');
  await expect(flow.funnel).toContainText('触达2');
  await expect(flow.funnel).toContainText('采纳率—');

  await flow.button('门店手机端').click();
  await flow.chooseStore('STORE-003');
  await flow.button('任务').click();
  await flow.button('彩华活动').click();
  await expect(page.getByText('暂无发给本店的彩华活动。')).toBeVisible();
  await flow.chooseStore('STORE-002');
  await flow.openActivity();
  await page.getByText('暂缓或拒绝活动', { exact: true }).click();
  await page.getByLabel('活动反馈原因（可选）').fill('本周暂不引入新品');
  await flow.button('确认拒绝活动').click();
  await expect(flow.activity).toContainText('已拒绝');

  await flow.chooseStore('STORE-001');
  await flow.openActivity();
  await flow.receiveTrial();
  await flow.openActivity();
  await expect(flow.button('开始试卖')).toBeDisabled();
  await flow.button('推进 1 天').click();
  await flow.button('开始试卖').click();
  await expect(flow.activity).toContainText('试卖中');
  await flow.operatorPlan();
  await expect(flow.planDetail.locator('.demo-data-id').first()).toHaveText(plan);
  for (const count of ['符合2', '触达2', '查看2', '采纳1', '拒绝1', '开始试卖1', '采纳率50%']) await expect(flow.funnel).toContainText(count);
  await expect(flow.planDetail).toContainText('本周暂不引入新品');
  await expect(flow.funnel).toContainText('实际收货金额¥60.00');

  await flow.button('门店手机端').click();
  await flow.chooseStore('STORE-002');
  await flow.button('我的').click();
  await page.getByText('管理彩华授权', { exact: true }).click();
  await page.getByRole('checkbox', { name: '经营汇总' }).uncheck();
  await page.getByRole('checkbox', { name: '经营明细' }).uncheck();
  await flow.button('确认授权范围').click();
  await flow.operatorPlan();
  await expect(flow.planDetail).not.toContainText('本周暂不引入新品');
  await expect(flow.planDetail).not.toContainText(namedStores[1]);
  await expect(flow.funnel).toContainText('触达1');
  await expect(flow.funnel).toContainText('采纳率100%');
});

test('S07 试卖合法实收与销售形成复盘，长期记忆实际改变新品建议', async ({ page }) => {
  const flow = platformFlow(page);
  const profileMemory = async () => {
    await flow.button('我的').click();
    await page.getByRole('button', { name: /门店记忆 店主确认/ }).click();
  };
  const teaRecommendation = async (section = '任务') => {
    await flow.button(section).click();
    await page.getByLabel('建议类别').selectOption('trial');
    await page.getByRole('button', { name: /无糖乌龙茶 · 新品试卖/ }).click();
    return page.getByRole('region', { name: '建议详情' });
  };

  await page.goto('/');
  await flow.publish();
  await flow.button('门店手机端').click();
  await flow.openActivity();
  await flow.receiveTrial();
  await flow.openActivity();
  await flow.button('推进 1 天').click();
  await flow.button('开始试卖').click();
  await flow.button('查看试卖复盘').click();
  const assessment = page.getByRole('region', { name: '试卖复盘详情' });
  await expect(assessment).toContainText('观察中');
  for (let day = 1; day < 8; day++) await flow.button('推进 1 天').click();
  await expect(page.locator('time')).toContainText('2026-10-06 09:00');
  for (const metric of ['实际收货15瓶', '实际销量12瓶', '剩余库存3瓶', '售罄率80%', '销售收入¥72.00', '已售毛利¥24.00', '剩余库存成本¥12.00']) {
    await expect(assessment).toContainText(metric);
  }

  await profileMemory();
  const memory = page.getByRole('article', { name: '记忆详情' });
  await expect(memory).toContainText('待店主确认');
  await page.getByLabel('顾客询问的商品').selectOption('SKU-009');
  await flow.button('确认顾客需求').click();
  const recommendation = await teaRecommendation();
  await expect(recommendation).toContainText('建议采购2 箱');
  const initial = await recommendation.locator('.demo-data-id').first().textContent();

  await profileMemory();
  await page.getByLabel('首次试卖上限（箱）').fill('1');
  await flow.button('确认长期记忆').click();
  const activeMemory = memory.filter({ hasText: '生效中' });
  await expect(activeMemory).toBeVisible();
  const memoryRef = await activeMemory.locator('.demo-data-id').first().textContent();
  await teaRecommendation();
  await expect(recommendation).toContainText('建议采购1 箱');
  await expect(recommendation.locator('.demo-data-id').first()).not.toHaveText(initial!);
  await flow.button('经营智能体中台').click();
  await teaRecommendation('决策与任务');
  await expect(recommendation).toContainText(memoryRef!);
  await flow.button('记忆中枢').click();
  await expect(page.getByText('实际建议引用 · 1 条', { exact: true })).toBeVisible();

  await flow.button('门店手机端').click();
  await profileMemory();
  await page.getByLabel('首次试卖上限（箱）').fill('2');
  await flow.button('保存记忆更正').click();
  await expect(memory.filter({ hasText: '生效中' })).toContainText('约束值2 箱');
  await profileMemory();
  await page.getByLabel('首次试卖上限（箱）').fill('1');
  await flow.button('保存记忆更正').click();
  await expect(memory.filter({ hasText: '生效中' })).toContainText('约束值1 箱');
  await flow.button('撤回长期记忆').click();
  await flow.button('确认撤回记忆').click();
  await expect(memory.filter({ hasText: '已撤回' })).toBeVisible();
  await teaRecommendation();
  await expect(recommendation).toContainText('建议采购2 箱');

  await flow.button('我的').click();
  await page.getByText('管理彩华授权', { exact: true }).click();
  await page.getByRole('checkbox', { name: '门店及建档状态' }).uncheck();
  await page.getByRole('checkbox', { name: '采购记录' }).uncheck();
  await flow.button('确认授权范围').click();
  await flow.operatorPlan();
  await expect(page.getByLabel('样板门店').locator('option[value="STORE-001"]')).not.toContainText(namedStores[0]);
  await expect(flow.planDetail).not.toContainText(namedStores[0]);
  const authorizedAssessment = page.getByRole('region', { name: '试卖复盘详情' });
  await expect(authorizedAssessment).toContainText('实际销量12瓶');
  await expect(authorizedAssessment).not.toContainText('实际收货');
  await expect(authorizedAssessment).not.toContainText('已售毛利');
  await authorizedAssessment.getByText('复盘依据', { exact: true }).click();
  await expect(authorizedAssessment).not.toContainText('event:receipt:');
});
