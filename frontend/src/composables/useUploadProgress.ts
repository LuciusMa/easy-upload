import { ref } from 'vue';
import { getToken } from '@/api/client';
import { wsBaseUrl } from '@/config';
import type { FileProgressEvent, TaskProgressEvent } from '@/api/types';

export interface ProgressCallbacks {
  onFile?: (e: FileProgressEvent) => void;
  onTask?: (e: TaskProgressEvent) => void;
  onOpen?: () => void;
  onClosed?: () => void;
}

export interface ProgressSubscription {
  /** 主动结束订阅（不会触发 onClosed） */
  stop: () => void;
}

const MAX_RETRY = 3;

/**
 * 上传批次进度 WebSocket 订阅。
 * 每个批次独立一条连接，断线自动重连，最多 3 次，指数退避（1s / 2s / 4s）。
 * 连接不绑定组件生命周期，便于上传队列跨页面继续跟踪。
 */
export function useUploadProgress() {
  const connected = ref(false);
  const sockets = new Set<WebSocket>();

  function updateConnected(): void {
    connected.value = sockets.size > 0;
  }

  function connect(batchId: string, callbacks: ProgressCallbacks): ProgressSubscription {
    let ws: WebSocket | null = null;
    let retries = 0;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function open(): void {
      const params = new URLSearchParams({ taskId: batchId });
      const token = getToken();
      if (token) params.set('token', token);
      const socket = new WebSocket(`${wsBaseUrl()}/ws/progress?${params.toString()}`);
      ws = socket;
      sockets.add(socket);
      updateConnected();

      socket.onopen = () => {
        retries = 0;
        callbacks.onOpen?.();
      };

      socket.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as Record<string, unknown>;
          if (typeof data.fileId === 'number') {
            callbacks.onFile?.(data as unknown as FileProgressEvent);
          } else if (typeof data.totalFiles === 'number') {
            callbacks.onTask?.(data as unknown as TaskProgressEvent);
          }
          // subscribed / pong 忽略
        } catch {
          // 非 JSON 消息忽略
        }
      };

      socket.onclose = () => {
        sockets.delete(socket);
        updateConnected();
        if (stopped) return;
        if (retries < MAX_RETRY) {
          const delay = 2 ** retries * 1000;
          retries += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            open();
          }, delay);
        } else {
          callbacks.onClosed?.();
        }
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    open();

    return {
      stop(): void {
        stopped = true;
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        if (ws) {
          // 主动停止：摘掉监听，避免触发 onClosed 误判为断线
          ws.onopen = null;
          ws.onmessage = null;
          ws.onclose = null;
          ws.onerror = null;
          sockets.delete(ws);
          updateConnected();
          ws.close();
          ws = null;
        }
      },
    };
  }

  /** 停止全部订阅（测试/退出时清理） */
  function stopAll(): void {
    for (const socket of sockets) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    }
    sockets.clear();
    updateConnected();
  }

  return { connected, connect, stopAll };
}
