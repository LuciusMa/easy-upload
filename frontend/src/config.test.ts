import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  _resetDesktopPortForTest,
  apiBaseUrl,
  initDesktopRuntime,
  isDesktop,
  wsBaseUrl,
} from './config';

function setDesktop(value: boolean, internals?: Record<string, unknown>): void {
  if (value) {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: internals ?? {},
      configurable: true,
    });
  } else {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
}

afterEach(() => {
  setDesktop(false);
  _resetDesktopPortForTest();
});

describe('运行环境配置', () => {
  it('Web 端使用相对 API 地址', () => {
    setDesktop(false);
    expect(isDesktop()).toBe(false);
    expect(apiBaseUrl()).toBe('/');
  });

  it('桌面端使用本机 sidecar 地址', () => {
    setDesktop(true);
    expect(isDesktop()).toBe(true);
    expect(apiBaseUrl()).toBe('http://127.0.0.1:18080');
    expect(wsBaseUrl()).toBe('ws://127.0.0.1:18080');
  });

  it('桌面端从指定 Tauri 命令读取实际端口', async () => {
    const invoke = vi.fn(async () => 19000);
    setDesktop(true, { invoke });
    await initDesktopRuntime();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('get_backend_port');
    expect(apiBaseUrl()).toBe('http://127.0.0.1:19000');
    expect(wsBaseUrl()).toBe('ws://127.0.0.1:19000');
  });

  it.each([1, 65535])('接受合法边界端口 %i', async (port) => {
    setDesktop(true, { invoke: async () => port });
    await initDesktopRuntime();
    expect(apiBaseUrl()).toBe(`http://127.0.0.1:${port}`);
  });

  it.each([0, -1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '19000', null, undefined])(
    '拒绝非法端口 %s 并保留默认端口',
    async (port) => {
      setDesktop(true, { invoke: async () => port });
      await initDesktopRuntime();
      expect(apiBaseUrl()).toBe('http://127.0.0.1:18080');
    },
  );

  it('端口获取失败时回退默认端口', async () => {
    setDesktop(true, {
      invoke: async () => {
        throw new Error('command not found');
      },
    });
    await initDesktopRuntime();
    expect(apiBaseUrl()).toBe('http://127.0.0.1:18080');
  });

  it('Web 端根据页面协议选择 ws 或 wss', () => {
    setDesktop(false);
    vi.stubGlobal('location', { protocol: 'https:', host: 'img.example.com' });
    expect(wsBaseUrl()).toBe('wss://img.example.com');

    vi.stubGlobal('location', { protocol: 'http:', host: 'img.example.com:8080' });
    expect(wsBaseUrl()).toBe('ws://img.example.com:8080');
  });
});
