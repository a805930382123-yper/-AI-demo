import { expect, test } from '@playwright/test';

const B = 'STORE-002';
const C = 'STORE-003';

async function openWater(page: import('@playwright/test').Page, entry: string) {
  await page.getByRole('button', { name: entry, exact: true }).click();
  await page.getByRole('button', { name: /农夫山泉饮用水/ }).click();
  await expect(page.getByRole('region', { name: '商品档案' })).toContainText('SKU-001');
}

test('切换样板店和三端读取同一个 SKU 的事实', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByText('7/7', { exact: true })).toHaveCount(2);
  await page.getByLabel('样板门店').selectOption(B);
  await expect(page.getByText('2/7', { exact: true })).toBeVisible();
  await openWater(page, '货盘');
  await expect(page.getByRole('region', { name: '商品档案' }).getByText('40瓶', { exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: '经营智能体中台' }).click();
  await openWater(page, '数据与货盘');
  await expect(page.getByRole('region', { name: '商品档案' }).getByText('40瓶', { exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: '彩华运营端' }).click();
  await openWater(page, '门店资产');
  await expect(page.getByRole('region', { name: '商品档案' }).getByText('40瓶', { exact: true })).toHaveCount(2);
  await page.getByLabel('样板门店').selectOption(C);
  await page.getByRole('button', { name: /农夫山泉饮用水/ }).click();
  const cProduct = page.getByRole('region', { name: '商品档案' });
  await expect(cProduct.getByText('72瓶', { exact: true })).toBeVisible();
  await expect(cProduct.getByText('有效总库存', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('推进只写新版存储，刷新恢复，导出与明确重置可用', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yuehe-retail-demo-v1', 'preserve-old'));
  await page.goto('/');
  await expect(page.locator('time')).toHaveText('2026-09-28 09:00');
  await expect(page.getByText(/此浏览器中的旧版演示记录/)).toBeVisible();
  await page.getByRole('button', { name: '推进 1 天' }).click();
  await expect(page.locator('time')).toHaveText('2026-09-29 09:00');
  await page.reload();
  await expect(page.locator('time')).toHaveText('2026-09-29 09:00');
  await page.getByRole('button', { name: '重置演示' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '重置新版演示？' })).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page.locator('time')).toHaveText('2026-09-29 09:00');
  await page.getByRole('button', { name: '重置演示' }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '导出快照' }).click();
  expect((await download).suggestedFilename()).toBe('悦合集经营演示快照.json');
  await dialog.getByRole('button', { name: '确认重置' }).click();
  await expect(page.locator('time')).toHaveText('2026-09-28 09:00');
  expect(await page.evaluate(() => localStorage.getItem('yuehe-retail-demo-v1'))).toBe('preserve-old');
});

test('手机窄屏可打开货盘并显示 C 的未知总量', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.getByLabel('样板门店').selectOption(C);
  await expect(page.getByText('全店范围未知', { exact: true })).toHaveCount(2);
  await openWater(page, '货盘');
  await expect(page.getByRole('region', { name: '商品档案' }).getByText('72瓶', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '商品档案' }).getByText('未知', { exact: true })).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
