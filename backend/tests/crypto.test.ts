import { describe, it, expect } from 'vitest';
import { encrypt, decrypt, encryptJson, decryptJson, contentHash } from '../src/infrastructure/crypto/encryption.js';
import crypto from 'node:crypto';

const key = crypto.randomBytes(32);

describe('encryption', () => {
  it('加密后可解密还原', () => {
    const plain = 'my-secret-token-ghp_xxxx';
    const cipher = encrypt(plain, key);
    expect(cipher).toMatch(/^[0-9a-f]{32}:[0-9a-f]+$/);
    expect(decrypt(cipher, key)).toBe(plain);
  });

  it('每次加密产生不同 iv', () => {
    const plain = 'same-input';
    expect(encrypt(plain, key)).not.toBe(encrypt(plain, key));
  });

  it('错误密钥解密失败', () => {
    const cipher = encrypt('secret', key);
    expect(() => decrypt(cipher, crypto.randomBytes(32))).toThrow();
  });

  it('JSON 往返', () => {
    const obj = { token: 'abc', nested: { a: 1 } };
    expect(decryptJson(encryptJson(obj, key), key)).toEqual(obj);
  });

  it('非 32 字节密钥抛错', () => {
    expect(() => encrypt('x', Buffer.alloc(16))).toThrow('32 字节');
  });
});

describe('contentHash', () => {
  it('返回 16 位 hex 且稳定', () => {
    const buf = Buffer.from('hello');
    const h = contentHash(buf);
    expect(h).toHaveLength(16);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(contentHash(buf)).toBe(h);
  });

  it('不同内容哈希不同', () => {
    expect(contentHash(Buffer.from('a'))).not.toBe(contentHash(Buffer.from('b')));
  });
});
