/** 统一的时间格式：ISO 字符串（UTC），与数据库 datetime('now') 对齐 */
export function sqliteNow(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}
