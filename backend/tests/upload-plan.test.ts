import { describe, expect, it } from 'vitest';
import { buildUploadPlan } from '../src/domain/uploadPlan.js';

const provider = {
  getOriginalURL: (key: string) => `https://origin.example.com/${key}`,
  getPreviewURL: (key: string) => `https://preview.example.com/${key}`,
};

function baseInput() {
  return {
    provider,
    finalKey: 'dir/a.jpg',
    buffer: Buffer.from('original'),
    contentType: 'image/jpeg',
    preview: {
      buffer: Buffer.from('preview-webp'),
      width: 640,
      height: 480,
      skipped: false,
    },
    previewAvif: Buffer.from('preview-avif'),
    originalVariants: {
      webp: Buffer.from('original-webp'),
      avif: Buffer.from('original-avif'),
    },
  };
}

describe('buildUploadPlan', () => {
  it('正常生成原图变体与独立预览', () => {
    const plan = buildUploadPlan(baseInput());

    expect(plan.pending.map((p) => p.params.remoteKey)).toEqual([
      'dir/a.jpg',
      'dir/_derived/a.jpg.webp',
      'dir/_derived/a.jpg.avif',
      'dir/_derived/a.jpg.preview.webp',
      'dir/_derived/a.jpg.preview.avif',
    ]);
    expect(plan.details).toHaveLength(4);
    expect(plan.details.every((d) => d.status === 'done')).toBe(true);
    expect(plan.previewRemoteKey).toBe('dir/_derived/a.jpg.preview.webp');
    expect(plan.previewUrl).toBe('https://preview.example.com/dir/_derived/a.jpg.preview.webp');
    expect(plan.previewSize).toBe(Buffer.from('preview-webp').byteLength);
  });

  it('变体规则性跳过或生成失败时只记录明细，不加入上传队列', () => {
    const plan = buildUploadPlan({
      ...baseInput(),
      preview: { ...baseInput().preview, skipped: true },
      previewAvif: undefined,
      originalVariants: {
        skipped: { webp: '原图已是 WebP' },
        errors: { avif: '编码失败' },
      },
    });

    expect(plan.pending).toHaveLength(1);
    expect(plan.details.map((d) => `${d.role}:${d.format}:${d.status}`)).toEqual([
      'original:webp:skipped',
      'original:avif:failed',
      'preview:webp:skipped',
      'preview:avif:skipped',
    ]);
    expect(plan.details[0]!.reason).toBe('原图已是 WebP');
    expect(plan.details[1]!.reason).toBe('编码失败');
  });

  it('原图足够小时复用原图作为预览', () => {
    const input = baseInput();
    const plan = buildUploadPlan({
      ...input,
      preview: { ...input.preview, skipped: true },
      previewAvif: undefined,
    });

    expect(plan.previewRemoteKey).toBe('dir/a.jpg');
    expect(plan.previewUrl).toBe('https://origin.example.com/dir/a.jpg');
    expect(plan.previewSize).toBe(input.buffer.byteLength);
    expect(plan.pending.map((p) => p.params.remoteKey)).toEqual([
      'dir/a.jpg',
      'dir/_derived/a.jpg.webp',
      'dir/_derived/a.jpg.avif',
    ]);
  });

  it('关闭派生文件时只上传原图，并写入 4 条 skipped 明细', () => {
    // derivatives 字段待实现：先用交叉类型固定测试契约
    const input = {
      ...baseInput(),
      derivatives: false,
    } as Parameters<typeof buildUploadPlan>[0] & { derivatives: boolean };

    const plan = buildUploadPlan(input);

    expect(plan.pending.map((p) => p.params.remoteKey)).toEqual(['dir/a.jpg']);
    expect(plan.previewRemoteKey).toBe('dir/a.jpg');
    expect(plan.previewUrl).toBe('https://origin.example.com/dir/a.jpg');
    expect(plan.previewSize).toBe(0);
    expect(plan.details.map((d) => `${d.role}:${d.format}:${d.status}`)).toEqual([
      'original:webp:skipped',
      'original:avif:skipped',
      'preview:webp:skipped',
      'preview:avif:skipped',
    ]);
    expect(plan.details.map((d) => d.key)).toEqual([
      'dir/_derived/a.jpg.webp',
      'dir/_derived/a.jpg.avif',
      'dir/_derived/a.jpg.preview.webp',
      'dir/_derived/a.jpg.preview.avif',
    ]);
    expect(plan.details.every((d) => d.reason === '该图床已关闭派生文件')).toBe(true);
  });
});
