/**
 * 运行环境判断与桌面端 sidecar 地址。
 * 桌面端端口由 Tauri 命令 get_backend_port 注入，避免前端与 Rust 各写一份。
 */

/** Rust 未返回端口时的兜底值（正常流程不会用到） */
const DEFAULT_DESKTOP_PORT = 18080;

let desktopPort = DEFAULT_DESKTOP_PORT;

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function getTauriInternals(): TauriInternals | undefined {
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

/** 是否运行在 Tauri 桌面端 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** 桌面端启动前调用：从 Rust 读取实际 sidecar 端口 */
export async function initDesktopRuntime(): Promise<void> {
  if (!isDesktop()) return;
  try {
    const port = await getTauriInternals()?.invoke<number>('get_backend_port');
    if (typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535) {
      desktopPort = port;
    }
  } catch {
    // 命令不可用时保持兜底端口，避免影响启动
  }
}

/** 后端 HTTP 基础地址 */
export function apiBaseUrl(): string {
  return isDesktop() ? `http://127.0.0.1:${desktopPort}` : '/';
}

/** 后端 WebSocket 基础地址（不含路径） */
export function wsBaseUrl(): string {
  if (isDesktop()) return `ws://127.0.0.1:${desktopPort}`;
  const protocol = typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${location.host}`;
}

/** 仅测试用：重置桌面端端口缓存 */
export function _resetDesktopPortForTest(): void {
  desktopPort = DEFAULT_DESKTOP_PORT;
}
