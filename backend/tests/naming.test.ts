import { describe, it, expect } from 'vitest';
import {
  sanitizeSegment,
  sanitizeRelativePath,
  buildRemoteKey,
  buildDerivedKey,
  isDerivedKey,
  isImageKey,
  isSourceImageKey,
  previewKeyCandidates,
  replaceKeyExt,
  resolveConflict,
  splitKey,
  stemOf,
} from '../src/domain/naming.js';

describe('sanitizeSegment', () => {
  it('去除非法字符', () => {
    expect(sanitizeSegment('a/b:c*d?e"f<g>h|i')).toBe('abcdefghi');
  });

  it('连续空格只转换为一个连字符', () => {
    expect(sanitizeSegment('my photo 01')).toBe('my-photo-01');
    expect(sanitizeSegment('my   photo')).toBe('my-photo');
  });

  it('去掉开头的点', () => {
    expect(sanitizeSegment('.hidden')).toBe('hidden');
    expect(sanitizeSegment('..etc')).toBe('etc');
  });

  it('空结果兜底 unnamed', () => {
    expect(sanitizeSegment('...')).toBe('unnamed');
    expect(sanitizeSegment('')).toBe('unnamed');
  });

  it('超长截断', () => {
    expect(sanitizeSegment('x'.repeat(300))).toHaveLength(200);
  });
});

describe('sanitizeRelativePath', () => {
  it('保留目录结构并防路径穿越', () => {
    expect(sanitizeRelativePath('blog/2024/my pic.png')).toBe('blog/2024/my-pic.png');
    expect(sanitizeRelativePath('../../etc/passwd')).toBe('etc/passwd');
    expect(sanitizeRelativePath('./a/./b.png')).toBe('a/b.png');
    expect(sanitizeRelativePath('a//b.png')).toBe('a/b.png');
  });
});

describe('buildRemoteKey', () => {
  it('keep 策略保留原名', () => {
    expect(buildRemoteKey({ relativePath: 'a/b.png', namingStrategy: 'keep' })).toBe('a/b.png');
  });

  it('无扩展名时保留完整文件名', () => {
    expect(buildRemoteKey({ relativePath: 'a/cat', namingStrategy: 'keep' })).toBe('a/cat');
  });

  it('timestamp 策略加前缀', () => {
    const key = buildRemoteKey({ relativePath: 'b.png', namingStrategy: 'timestamp' });
    expect(key).toMatch(/^\d+-b\.png$/);
  });

  it('hash 策略用内容哈希命名', () => {
    const key = buildRemoteKey({ relativePath: 'dir/b.png', namingStrategy: 'hash', contentHash: 'abc123' });
    expect(key).toBe('dir/abc123.png');
  });

  it('拼接 remoteDir', () => {
    expect(
      buildRemoteKey({ relativePath: 'a/b.png', namingStrategy: 'keep', remoteDir: 'img/blog' }),
    ).toBe('img/blog/a/b.png');
  });

  it('扩展名转小写', () => {
    expect(buildRemoteKey({ relativePath: 'A/B.PNG', namingStrategy: 'keep' })).toBe('A/B.png');
  });
});

describe('buildDerivedKey', () => {
  it('根目录文件生成 _derived 下的 key', () => {
    expect(buildDerivedKey('a.jpg', 'original', 'webp')).toBe('_derived/a.jpg.webp');
    expect(buildDerivedKey('a.jpg', 'original', 'avif')).toBe('_derived/a.jpg.avif');
  });

  it('子目录文件保留目录层级', () => {
    expect(buildDerivedKey('test2/a.png', 'original', 'webp')).toBe(
      'test2/_derived/a.png.webp',
    );
  });

  it('预览变体带 preview 标记', () => {
    expect(buildDerivedKey('test2/a.png', 'preview', 'webp')).toBe(
      'test2/_derived/a.png.preview.webp',
    );
    expect(buildDerivedKey('test2/a.png', 'preview', 'avif')).toBe(
      'test2/_derived/a.png.preview.avif',
    );
  });

  it('同目录同名不同扩展名不再互相覆盖', () => {
    expect(buildDerivedKey('dir/logo.jpg', 'original', 'webp')).not.toBe(
      buildDerivedKey('dir/logo.png', 'original', 'webp'),
    );
  });
});

