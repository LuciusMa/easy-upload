import { expect, test } from '@playwright/test';
import { loginAs, mockCommonApi, ok, provider } from './fixtures';

const disabledProvider = provider({
  id: 1,
  name: '纯图床',
  settings: {
    owner: 'owner',
    repo: 'images',
    branch: 'main',
    cdnType: 'jsdelivr',
    generateDerivatives: false,
  },
});

const enabledProvider = provider({
  id: 1,
  name: '标准图床',
  settings: {
    owner: 'owner',
    repo: 'images',
    branch: 'main',
    cdnType: 'jsdelivr',
    generateDerivatives: true,
  },
});

test.describe('同步页派生文件开关', () => {
  test('关闭派生文件时隐藏修复历史图片入口', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, { providers: [disabledProvider] });
    await page.route('**/api/sync/*/logs', (route) => route.fulfill(ok([])));

    await page.goto('/sync');

    await expect(page.getByText('远程同步')).toBeVisible();
    await expect(page.getByRole('button', { name: /修复历史图片/ })).toHaveCount(0);
    await expect(
      page.getByText('当前图床已关闭派生文件，不会生成预览图与 WebP / AVIF 变体，修复功能不可用。'),
    ).toBeVisible();
  });

  test('开启派生文件时展示修复历史图片入口', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, { providers: [enabledProvider] });
    await page.route('**/api/sync/*/logs', (route) => route.fulfill(ok([])));

    await page.goto('/sync');

    await expect(page.getByRole('button', { name: /修复历史图片/ })).toBeVisible();
  });
});
