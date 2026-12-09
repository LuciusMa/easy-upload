import { folderApi } from '@/api';
import type { FolderDeletionTask } from '@/api/types';
import { createTaskPoller } from './taskPoller';

// 任务状态放在模块级：切换页面后继续轮询，右下角任务卡始终能展示最新进度。
const poller = createTaskPoller<FolderDeletionTask>({
  fetch: (taskId) => folderApi.deletionTask(taskId),
  progressLabel: '删除进度',
});

/**
 * 文件夹删除任务：创建后台任务并轮询进度。
 * 同一时间只跟踪一个运行中的任务，避免右下角卡片信息错乱。
 */
export function useFolderDeletion() {
  async function start(folderId: number): Promise<FolderDeletionTask> {
    if (poller.task.value?.status === 'running') {
      throw new Error('已有删除任务正在进行，请等待完成');
    }
    poller.begin();
    const created = await folderApi.startDeletion(folderId);
    return poller.track(created);
  }

  return { task: poller.task, start, dismiss: poller.dismiss };
}
