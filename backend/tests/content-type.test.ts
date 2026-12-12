import { describe, expect, it } from 'vitest';
import { guessContentType } from '../src/domain/contentType.js';

describe('guessContentType', () => {
  it('常见图片扩展名映射到 MIME', () => {
    expect(guessContentType('a.jpg')).toBe('image/jpeg');
    expect(guessContentType('dir/b.JPEG')).toBe('image/jpeg');
    expect(guessContentType('c.png')).toBe('image/png');
    expect(guessContentType('d.webp')).toBe('image/webp');
    expect(guessContentType('e.gif')).toBe('image/gif');
    expect(guessContentType('f.avif')).toBe('image/avif');
    expect(guessContentType('g.svg')).toBe('image/svg+xml');
    expect(guessContentType('h.tif')).toBe('image/tiff');
    expect(guessContentType('i.TIFF')).toBe('image/tiff');
  });

  it('未知扩展名回退到 octet-stream', () => {
    expect(guessContentType('a.bin')).toBe('application/octet-stream');
    expect(guessContentType('noext')).toBe('application/octet-stream');
  });
});
