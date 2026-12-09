import { imageApi } from '@/api';
import type { RepairOptions, RepairTask } from '@/api/types';
import { createTaskPoller } from './taskPoller';

// 任务状态放在模块级：切换页面后继续轮询，右下角任务卡始终能展示最新进度。
const poller = createTaskPoller<RepairTask>({
  fetch: (taskId) => imageApi.repairTask(taskId),
  progressLabel: '修复进度',
});

/**
 * 派生文件修复任务：创建后台任务并轮询进度。
 * 同一时间只跟踪一个运行中的任务，避免右下角卡片信息错乱。
 */
export function useImageRepair() {
  async function start(providerConfigId: number, options: RepairOptions): Promise<RepairTask> {
    if (poller.task.value?.status === 'running') {
      throw new Error('已有修复任务正在进行，请等待完成');
    }
    poller.begin();
    const created = await imageApi.startRepair(providerConfigId, options);
    return poller.track(created);
  }

  return { task: poller.task, start, dismiss: poller.dismiss };
}
