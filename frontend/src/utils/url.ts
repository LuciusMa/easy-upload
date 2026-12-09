/**
 * URL 工具函数。
 */

/**
 * 替换 URL 的文件扩展名（保持 query/hash 不变，多小数点安全）。
 *   https://img.xx/photos/cat.jpg          → https://img.xx/photos/cat.webp
 *   https://img.xx/photos/cat.tar.gz?w=200  → https://img.xx/photos/cat.tar.webp?w=200
 *   https://img.xx/photos/cat#foo          → https://img.xx/photos/cat.webp#foo
 * 无扩展名或目录 URL 原样返回。
 */
export function replaceUrlExt(url: string, newExt: string): string {
  // 拆 query / hash
  let path = url;
  let query = '';
  let hash = '';
  const hashIdx = path.indexOf('#');
  if (hashIdx >= 0) {
    hash = path.slice(hashIdx);
    path = path.slice(0, hashIdx);
  }
  const qIdx = path.indexOf('?');
  if (qIdx >= 0) {
    query = path.slice(qIdx);
    path = path.slice(0, qIdx);
  }

  // 找最后一个 "."（必须在最后一个 "/" 之后才算扩展名）
  const dotIdx = path.lastIndexOf('.');
  const slashIdx = path.lastIndexOf('/');
  if (dotIdx < 0 || dotIdx < slashIdx) {
    return url; // 无扩展名
  }

  const ext = newExt.startsWith('.') ? newExt : `.${newExt}`;
  // slice(0, dotIdx) 去掉原扩展名的点，再加带点的新扩展名
  return path.slice(0, dotIdx) + ext + query + hash;
}
