import { extOf } from './naming.js';

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
};

/** 按文件扩展名推断 MIME 类型（同步与对账共用） */
export function guessContentType(name: string): string {
  return CONTENT_TYPE_BY_EXT[extOf(name)] ?? 'application/octet-stream';
}
