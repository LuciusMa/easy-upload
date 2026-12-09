import { expect, test } from '@playwright/test';
import type { DeletionResidualRecord } from '../src/api/types';
import { image, loginAs, mockCommonApi, ok } from './fixtures';

function residual(overrides: Partial<DeletionResidualRecord> = {}): DeletionResidualRecord {
  return {
    id: 12,
    provider_config_id: 1,
    image_id: 8,
    original_name: 'broken.png',
    original_remote_key: 'images/broken.png',
    remote_key: 'images/broken.avif',
    file_type: 'original_variant_avif',
    error_message: 'HTTP 500',
    attempts: 1,
    last_attempt_at: '2026-12-09T00:00:00.000Z',
    status: 'pending',
    resolved_at: null,
    created_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
}

test.describe('删除图片', () => {
  test('必须手动输入确认文案，删除后图库移除', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let items = [image({ id: 7, original_name: 'cat.png' })];
    let deleteCalled = false;

    await page.route('**/api/images**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/images') {
        return route.fulfill(ok({ items, total: items.length, page: 1, pageSize: 48 }));
      }
      if (request.method() === 'DELETE' && url.pathname === '/api/images/7') {
        deleteCalled = true;
        items = [];
        return route.fulfill(ok({ deleted: true, deletedFiles: 5, residuals: [] }));
      }
      return route.fallback();
    });

    await page.goto('/gallery');
    const card = page.locator('.card').first();
    await expect(card.locator('.name')).toHaveText('cat.png');

    await card.getByRole('button', { name: '删除' }).click();
    await expect(page.getByText('将删除 5 个文件')).toBeVisible();

    const confirmButton = page.getByTestId('delete-confirm-button');
    await expect(confirmButton).toBeDisabled();

    await page.getByPlaceholder('确认删除').fill('确认删除');
    await expect(confirmButton).toBeEnabled();
    await confirmButton.click();

    await expect(page.getByText('已删除', { exact: true })).toBeVisible();
    await expect(page.locator('.card')).toHaveCount(0);
    expect(deleteCalled).toBe(true);
  });

  test('有残留时提示去清理，并可在残留页重试', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let items = [image({ id: 8, original_name: 'broken.png' })];
    let residuals: DeletionResidualRecord[] = [residual()];

    await page.route('**/api/images**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/images') {
        return route.fulfill(ok({ items, total: items.length, page: 1, pageSize: 48 }));
      }
      if (request.method() === 'DELETE' && url.pathname === '/api/images/8') {
        items = [];
        return route.fulfill(
          ok({ deleted: true, deletedFiles: 4, residuals }),
        );
      }
      return route.fallback();
    });

    await page.route('**/api/deletion-residuals**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/deletion-residuals') {
        return route.fulfill(
          ok({ items: residuals, total: residuals.length, page: 1, pageSize: 200 }),
        );
      }
      if (request.method() === 'POST' && url.pathname === '/api/deletion-residuals/retry') {
        const result = residuals.map((r) => ({
          id: r.id,
          remoteKey: r.remote_key,
          status: 'resolved' as const,
        }));
        residuals = [];
        return route.fulfill(ok(result));
      }
      return route.fallback();
    });

    await page.goto('/gallery');
    await page.locator('.card').first().getByRole('button', { name: '删除' }).click();
    await page.getByPlaceholder('确认删除').fill('确认删除');
    await page.getByTestId('delete-confirm-button').click();

    await expect(page.getByText('删除完成，但有文件残留')).toBeVisible();
    await page.getByRole('button', { name: '去清理' }).click();
    await expect(page).toHaveURL(/\/residuals$/);
    await expect(page.getByText('images/broken.avif')).toBeVisible();

    await page.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByText('已清理')).toBeVisible();
    await expect(page.getByText('没有待清理的残留文件')).toBeVisible();
  });
});
