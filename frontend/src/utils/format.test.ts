import { describe, it, expect } from 'vitest';
import { formatLocalTime, formatSize } from './format';

describe('formatSize', () => {
  it('字节、KB、MB 分档格式化', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.00 MB');
  });

  it('非法输入兜底为 0 B', () => {
    expect(formatSize(-1)).toBe('0 B');
    expect(formatSize(Number.NaN)).toBe('0 B');
  });
});

describe('formatLocalTime', () => {
  it('无时区的数据库时间按 UTC 解析，并转成本机时区展示', () => {
    expect(formatLocalTime('2026-12-10 03:56:55')).toBe(
      new Date('2026-12-10T03:56:55Z').toLocaleString('zh-CN', { hour12: false }),
    );
  });

  it('已带时区的时间原样按浏览器规则格式化', () => {
    expect(formatLocalTime('2026-12-10T03:56:55Z')).toBe(
      new Date('2026-12-10T03:56:55Z').toLocaleString('zh-CN', { hour12: false }),
    );
  });

  it('无法解析时返回原值', () => {
    expect(formatLocalTime('not-a-time')).toBe('not-a-time');
  });
});
