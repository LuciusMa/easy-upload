import { describe, it, expect } from 'vitest';
import { replaceUrlExt } from './url';

describe('replaceUrlExt', () => {
  it('替换普通图片扩展名', () => {
    expect(replaceUrlExt('https://img.xx/photos/cat.jpg', 'webp')).toBe(
      'https://img.xx/photos/cat.webp',
    );
  });

  it('多小数点只替换最后一段扩展名', () => {
    expect(replaceUrlExt('https://img.xx/photos/cat.tar.gz?w=200', 'webp')).toBe(
      'https://img.xx/photos/cat.tar.webp?w=200',
    );
  });

  it('保留 query 与 hash', () => {
    expect(replaceUrlExt('https://img.xx/photos/cat.jpg?w=200#preview', 'avif')).toBe(
      'https://img.xx/photos/cat.avif?w=200#preview',
    );
  });

  it('newExt 带点时不产生双点', () => {
    expect(replaceUrlExt('https://img.xx/cat.jpg', '.avif')).toBe(
      'https://img.xx/cat.avif',
    );
  });

  it('无扩展名或目录 URL 原样返回', () => {
    expect(replaceUrlExt('https://img.xx/photos/cat', 'webp')).toBe(
      'https://img.xx/photos/cat',
    );
    expect(replaceUrlExt('https://img.xx/photos/', 'webp')).toBe(
      'https://img.xx/photos/',
    );
  });

  it('query 中的点不会误判为文件扩展名', () => {
    expect(replaceUrlExt('https://img.xx/photos/cat.jpg?file=a.png', 'webp')).toBe(
      'https://img.xx/photos/cat.webp?file=a.png',
    );
  });
});
