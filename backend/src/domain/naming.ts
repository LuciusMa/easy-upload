import path from 'node:path';
import type {
  ConflictStrategy,
  NamingStrategy,
  VariantFormat,
  VariantRole,
} from './entities.js';

/**
 * 文件名清洗与远程 key 生成（纯函数，便于单测）。
 */

// eslint-disable-next-line no-control-regex
const ILLEGAL_CHARS = /[\\/:*?"<>|\x00-\x1f]/g;
const WHITESPACE = /\s+/g;

/** 清洗单个路径段：去非法字符、空格转连字符、去开头点、限长 */
export function sanitizeSegment(segment: string): string {
  let s = segment.replace(ILLEGAL_CHARS, '').replace(WHITESPACE, '-').trim();
  s = s.replace(/^\.+/, ''); // 去掉开头的点（防隐藏文件/路径穿越）
  if (s.length > 200) s = s.slice(0, 200);
  return s || 'unnamed';
}

/** 清洗完整相对路径（保留目录分隔） */
export function sanitizeRelativePath(relativePath: string): string {
  return relativePath
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map(sanitizeSegment)
    .join('/');
}

export interface RemoteKeyInput {
  /** 清洗后的相对路径（可能含子目录，如 blog/2024/pic.png） */
  relativePath: string;
  namingStrategy: NamingStrategy;
  /** 命名策略为 hash 时使用的内容哈希 */
  contentHash?: string;
  /** 图床配置的远程根目录（可选） */
  remoteDir?: string;
}

/** 拆分 key 为目录与文件名（目录不含尾部斜杠，根目录为空串） */
export function splitKey(key: string): { dir: string; name: string } {
  const idx = key.lastIndexOf('/');
  if (idx < 0) return { dir: '', name: key };
  return { dir: key.slice(0, idx), name: key.slice(idx + 1) };
}

/** 取 key 的小写扩展名（不含点）；无扩展名返回空串 */
export function extOf(key: string): string {
  const ext = path.extname(key);
  return ext.length > 0 ? ext.slice(1).toLowerCase() : '';
}

/** 去掉扩展名的文件名（保留其余点号） */
export function stemOf(key: string): string {
  const ext = extOf(key);
  return ext ? key.slice(0, key.length - ext.length - 1) : key;
}

/** 生成原图远程 key（不含冲突处理） */
export function buildRemoteKey(input: RemoteKeyInput): string {
  const { dir, name } = splitKey(input.relativePath);
  const ext = extOf(name);
  const suffix = ext ? `.${ext}` : '';
  const stem = ext ? name.slice(0, name.length - ext.length - 1) : name;

  let finalName: string;
  switch (input.namingStrategy) {
    case 'timestamp':
      finalName = `${Date.now()}-${stem}${suffix}`;
      break;
    case 'hash':
      finalName = `${input.contentHash ?? Date.now().toString(36)}${suffix}`;
      break;
    case 'keep':
    default:
      finalName = `${stem}${suffix}`;
      break;
  }

  const parts = [input.remoteDir, dir, finalName].filter((p) => p && p.length > 0);
  return parts.join('/');
}

/** 派生对象统一目录名。该目录下的对象永远不是资产。 */
export const DERIVED_DIR = '_derived';

/** 历史派生目录名（只读兼容，新写入不再使用） */
export const LEGACY_PREVIEW_DIR = '_previews';

/**
 * 由原图 key 派生变种 key：
 *   photos/cat.jpg → photos/_derived/cat.jpg.webp
 *   photos/cat.jpg → photos/_derived/cat.jpg.preview.webp
 *
 * 保留完整原文件名再追加标记，避免 `cat.jpg` 与 `cat.png` 派生出同一个 key。
 */
export function buildDerivedKey(
  originalKey: string,
  role: VariantRole,
  format: VariantFormat,
): string {
  const { dir, name } = splitKey(originalKey);
  const derivedDir = dir ? `${dir}/${DERIVED_DIR}` : DERIVED_DIR;
  const marker = role === 'preview' ? `preview.${format}` : format;
  return `${derivedDir}/${name}.${marker}`;
}

/**
 * 候选预览图 key（新目录优先，兼容历史目录），供同步匹配使用。
 * 与原图同目录，不跨目录查找。
 */
export function previewKeyCandidates(originalKey: string): string[] {
  const { dir, name } = splitKey(originalKey);
  const prefix = dir ? `${dir}/` : '';
  return [
    `${prefix}${DERIVED_DIR}/${name}.preview.webp`,
    `${prefix}${LEGACY_PREVIEW_DIR}/${stemOf(name)}.webp`,
  ];
}

/** 判断 key 是否位于派生目录（新 `_derived` 或历史 `_previews`） */
export function isDerivedKey(key: string): boolean {
  const segments = key.split('/');
  return segments.includes(DERIVED_DIR) || segments.includes(LEGACY_PREVIEW_DIR);
}

/** 是否图片扩展名（同步与对账共用，非图片对象不纳入图片管理范围） */
export function isImageKey(key: string): boolean {
  return /\.(jpe?g|png|webp|gif|avif|tiff?|svg)$/i.test(key);
}

/** 是否为原图格式（排除自动生成的 webp/avif 变体） */
export function isSourceImageKey(key: string): boolean {
  const ext = extOf(key);
  return isImageKey(key) && ext !== 'webp' && ext !== 'avif';
}

/**
 * 替换 remote key 的扩展名（保持目录结构，多小数点安全）。
 *   photos/cat.jpg          → photos/cat.webp
 *   blog/v2/cat.tar.gz      → blog/v2/cat.tar.webp   （只替换最后一个扩展名）
 *   _previews/cat.webp      → _previews/cat.avif
 */
export function replaceKeyExt(key: string, newExt: string): string {
  const idx = key.lastIndexOf('.');
  const slash = key.lastIndexOf('/');
  if (idx < 0 || idx < slash) return key;
  const ext = newExt.startsWith('.') ? newExt : `.${newExt}`;
  // slice(0, idx) 去掉原扩展名的点和后缀，再加新扩展名（新扩展名自带点）
  return key.slice(0, idx) + ext;
}

/** 判断 key 是否已被占用，允许同步或异步实现 */
export type KeyExists = (key: string) => boolean | Promise<boolean>;

/**
 * 冲突处理（上传落库前与重名探测共用）。
 * @returns 最终 key；skip 策略且冲突时返回 null
 */
export async function resolveConflict(
  key: string,
  exists: KeyExists,
  strategy: ConflictStrategy,
): Promise<string | null> {
  if (!(await exists(key))) return key;
  if (strategy === 'overwrite') return key;
  if (strategy === 'skip') return null;

  // rename: name.png → name-1.png, name-2.png ...
  const idx = key.lastIndexOf('/');
  const dir = idx < 0 ? '' : key.slice(0, idx + 1);
  const file = idx < 0 ? key : key.slice(idx + 1);
  const ext = path.extname(file);
  const stem = file.slice(0, file.length - ext.length);

  for (let i = 1; i < 1000; i++) {
    const candidate = `${dir}${stem}-${i}${ext}`;
    if (!(await exists(candidate))) return candidate;
  }
  // 极端情况兜底：加时间戳
  return `${dir}${stem}-${Date.now()}${ext}`;
}
