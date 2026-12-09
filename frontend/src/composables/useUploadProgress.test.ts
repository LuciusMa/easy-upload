import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * 特征测试：锁定上传进度 WebSocket 订阅的行为——
 * 连接地址与鉴权参数、消息分流、断线重连退避、主动停止与全局清理。
 */

const mocks = vi.hoisted(() => ({
  getToken: vi.fn(),
}));

vi.mock('@/api/client', () => ({ getToken: mocks.getToken }));
vi.mock('@/config', () => ({ wsBaseUrl: () => 'ws://test-host' }));

import { useUploadProgress } from './useUploadProgress';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  url: string;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  close(): void {
    this.closed = true;
  }

  emitMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitClose(): void {
    this.onclose?.();
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  mocks.getToken.mockReturnValue('jwt-token');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useUploadProgress 特征', () => {
  it('连接地址携带 taskId 与 token', () => {
    const progress = useUploadProgress();
    progress.connect('batch-1', {});

    expect(FakeWebSocket.instances).toHaveLength(1);
    const url = new URL(FakeWebSocket.instances[0]!.url);
    expect(url.origin).toBe('ws://test-host');
    expect(url.pathname).toBe('/ws/progress');
    expect(url.searchParams.get('taskId')).toBe('batch-1');
    expect(url.searchParams.get('token')).toBe('jwt-token');
    expect(progress.connected.value).toBe(true);

    progress.stopAll();
    expect(progress.connected.value).toBe(false);
  });

  it('无 token 时不追加 token 参数', () => {
    mocks.getToken.mockReturnValue('');
    const progress = useUploadProgress();
    progress.connect('batch-2', {});

    const url = new URL(FakeWebSocket.instances[0]!.url);
    expect(url.searchParams.has('token')).toBe(false);

    progress.stopAll();
  });

  it('按消息字段分流到 onFile / onTask，忽略控制消息与非法 JSON', () => {
    const onFile = vi.fn();
    const onTask = vi.fn();
    const progress = useUploadProgress();
    progress.connect('batch-3', { onFile, onTask });

    const socket = FakeWebSocket.instances[0]!;
    socket.emitMessage({ fileId: 1, relativePath: 'a.png', status: 'done', progress: 100 });
    expect(onFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 1, status: 'done' }),
    );

    socket.emitMessage({ totalFiles: 2, status: 'completed', completedFiles: 2, failedFiles: 0 });
    expect(onTask).toHaveBeenCalledWith(expect.objectContaining({ totalFiles: 2 }));

    socket.emitMessage({ type: 'subscribed', batchId: 'batch-3', code: 0 });
    socket.emitMessage({ type: 'pong' });
    socket.onmessage?.({ data: 'not-json' });
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onTask).toHaveBeenCalledTimes(1);

    progress.stopAll();
  });

  it('断线后按 1s/2s/4s 退避重连，超过上限触发 onClosed', () => {
    vi.useFakeTimers();
    const onClosed = vi.fn();
    const progress = useUploadProgress();
    progress.connect('batch-4', { onClosed });

    expect(FakeWebSocket.instances).toHaveLength(1);

    // 第 1 次断线：1s 后重连
    FakeWebSocket.instances[0]!.emitClose();
    vi.advanceTimersByTime(999);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 第 2 次断线：2s 后重连
    FakeWebSocket.instances[1]!.emitClose();
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(3);

    // 第 3 次断线：4s 后重连
    FakeWebSocket.instances[2]!.emitClose();
    vi.advanceTimersByTime(4000);
    expect(FakeWebSocket.instances).toHaveLength(4);

    // 第 4 次断线：重试次数已用尽，通知调用方
    FakeWebSocket.instances[3]!.emitClose();
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(4);

    progress.stopAll();
  });

  it('主动 stop 不触发 onClosed，也不安排重连', () => {
    vi.useFakeTimers();
    const onClosed = vi.fn();
    const progress = useUploadProgress();
    const sub = progress.connect('batch-5', { onClosed });

    const socket = FakeWebSocket.instances[0]!;
    sub.stop();
    expect(socket.closed).toBe(true);

    vi.advanceTimersByTime(10_000);
    expect(onClosed).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
