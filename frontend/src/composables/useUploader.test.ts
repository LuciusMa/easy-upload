import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  status: vi.fn(),
  connect: vi.fn(),
  stop: vi.fn(),
  stopAll: vi.fn(),
}));

vi.mock('@/api', () => ({
  uploadApi: { start: mocks.start, status: mocks.status },
}));

vi.mock('./useUploadProgress', () => ({
  useUploadProgress: () => ({
    connected: { value: false },
    connect: mocks.connect,
    stopAll: mocks.stopAll,
  }),
}));

import { useUploader, resetUploadQueue } from './useUploader';

function file(name: string): File {
  return new File(['x'], name, { type: 'image/jpeg' });
}

describe('useUploader', () => {
  beforeEach(() => {
    resetUploadQueue();
    mocks.start.mockReset();
    mocks.status.mockReset();
    mocks.status.mockResolvedValue(null);
    mocks.connect.mockReset();
    mocks.stop.mockReset();
    mocks.stopAll.mockReset();
    mocks.connect.mockReturnValue({ stop: mocks.stop });
  });

  it('未选择图床时拒绝添加文件', () => {
    const uploader = useUploader(() => null);
    expect(() => uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }])).toThrow(
      '请先选择图床',
    );
  });

  it('同队列重名自动追加序号', () => {
    const uploader = useUploader(() => 1);

    uploader.addFiles(
      [
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('a.jpg'), relativePath: 'dir/a.jpg' },
      ],
      false,
    );

    expect(uploader.items.map((i) => i.relativePath)).toEqual([
      'a.jpg',
      'a(1).jpg',
      'a(2).jpg',
      'dir/a.jpg',
    ]);
  });

  it('按 90 个一批提交，并写入 batchId 与上传状态', async () => {
    mocks.start
      .mockResolvedValueOnce({ batchId: 'b1', totalFiles: 90 })
      .mockResolvedValueOnce({ batchId: 'b2', totalFiles: 5 });
    const uploader = useUploader(() => 1);

    const picked = Array.from({ length: 95 }, (_, i) => ({
      file: file(`${i}.jpg`),
      relativePath: `${i}.jpg`,
    }));
    uploader.addFiles(picked, false);
    await uploader.flush();

    expect(mocks.start).toHaveBeenCalledTimes(2);
    const manifest1 = JSON.parse(
      (mocks.start.mock.calls[0]![0] as FormData).get('manifest') as string,
    ) as unknown[];
    const manifest2 = JSON.parse(
      (mocks.start.mock.calls[1]![0] as FormData).get('manifest') as string,
    ) as unknown[];
    expect(manifest1).toHaveLength(90);
    expect(manifest2).toHaveLength(5);

    expect(uploader.items.every((i) => i.status === 'uploading')).toBe(true);
    expect(uploader.items[0]!.batchId).toBe('b1');
    expect(uploader.items[94]!.batchId).toBe('b2');
    expect(mocks.connect).toHaveBeenCalledTimes(2);
  });

  it('上传传输阶段按实际进度更新进度条（0~15%）', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 1 });
    const uploader = useUploader(() => 1);
    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }]);

    const onProgress = mocks.start.mock.calls[0]![1] as (percent: number) => void;
    onProgress(50);

    expect(uploader.items[0]!.progress).toBe(8);
    await uploader.flush();
  });

  it('处理 dedup_hit 事件并保存后端返回的链接', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 2 });
    const uploader = useUploader(() => 1);
    uploader.addFiles(
      [
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('b.jpg'), relativePath: 'b.jpg' },
      ],
      false,
    );
    await uploader.flush();

    const callbacks = mocks.connect.mock.calls[0]![1] as {
      onFile: (e: Record<string, unknown>) => void;
      onTask: (e: Record<string, unknown>) => void;
    };
    callbacks.onFile({
      relativePath: 'a.jpg',
      status: 'dedup_hit',
      progress: 100,
      dedupOriginalUrl: 'https://cdn/a.jpg',
      dedupPreviewUrl: null,
    });
    callbacks.onFile({ relativePath: 'b.jpg', status: 'uploading', progress: 50 });

    expect(uploader.items[0]).toMatchObject({
      status: 'dedup_hit',
      dedupOriginalUrl: 'https://cdn/a.jpg',
      dedupPreviewUrl: null,
    });

    callbacks.onTask({});
    await new Promise((r) => setTimeout(r, 0));
    expect(uploader.items[0]!.status).toBe('dedup_hit');
    expect(uploader.items[1]!.status).toBe('failed');
    expect(uploader.items[1]!.error).toBe('连接中断，请重试');
    expect(mocks.stop).toHaveBeenCalled();
  });

  it('订阅前批次已完成时，用任务快照纠正状态而不是误报失败', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 2 });
    mocks.status.mockResolvedValue({
      task: { status: 'completed' },
      files: [
        {
          relative_path: 'a.jpg',
          status: 'dedup_hit',
          progress: 100,
          error_message: null,
          dedupOriginalUrl: 'https://cdn/a.jpg',
          dedupPreviewUrl: 'https://cdn/a.webp',
        },
        { relative_path: 'b.jpg', status: 'done', progress: 100, error_message: null },
      ],
    });
    const uploader = useUploader(() => 1);
    uploader.addFiles(
      [
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('b.jpg'), relativePath: 'b.jpg' },
      ],
      false,
    );
    await uploader.flush();

    const callbacks = mocks.connect.mock.calls[0]![1] as { onTask: () => void };
    callbacks.onTask();
    await new Promise((r) => setTimeout(r, 0));

    expect(uploader.items[0]).toMatchObject({
      status: 'dedup_hit',
      progress: 100,
      dedupOriginalUrl: 'https://cdn/a.jpg',
      dedupPreviewUrl: 'https://cdn/a.webp',
    });
    expect(uploader.items[1]).toMatchObject({ status: 'done', progress: 100 });
    expect(uploader.items.some((i) => i.status === 'failed')).toBe(false);
    expect(mocks.stop).toHaveBeenCalled();
  });

  it('乱序到达的旧进度事件不会让已完成状态回退', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 1 });
    const uploader = useUploader(() => 1);
    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }], false);
    await uploader.flush();

    const callbacks = mocks.connect.mock.calls[0]![1] as {
      onFile: (e: Record<string, unknown>) => void;
    };
    callbacks.onFile({ relativePath: 'a.jpg', status: 'done', progress: 100 });
    callbacks.onFile({ relativePath: 'a.jpg', status: 'uploading', progress: 35 });

    expect(uploader.items[0]).toMatchObject({ status: 'done', progress: 100 });
  });

  it('retry 重置失败项并重新提交', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 1 });
    const uploader = useUploader(() => 1);
    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }], false);
    await uploader.flush();

    const item = uploader.items[0]!;
    item.status = 'failed';
    item.error = '上传失败';
    item.progress = 60;

    uploader.retry([item]);
    await new Promise((r) => setTimeout(r, 0));

    expect(mocks.start).toHaveBeenCalledTimes(2);
    expect(item.error).toBeUndefined();
    expect(item.status).toBe('uploading');
  });

  it('clearDone 只移除完成/秒传/跳过项', () => {
    const uploader = useUploader(() => 1);
    uploader.addFiles(
      [
        { file: file('a.jpg'), relativePath: 'a.jpg' },
        { file: file('b.jpg'), relativePath: 'b.jpg' },
        { file: file('c.jpg'), relativePath: 'c.jpg' },
      ],
      false,
    );
    uploader.items[0]!.status = 'done';
    uploader.items[1]!.status = 'dedup_hit';
    uploader.items[2]!.status = 'uploading';

    uploader.clearDone();
    expect(uploader.items).toHaveLength(1);
    expect(uploader.items[0]!.relativePath).toBe('c.jpg');

    uploader.clearAll();
    expect(uploader.items).toHaveLength(0);
  });

  it('重复添加正在上传的文件会被忽略，避免并发重复上传', () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 1 });
    const uploader = useUploader(() => 1);

    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }]);
    // 首次提交已同步进入 uploading，再次拖入同名文件应被忽略
    const again = uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }]);

    expect(again).toEqual({ added: 0, skipped: 1 });
    expect(uploader.items).toHaveLength(1);
  });

  it('上传过程中新增的文件会继续提交，不会卡在等待状态', async () => {
    let resolveStart!: (value: { batchId: string; totalFiles: number }) => void;
    mocks.start
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStart = resolve;
          }),
      )
      .mockResolvedValueOnce({ batchId: 'b2', totalFiles: 1 });
    const uploader = useUploader(() => 1);

    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }]);
    const next = uploader.addFiles([{ file: file('b.jpg'), relativePath: 'b.jpg' }]);
    expect(next.added).toBe(1);
    expect(uploader.items[1]!.status).toBe('pending');

    resolveStart({ batchId: 'b1', totalFiles: 1 });
    await uploader.flush();

    expect(mocks.start).toHaveBeenCalledTimes(2);
    expect(uploader.items[1]!.status).toBe('uploading');
    expect(uploader.uploading.value).toBe(false);
  });

  it('并发调用 flush 不会重复提交同一批文件', async () => {
    mocks.start.mockResolvedValue({ batchId: 'b1', totalFiles: 1 });
    const uploader = useUploader(() => 1);
    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }], false);

    await Promise.all([uploader.flush(), uploader.flush()]);

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it('队列为全局单例，多个组件实例共享同一份状态', () => {
    const first = useUploader(() => 1);
    first.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }], false);

    const second = useUploader(() => 1);
    expect(second.items).toBe(first.items);
    expect(second.items).toHaveLength(1);
  });

  it('存在进行中的上传时，关闭页面会被拦截', () => {
    const uploader = useUploader(() => 1);
    uploader.addFiles([{ file: file('a.jpg'), relativePath: 'a.jpg' }], false);

    const blocked = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);

    uploader.clearAll();
    const allowed = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(allowed);
    expect(allowed.defaultPrevented).toBe(false);
  });
});
