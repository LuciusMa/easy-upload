import { expect, test } from '@playwright/test';
import { mockCommonApi, ok } from './fixtures';

test.describe('登录与路由守卫', () => {
  test('未登录访问受限页面会跳转到登录页', async ({ page }) => {
    await mockCommonApi(page);

    await page.goto('/gallery');

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText('登录 EasyUpload')).toBeVisible();
  });

  test('输入正确凭证后进入上传页并展示当前图床', async ({ page }) => {
    await mockCommonApi(page);
    await page.route('**/api/auth/login', (route) =>
      route.fulfill(ok({ token: 'e2e-token', username: 'demo' })),
    );

    await page.goto('/login');
    await page.getByPlaceholder('用户名').fill('demo');
    await page.getByPlaceholder('密码').fill('secret');
    await page.getByRole('button', { name: '登录' }).click();

    await expect(page.getByRole('heading', { name: '上传图片' })).toBeVisible();
    await expect(page.getByText('当前图床：GitHub 主图床')).toBeVisible();
  });
});
