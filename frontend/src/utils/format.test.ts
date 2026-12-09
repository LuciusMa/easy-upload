import { describe, it, expect } from 'vitest';
import { formatSize } from './format';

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
