import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { SharpProcessor } from '../src/infrastructure/processor/SharpProcessor.js';

async function makeTestImage(width: number, height: number, format: 'png' | 'jpeg' = 'png'): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 120, g: 80, b: 200 },
    },
  })
    .toFormat(format)
    .toBuffer();
}

const processor = new SharpProcessor();
const opts = { maxEdge: 1280, quality: 80, skipBelowKB: 300 };

describe('SharpProcessor', () => {
  it('读取元数据', async () => {
    const buf = await makeTestImage(800, 600);
    const meta = await processor.getMetadata(buf);
    expect(meta.width).toBe(800);
    expect(meta.height).toBe(600);
    expect(meta.format).toBe('png');
  });

  it('非图片抛错', async () => {
    await expect(processor.getMetadata(Buffer.from('not an image'))).rejects.toThrow();
  });

  it('大图缩放并输出 WebP', async () => {
    // 噪声图：确保超过 skipBelowKB，不会触发早停
    const buf = await sharp({
      create: {
        width: 3000,
        height: 2000,
        channels: 3,
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .jpeg({ quality: 95 })
      .toBuffer();
    expect(buf.byteLength).toBeGreaterThan(300 * 1024);
    const result = await processor.generatePreview(buf, opts);
    expect(result.skipped).toBe(false);
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(1280);
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe('webp');
  });

  it('小图早停直接用原图', async () => {
    // 100x80 纯色 png 远小于 300KB
    const buf = await makeTestImage(100, 80);
    expect(buf.byteLength).toBeLessThan(300 * 1024);
    const result = await processor.generatePreview(buf, opts);
    expect(result.skipped).toBe(true);
    expect(result.buffer).toBe(buf);
  });

  it('不放大图片', async () => {
    // 强制不走早停（skipBelowKB=0），尺寸小于 maxEdge 不应放大
    const buf = await makeTestImage(400, 300, 'jpeg');
    const result = await processor.generatePreview(buf, { ...opts, skipBelowKB: 0 });
    expect(result.width).toBeLessThanOrEqual(400);
    expect(result.height).toBeLessThanOrEqual(300);
  });
});

describe('SharpProcessor 原图格式变体', () => {
  const pngMime = 'image/png';

  it('PNG 生成 WebP + AVIF，保持原分辨率', async () => {
    const buf = await makeTestImage(320, 240, 'png');
    const result = await processor.generateOriginalVariants(buf, pngMime, 80);

    expect(result.webp).toBeDefined();
    expect(result.avif).toBeDefined();

    const webpMeta = await sharp(result.webp!).metadata();
    expect(webpMeta.format).toBe('webp');
    expect(webpMeta.width).toBe(320);
    expect(webpMeta.height).toBe(240);

    const avifMeta = await sharp(result.avif!).metadata();
    expect(avifMeta.compression).toBe('av1');
    expect(avifMeta.width).toBe(320);
    expect(avifMeta.height).toBe(240);
  });

  it('原图已是 WebP 时跳过 WebP 变体，仍生成 AVIF', async () => {
    const buf = await sharp(await makeTestImage(64, 48)).webp().toBuffer();
    const result = await processor.generateOriginalVariants(buf, 'image/webp', 80);

    expect(result.webp).toBeUndefined();
    expect(result.avif).toBeDefined();
  });

  it('原图已是 AVIF 时两种变体都跳过', async () => {
    const buf = await sharp(await makeTestImage(64, 48)).avif({ quality: 55 }).toBuffer();
    const result = await processor.generateOriginalVariants(buf, 'image/avif', 80);

    expect(result.webp).toBeUndefined();
    expect(result.avif).toBeUndefined();
  });

  it('GIF 生成 WebP，但跳过 AVIF', async () => {
    // 1x1 静态 GIF，避免依赖 libvips 的 GIF 编码能力
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    const result = await processor.generateOriginalVariants(gif, 'image/gif', 80);

    expect(result.webp).toBeDefined();
    expect(result.avif).toBeUndefined();
  });

  it('单个格式生成失败时返回空结果而不抛错', async () => {
    const result = await processor.generateOriginalVariants(Buffer.from('not an image'), 'image/png', 80);
    expect(result.webp).toBeUndefined();
    expect(result.avif).toBeUndefined();
    // 失败与跳过必须可区分
    expect(result.errors?.webp).toBeTruthy();
    expect(result.errors?.avif).toBeTruthy();
    expect(result.skipped).toBeUndefined();
  });
});

describe('SharpProcessor 预览 AVIF 变体', () => {
  it('从 WebP 预览生成 AVIF', async () => {
    const webp = await sharp(await makeTestImage(200, 150)).webp({ quality: 80 }).toBuffer();
    const avif = await processor.generatePreviewAvif(webp, 55);

    expect(avif).toBeDefined();
    const meta = await sharp(avif!).metadata();
    expect(meta.compression).toBe('av1');
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(150);
  });

  it('非法输入返回 undefined', async () => {
    const avif = await processor.generatePreviewAvif(Buffer.from('not an image'), 55);
    expect(avif).toBeUndefined();
  });
});