describe('isDerivedKey', () => {
  it('识别新的 _derived 目录', () => {
    expect(isDerivedKey('test2/_derived/a.png.webp')).toBe(true);
  });

  it('识别历史的 _previews 目录', () => {
    expect(isDerivedKey('test2/_previews/a.webp')).toBe(true);
  });

  it('普通资产不算派生对象', () => {
    expect(isDerivedKey('test2/_derived.png')).toBe(false);
    expect(isDerivedKey('test2/a.png')).toBe(false);
  });
});

describe('key 拆分与原图格式判断', () => {
  it('splitKey 拆分目录与文件名', () => {
    expect(splitKey('a/b/c.png')).toEqual({ dir: 'a/b', name: 'c.png' });
    expect(splitKey('c.png')).toEqual({ dir: '', name: 'c.png' });
    expect(splitKey('/c.png')).toEqual({ dir: '', name: 'c.png' });
  });

  it('stemOf 去掉最后一个扩展名', () => {
    expect(stemOf('cat.tar.gz')).toBe('cat.tar');
    expect(stemOf('noext')).toBe('noext');
  });

  it('isImageKey 只接受完整图片扩展名', () => {
    for (const key of ['a.jpg', 'a.jpeg', 'a.png', 'a.webp', 'a.gif', 'a.avif', 'a.tif', 'a.tiff', 'a.SVG']) {
      expect(isImageKey(key)).toBe(true);
    }
    for (const key of ['a.jpg.exe', 'a.tif.txt', 'a.svgz', 'a.txt']) {
      expect(isImageKey(key)).toBe(false);
    }
  });

  it('isSourceImageKey 排除 webp/avif 变体', () => {
    expect(isSourceImageKey('a/b.PNG')).toBe(true);
    expect(isSourceImageKey('a/b.gif')).toBe(true);
    expect(isSourceImageKey('a/b.webp')).toBe(false);
    expect(isSourceImageKey('a/b.avif')).toBe(false);
    expect(isSourceImageKey('a/b.txt')).toBe(false);
  });

  it('previewKeyCandidates 优先新目录并兼容历史目录', () => {
    expect(previewKeyCandidates('photos/cat.jpg')).toEqual([
      'photos/_derived/cat.jpg.preview.webp',
      'photos/_previews/cat.webp',
    ]);
  });
});

describe('replaceKeyExt', () => {
  it('无扩展名或点仅位于目录名时原样返回', () => {
    expect(replaceKeyExt('cat', 'webp')).toBe('cat');
    expect(replaceKeyExt('folder.name/cat', 'webp')).toBe('folder.name/cat');
  });

  it('点开头文件与自带点的新扩展名不会破坏路径', () => {
    expect(replaceKeyExt('.avif', 'webp')).toBe('.webp');
    expect(replaceKeyExt('dir/.avif', '.webp')).toBe('dir/.webp');
    expect(replaceKeyExt('dir/cat.tar.gz', '.avif')).toBe('dir/cat.tar.avif');
  });
});

describe('resolveConflict', () => {
  it('无冲突直接返回', async () => {
    expect(await resolveConflict('a.png', () => false, 'rename')).toBe('a.png');
  });

  it('skip 冲突返回 null', async () => {
    expect(await resolveConflict('a.png', () => true, 'skip')).toBeNull();
  });

  it('rename 连续 1000 个冲突后使用时间戳兜底', async () => {
    expect(await resolveConflict('a.png', () => true, 'rename')).toMatch(/^a-\d+\.png$/);
  });

  it('overwrite 冲突保持原 key', async () => {
    expect(await resolveConflict('a.png', () => true, 'overwrite')).toBe('a.png');
  });

  it('rename 递增探测', async () => {
    const taken = new Set(['a.png', 'a-1.png']);
    expect(await resolveConflict('a.png', (k) => taken.has(k), 'rename')).toBe('a-2.png');
  });

  it('rename 保留目录', async () => {
    const taken = new Set(['dir/a.png']);
    expect(await resolveConflict('dir/a.png', (k) => taken.has(k), 'rename')).toBe('dir/a-1.png');
  });

  it('支持异步存在性判断', async () => {
    const taken = new Set(['a.png']);
    expect(
      await resolveConflict('a.png', async (k) => taken.has(k), 'rename'),
    ).toBe('a-1.png');
  });
});
