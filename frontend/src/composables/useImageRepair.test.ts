import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairTask } from '@/api/types';

const mocks = vi.hoisted(() => ({
  startRepair: vi.fn(),
  repairTask: vi.fn(),
}));

vi.mock('@/api', () => ({ imageApi: mocks }));

import { useImageRepair } from './useImageRepair';

function makeTask(overrides: Partial<RepairTask> = {}): RepairTask {
  return {
    taskId: 'repair-1',
    providerConfigId: 1,
    status: 'running',
    totalImages: 3,
    processedImages: 0,
    updatedImages: 0,
    skippedImages: 0,
    failedCount: 0,
    currentName: 'a.png',
    failedImageDetails: [],
    error: null,
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

describe('useImageRepair', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.startRepair.mockReset();
    mocks.repairTask.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('创建任务后轮询，直到完成后停止并保留结果', async () => {
    const running = makeTask();
    const completed = makeTask({
      status: 'completed',
      processedImages: 3,
      updatedImages: 2,
      skippedImages: 1,
      currentName: null,
      finishedAt: '2026-12-09T00:00:05.000Z',
    });
    mocks.startRepair.mockResolvedValue(running);
    mocks.repairTask.mockResolvedValue(completed);

    const { task, start, dismiss } = useImageRepair();
    await start(1, { preview: true, variants: true, force: false });

    expect(mocks.startRepair).toHaveBeenCalledWith(1, {
      preview: true,
      variants: true,
      force: false,
    });
    expect(task.value?.status).toBe('running');

    await vi.advanceTimersByTimeAsync(500);

    expect(mocks.repairTask).toHaveBeenCalledWith('repair-1');
    expect(task.value?.status).toBe('completed');
    expect(task.value?.updatedImages).toBe(2);

    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.repairTask).toHaveBeenCalledTimes(1);

    dismiss();
    expect(task.value).toBeNull();
  });

  it('已有运行中的任务时拒绝重复启动', async () => {
    mocks.startRepair.mockResolvedValue(makeTask());

    const { start, dismiss } = useImageRepair();
    await start(1, { preview: true, variants: false, force: false });

    await expect(
      start(1, { preview: true, variants: false, force: false }),
    ).rejects.toThrow('已有修复任务正在进行');

    mocks.repairTask.mockResolvedValue(makeTask({ status: 'completed' }));
    await vi.advanceTimersByTimeAsync(500);
    dismiss();
  });
});
