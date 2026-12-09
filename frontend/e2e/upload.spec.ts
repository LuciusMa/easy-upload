import { expect, test, type WebSocketRoute } from '@playwright/test';
import { loginAs, mockCommonApi, ok } from './fixtures';

test.describe('粘贴上传', () => {
  test('粘贴图片后创建批次，并通过 WebSocket 进度标记完成', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let uploadBody = '';
    await page.route('**/api/uploads', async (route) => {
      uploadBody = route.request().postDataBuffer()?.toString('utf8') ?? '';
      await route.fulfill(ok({ batchId: 'batch-e2e', totalFiles: 1 }));
    });
    // 订阅建立时的任务快照：任务仍在处理中，后续以 WebSocket 事件为准
    await page.route('**/api/uploads/batch-e2e', (route) =>
      route.fulfill(
        ok({ task: { status: 'running' }, files: [] }),
      ),
    );

    let resolveWs!: (ws: WebSocketRoute) => void;
    const wsReady = new Promise<WebSocketRoute>((resolve) => {
      resolveWs = resolve;
    });
    await page.routeWebSocket(/\/ws\/progress/, (ws) => {
      resolveWs(ws);
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: '上传图片' })).toBeVisible();

    // 模拟系统剪贴板中的图片粘贴（DropZone 监听 document 的 paste 事件）
    await page.evaluate(() => {
      const data = new DataTransfer();
      const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'clipboard.png', {
        type: 'image/png',
      });
      data.items.add(file);
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      document.dispatchEvent(event);
    });

    await expect(page.getByText('上传队列（1）')).toBeVisible();
    const row = page.locator('.panel .row').first();
    const relativePath = (await row.locator('.name').textContent()) ?? '';
    expect(relativePath).toMatch(/^pasted-\d+\.png$/);

    // 上传请求确实带上了粘贴生成的相对路径
    await expect
      .poll(() => uploadBody.includes(relativePath), { message: '等待上传请求发出' })
      .toBe(true);

    const ws = await wsReady;
    ws.send(
      JSON.stringify({
        type: 'file',
        batchId: 'batch-e2e',
        fileId: 1,
        relativePath,
        status: 'done',
        progress: 100,
      }),
    );
    ws.send(
      JSON.stringify({
        type: 'task',
        batchId: 'batch-e2e',
        status: 'completed',
        totalFiles: 1,
        completedFiles: 1,
        failedFiles: 0,
      }),
    );

    await expect(row.getByText('完成')).toBeVisible();
  });
});

test.describe('上传队列跨页面保持', () => {
  test('切换到图库再返回上传页，队列与进度仍然保留', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);
    await page.route('**/api/images**', (route) =>
      route.fulfill(ok({ items: [], total: 0, page: 1, pageSize: 48 })),
    );
    await page.route('**/api/uploads', (route) =>
      route.fulfill(ok({ batchId: 'batch-nav', totalFiles: 1 })),
    );
    await page.route('**/api/uploads/batch-nav', (route) =>
      route.fulfill(ok({ task: { status: 'running' }, files: [] })),
    );

    let resolveWs!: (ws: WebSocketRoute) => void;
    const wsReady = new Promise<WebSocketRoute>((resolve) => {
      resolveWs = resolve;
    });
    await page.routeWebSocket(/\/ws\/progress/, (ws) => {
      resolveWs(ws);
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: '上传图片' })).toBeVisible();

    await page.evaluate(() => {
      const data = new DataTransfer();
      const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'clipboard.png', {
        type: 'image/png',
      });
      data.items.add(file);
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      document.dispatchEvent(event);
    });

    await expect(page.getByText('上传队列（1）')).toBeVisible();
    const row = page.locator('.panel .row').first();
    const relativePath = (await row.locator('.name').textContent()) ?? '';

    // 离开上传页
    await page.locator('.n-menu').getByText('图库', { exact: true }).click();
    await expect(page).toHaveURL(/\/gallery/);

    // 其他页面通过右下角任务卡持续展示上传进度
    const uploadCard = page.getByTestId('upload-task-card');
    await expect(uploadCard).toBeVisible();
    await expect(uploadCard).toContainText('上传队列（1）');
    await expect(uploadCard).toContainText(relativePath);

    // 返回后队列仍在，任务卡隐藏
    await page.locator('.n-menu').getByText('上传', { exact: true }).click();
    await expect(page.getByRole('heading', { name: '上传图片' })).toBeVisible();
    await expect(page.getByTestId('upload-task-card')).toHaveCount(0);
    await expect(page.locator('.panel .row')).toHaveCount(1);
    await expect(page.locator('.panel .row .name').first()).toHaveText(relativePath);

    // 离开期间建立的进度连接继续有效，返回后仍能收到完成事件
    const ws = await wsReady;
    ws.send(
      JSON.stringify({
        type: 'file',
        batchId: 'batch-nav',
        fileId: 1,
        relativePath,
        status: 'done',
        progress: 100,
      }),
    );
    ws.send(
      JSON.stringify({
        type: 'task',
        batchId: 'batch-nav',
        status: 'completed',
        totalFiles: 1,
        completedFiles: 1,
        failedFiles: 0,
      }),
    );

    await expect(page.locator('.panel .row').first().getByText('完成')).toBeVisible();
  });
});

test.describe('进度事件缺失兜底', () => {
  test('订阅前批次已完成时，用任务快照纠正状态，不误报失败', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    await page.route('**/api/uploads', (route) =>
      route.fulfill(ok({ batchId: 'batch-race', totalFiles: 1 })),
    );

    let statusCalls = 0;
    let relativePath = '';
    await page.route('**/api/uploads/batch-race', (route) => {
      statusCalls += 1;
      if (statusCalls === 1) {
        // 订阅建立时批次尚未完成
        return route.fulfill(ok({ task: { status: 'running' }, files: [] }));
      }
      // 批次结束后再查询：逐文件事件虽然丢失，但快照里有最终状态
      return route.fulfill(
        ok({
          task: { status: 'completed' },
          files: [
            {
              relative_path: relativePath,
              status: 'dedup_hit',
              progress: 100,
              error_message: null,
              dedupOriginalUrl: 'https://cdn.example.com/test2/a.png',
              dedupPreviewUrl: null,
            },
          ],
        }),
      );
    });

    let resolveWs!: (ws: WebSocketRoute) => void;
    const wsReady = new Promise<WebSocketRoute>((resolve) => {
      resolveWs = resolve;
    });
    await page.routeWebSocket(/\/ws\/progress/, (ws) => {
      resolveWs(ws);
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: '上传图片' })).toBeVisible();
    await page.evaluate(() => {
      const data = new DataTransfer();
      const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'clipboard.png', {
        type: 'image/png',
      });
      data.items.add(file);
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      document.dispatchEvent(event);
    });

    await expect(page.getByText('上传队列（1）')).toBeVisible();
    const row = page.locator('.panel .row').first();
    relativePath = (await row.locator('.name').textContent()) ?? '';

    // 等首次快照请求完成后，再发送「批次完成」事件（不发送任何逐文件事件）
    await expect.poll(() => statusCalls).toBeGreaterThan(0);
    const ws = await wsReady;
    ws.send(
      JSON.stringify({
        type: 'task',
        batchId: 'batch-race',
        status: 'completed',
        totalFiles: 1,
        completedFiles: 1,
        failedFiles: 0,
      }),
    );

    await expect(row.getByText('秒传')).toBeVisible();
    await expect(row.getByText('复制原图')).toBeVisible();
    await expect(row.getByText('失败')).toHaveCount(0);
  });
});
