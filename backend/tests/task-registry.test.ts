import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskRegistry } from '../src/services/TaskRegistry.js';

interface TestTask {
  taskId: string;
  status: 'running' | 'completed';
  owner: number;
}

describe('TaskRegistry', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('按资源查找运行中的任务', () => {
    const registry = new TaskRegistry<number, TestTask>((t) => t.owner);
    const task: TestTask = { taskId: 't1', status: 'running', owner: 7 };
    registry.add(task);

    expect(registry.findRunning(7)).toBe(task);
    expect(registry.findRunning(8)).toBeUndefined();

    task.status = 'completed';
    expect(registry.findRunning(7)).toBeUndefined();
  });

  it('按 ID 查询，并在保留期后自动清理', () => {
    vi.useFakeTimers();
    const registry = new TaskRegistry<number, TestTask>((t) => t.owner, 1000);
    const task: TestTask = { taskId: 't1', status: 'completed', owner: 1 };
    registry.add(task);
    registry.scheduleRemoval(task.taskId);

    expect(registry.get('t1')).toBe(task);

    vi.advanceTimersByTime(1000);
    expect(registry.get('t1')).toBeUndefined();
  });
});
