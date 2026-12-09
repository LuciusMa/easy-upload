import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { _resetConfigForTest, loadConfig } from '../src/config/index.js';

const KEYS = ['NODE_ENV', 'JWT_SECRET', 'APP_ENCRYPTION_KEY'] as const;
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  _resetConfigForTest();
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  _resetConfigForTest();
});

describe('生产环境 JWT_SECRET 校验', () => {
  it('使用默认占位值拒绝启动', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'please-change-me-to-a-long-random-string';
    process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);

    expect(() => loadConfig()).toThrow(/JWT_SECRET/);
  });

  it('生产环境密钥长度不足 32 位拒绝启动', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = '12345678';
    process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);

    expect(() => loadConfig()).toThrow(/至少 32 位/);
  });

  it('使用随机密钥可正常加载', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'b'.repeat(64);
    process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);

    const config = loadConfig();
    expect(config.jwtSecret).toBe('b'.repeat(64));
    expect(config.rateLimit.max).toBe(300);
    expect(config.preview.avifQuality).toBe(55);
  });
});
