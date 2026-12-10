import { expect, test } from '@playwright/test';
import { image, loginAs, mockCommonApi, ok } from './fixtures';

function deletionTask(overrides: Record<string, unknown> = {}) {
  return {
    taskId: 'task-1',
    folderId: 5,
    folderName: 'album',
    folderPath: 'album',
    providerConfigId: 1,
    status: 'running',
    totalImages: 2,
    processedImages: 0,
    failedCount: 0,
    deletedFiles: 0,
    deletedFolders: 0,
    currentName: 'cat.png',
    residuals: [],
    failedImageDetails: [],
    error: null,
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

test.describe('图库文件夹右键菜单', () => {
  test('右键删除文件夹：输入确认后展示进度任务卡与完成结果', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, {
      folders: [
        {
          id: 5,
          name: 'album',
          remote_path: 'album',
          image_count: 2,
          children: [
            { id: 6, name: '2026', remote_path: 'album/2026', image_count: 0, children: [] },
          ],
        },
      ],
    });
    let imageRemoved = false;
    await page.route('**/api/images**', (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && url.pathname === '/api/images') {
        return route.fulfill(
          ok({
            items: imageRemoved ? [] : [image()],
            total: imageRemoved ? 0 : 1,
            page: 1,
            pageSize: 48,
          }),
        );
      }
      return route.fallback();
    });

    let deleteCalled = false;
    await page.route('**/api/folders/5/deletion-tasks', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      deleteCalled = true;
      return route.fulfill(ok(deletionTask()));
    });

    // 第一次轮询模拟服务端已删掉 1 张，图库应立即少一张；第三次轮询返回完成
    let taskPolls = 0;
    await page.route('**/api/folder-deletion-tasks/**', (route) => {
      taskPolls += 1;
      if (taskPolls === 1) {
        imageRemoved = true;
        return route.fulfill(ok(deletionTask({ processedImages: 1 })));
      }
      if (taskPolls === 2) {
        return route.fulfill(ok(deletionTask({ processedImages: 1 })));
      }
      return route.fulfill(
        ok(
          deletionTask({
            status: 'completed',
            processedImages: 2,
            deletedFiles: 10,
            deletedFolders: 2,
            currentName: null,
            finishedAt: '2026-12-09T00:00:05.000Z',
          }),
        ),
      );
    });

    await page.goto('/gallery');
    await expect(page.locator('.card')).toHaveCount(1);
    await page.getByText('album (2)').click({ button: 'right' });
    await expect(page.getByText('删除文件夹')).toBeVisible();
    await page.getByText('删除文件夹').click();

    const confirmDialog = page.locator('.n-modal');
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText('预计 2 张图片（含子文件夹）');

    const confirmButton = page.getByTestId('folder-delete-confirm-button');
    await expect(confirmButton).toBeDisabled();
    await page.getByPlaceholder('确认删除').fill('确认删除');
    await expect(confirmButton).toBeEnabled();
    await confirmButton.click();

    await expect.poll(() => deleteCalled).toBe(true);

    // 删除进行中，图库列表随进度移除已删除图片
    const taskCard = page.getByTestId('folder-delete-task-card');
    await expect(taskCard).toContainText('正在删除文件夹');
    await expect(page.locator('.card')).toHaveCount(0);

    await expect(taskCard).toContainText('文件夹删除完成');
    await expect(taskCard).toContainText('已删除 2 张图片、2 个文件夹');

    await taskCard.getByRole('button', { name: '关闭' }).click();
    await expect(taskCard).toHaveCount(0);
  });
});

test.describe('图库复制链接', () => {
  test('弹窗展示原图与 WebP/AVIF 变体链接，并可复制到剪贴板', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);
    await page.route('**/api/images**', (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && url.pathname === '/api/images') {
        const detailed = image({
          variants_generated: 4,
          variant_details: JSON.stringify([
            {
              role: 'original',
              format: 'webp',
              key: 'images/cat.webp',
              url: 'https://cdn.example.com/images/cat.webp',
              status: 'done',
            },
            {
              role: 'original',
              format: 'avif',
              key: 'images/cat.avif',
              url: 'https://cdn.example.com/images/cat.avif',
              status: 'done',
            },
            {
              role: 'preview',
              format: 'webp',
              key: 'previews/cat.webp',
              url: 'https://cdn.example.com/previews/cat.webp',
              status: 'done',
            },
            {
              role: 'preview',
              format: 'avif',
              key: 'previews/cat.avif',
              url: 'https://cdn.example.com/previews/cat.avif',
              status: 'done',
            },
          ]),
        });
        return route.fulfill(ok({ items: [detailed], total: 1, page: 1, pageSize: 48 }));
      }
      return route.fallback();
    });

    await page.goto('/gallery');

    const card = page.locator('.card').first();
    await expect(card.locator('.name')).toHaveText('cat.png');
    await card.getByRole('button', { name: '复制链接' }).click();

    const modal = page.locator('.n-modal');
    await expect(modal).toBeVisible();

    const rowWithLabel = (label: string) =>
      modal.locator('.link-row').filter({ has: page.getByText(label, { exact: true }) });

    await expect(rowWithLabel('原图').locator('input')).toHaveValue(
      'https://cdn.example.com/images/cat.png',
    );
    await expect(rowWithLabel('原图 WebP').locator('input')).toHaveValue(
      'https://cdn.example.com/images/cat.webp',
    );
    await expect(rowWithLabel('原图 AVIF').locator('input')).toHaveValue(
      'https://cdn.example.com/images/cat.avif',
    );
    await expect(rowWithLabel('预览图').locator('input')).toHaveValue(
      'https://cdn.example.com/previews/cat.webp',
    );
    await expect(rowWithLabel('预览 AVIF').locator('input')).toHaveValue(
      'https://cdn.example.com/previews/cat.avif',
    );

    await rowWithLabel('原图 WebP').getByRole('button', { name: '复制' }).click();
    await expect(page.getByText('已复制')).toBeVisible();

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe('https://cdn.example.com/images/cat.webp');
  });
});
