import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderDeletionTask } from '@/api/types';

const mocks = vi.hoisted(() => ({
  startDeletion: vi.fn(),
  deletionTask: vi.fn(),
}));

vi.mock('@/api', () => ({ folderApi: mocks }));

import { useFolderDeletion } from './useFolderDeletion';

function makeTask(overrides: Partial<FolderDeletionTask> = {}): FolderDeletionTask {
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
    currentName: 'a.png',
    residuals: [],
    failedImageDetails: [],
    error: null,
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

describe('useFolderDeletion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.startDeletion.mockReset();
    mocks.deletionTask.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('创建任务后轮询，直到完成后停止并保留结果', async () => {
    const running = makeTask();
    const completed = makeTask({
      status: 'completed',
      processedImages: 2,
      deletedFolders: 1,
      currentName: null,
      finishedAt: '2026-12-09T00:00:05.000Z',
    });
    mocks.startDeletion.mockResolvedValue(running);
    mocks.deletionTask.mockResolvedValue(completed);

    const { task, start, dismiss } = useFolderDeletion();
    await start(5);

    expect(mocks.startDeletion).toHaveBeenCalledWith(5);
    expect(task.value?.status).toBe('running');

    await vi.advanceTimersByTimeAsync(500);

    expect(mocks.deletionTask).toHaveBeenCalledWith('task-1');
    expect(task.value?.status).toBe('completed');
    expect(task.value?.processedImages).toBe(2);

    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.deletionTask).toHaveBeenCalledTimes(1);

    dismiss();
    expect(task.value).toBeNull();
  });
});
