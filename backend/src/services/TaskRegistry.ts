interface TaskLike {
  taskId: string;
  status: string;
}

const DEFAULT_RETENTION_MS = 30 * 60 * 1000;

/**
 * 内存态异步任务注册表。
 * 后台任务（派生文件修复、文件夹删除等）用它复用运行中的任务、
 * 查询进度，并在完成后保留一段时间供前端拉取结果。
 */
export class TaskRegistry<K, T extends TaskLike> {
  private readonly tasks = new Map<string, T>();

  constructor(
    private readonly keyOf: (task: T) => K,
    private readonly retentionMs: number = DEFAULT_RETENTION_MS,
  ) {}

  /** 查找同一资源上运行中的任务 */
  findRunning(key: K): T | undefined {
    for (const task of this.tasks.values()) {
      if (task.status === 'running' && this.keyOf(task) === key) return task;
    }
    return undefined;
  }

  add(task: T): void {
    this.tasks.set(task.taskId, task);
  }

  get(taskId: string): T | undefined {
    return this.tasks.get(taskId);
  }

  /** 任务结束后延迟清理，保证前端还能查询到最终结果 */
  scheduleRemoval(taskId: string): void {
    setTimeout(() => this.tasks.delete(taskId), this.retentionMs).unref();
  }
}
