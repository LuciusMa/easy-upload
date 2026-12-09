import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test, type WebSocketRoute } from '@playwright/test';
import { loginAs, mockCommonApi, ok } from './fixtures';

const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

test.describe('文件夹上传', () => {
  test('选择目录后保留相对路径过滤非图片，并完成上传', async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), 'easyupload-e2e-'));
    const folder = basename(dir);
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'root.png'), TINY_PNG);
    writeFileSync(join(dir, 'sub', 'child.jpg'), TINY_PNG);
    writeFileSync(join(dir, 'notes.txt'), 'not an image');

    try {
      await loginAs(page);
      await mockCommonApi(page);

      let uploadBody = '';
      await page.route('**/api/uploads', async (route) => {
        uploadBody = route.request().postDataBuffer()?.toString('utf8') ?? '';
        await route.fulfill(ok({ batchId: 'batch-folder', totalFiles: 2 }));
      });

      let resolveWs!: (ws: WebSocketRoute) => void;
      const wsReady = new Promise<WebSocketRoute>((resolve) => {
        resolveWs = resolve;
      });
      await page.routeWebSocket(/\/ws\/progress/, (ws) => {
        resolveWs(ws);
      });

      await page.goto('/');
      await page.locator('input[webkitdirectory]').setInputFiles(dir);

      await expect(page.getByText('上传队列（2）')).toBeVisible();
      const names = await page.locator('.panel .row .name').allTextContents();
      // webkitdirectory 的 webkitRelativePath 会带上所选目录名
      expect(names.sort()).toEqual([
        `${folder}/root.png`,
        `${folder}/sub/child.jpg`,
      ]);

      await expect
        .poll(() => uploadBody.includes(`${folder}/sub/child.jpg`), {
          message: '等待上传请求携带子目录路径',
        })
        .toBe(true);
      expect(uploadBody).toContain(`${folder}/root.png`);
      expect(uploadBody).not.toContain('notes.txt');

      const ws = await wsReady;
      for (const [index, relativePath] of names.entries()) {
        ws.send(
          JSON.stringify({
            type: 'file',
            batchId: 'batch-folder',
            fileId: index + 1,
            relativePath,
            status: 'done',
            progress: 100,
          }),
        );
      }
      ws.send(
        JSON.stringify({
          type: 'task',
          batchId: 'batch-folder',
          status: 'completed',
          totalFiles: 2,
          completedFiles: 2,
          failedFiles: 0,
        }),
      );

      for (const name of names) {
        const row = page.locator('.panel .row').filter({ hasText: name });
        await expect(row.getByText('完成')).toBeVisible();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('点击“选择文件夹”优先走 showDirectoryPicker', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    // 原生目录选择框无法自动化，注入 File System Access API 桩
    await page.addInitScript(() => {
      const makeFile = (name: string, type: string) =>
        new File([new Uint8Array([1])], name, { type });
      const fileHandle = (name: string, type: string) => ({
        kind: 'file',
        name,
        getFile: async () => makeFile(name, type),
      });
      const dirHandle = (name: string, children: unknown[]) => ({
        kind: 'directory',
        name,
        values: async function* () {
          yield* children;
        },
      });

      Object.defineProperty(window, 'showDirectoryPicker', {
        configurable: true,
        value: async () =>
          dirHandle('album', [
            fileHandle('a.png', 'image/png'),
            fileHandle('readme.txt', 'text/plain'),
            dirHandle('nested', [fileHandle('b.jpg', 'image/jpeg')]),
          ]),
      });
    });

    let uploadBody = '';
    await page.route('**/api/uploads', async (route) => {
      uploadBody = route.request().postDataBuffer()?.toString('utf8') ?? '';
      await route.fulfill(ok({ batchId: 'batch-picker', totalFiles: 2 }));
    });
    await page.routeWebSocket(/\/ws\/progress/, () => {});

    await page.goto('/');
    await page.getByRole('button', { name: '选择文件夹' }).click();

    await expect(page.getByText('上传队列（2）')).toBeVisible();
    const names = await page.locator('.panel .row .name').allTextContents();
    expect(names.sort()).toEqual(['album/a.png', 'album/nested/b.jpg']);

    await expect
      .poll(() => uploadBody.includes('album/nested/b.jpg'), {
        message: '等待上传请求携带子目录路径',
      })
      .toBe(true);
    expect(uploadBody).not.toContain('readme.txt');
  });
});
