import { ref, type Ref } from 'vue';

/** 后端异步任务快照的公共字段 */
export interface PollableTask {
  taskId: string;
  status: 'running' | 'completed' | 'failed';
  error: string | null;
  currentName: string | null;
  finishedAt: string | null;
}

export interface TaskPollerOptions<T extends PollableTask> {
  /** 按任务 ID 拉取最新进度 */
  fetch: (taskId: string) => Promise<T>;
  /** 轮询失败提示的前缀，如「删除进度」 */
  progressLabel: string;
}

export interface TaskPoller<T extends PollableTask> {
  task: Ref<T | null>;
  /** 开始新一轮轮询前重置计时器 */
  begin(): void;
  /** 记录新建任务并在运行中时启动轮询 */
  track(task: T): T;
  dismiss(): void;
}

const POLL_INTERVAL = 500;
const MAX_POLL_FAILURES = 5;

/**
 * 异步任务轮询器。
 * 文件夹删除、派生文件修复等后台任务共用同一套轮询与失败重试逻辑。
 * 状态由调用方以模块级单例持有，切换页面后仍能继续更新。
 */
export function createTaskPoller<T extends PollableTask>(
  options: TaskPollerOptions<T>,
): TaskPoller<T> {
  const task = ref(null) as Ref<T | null>;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function schedule(taskId: string, gen: number, failures: number): void {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void poll(taskId, gen, failures);
    }, POLL_INTERVAL);
  }

  function markFailedLocally(error: string): void {
    const current = task.value;
    if (!current) return;
    task.value = {
      ...current,
      status: 'failed',
      error,
      currentName: null,
      finishedAt: new Date().toISOString(),
    };
  }

  async function poll(taskId: string, gen: number, failures: number): Promise<void> {
    try {
      const latest = await options.fetch(taskId);
      if (gen !== generation) return;
      task.value = latest;
      if (latest.status === 'running') schedule(taskId, gen, 0);
    } catch (e) {
      if (gen !== generation) return;
      if (failures + 1 >= MAX_POLL_FAILURES) {
        markFailedLocally(`无法获取${options.progressLabel}：${(e as Error).message}`);
        return;
      }
      schedule(taskId, gen, failures + 1);
    }
  }

  function begin(): void {
    clearTimer();
    generation += 1;
  }

  function track(created: T): T {
    task.value = created;
    if (created.status === 'running') {
      schedule(created.taskId, generation, 0);
    }
    return created;
  }

  function dismiss(): void {
    if (task.value?.status === 'running') return;
    clearTimer();
    generation += 1;
    task.value = null;
  }

  return { task, begin, track, dismiss };
}
