import crypto from 'node:crypto';

/**
 * AES-256-CBC 凭证加密。
 * 存储格式：`iv(hex):ciphertext(hex)`
 */

export function encrypt(plainText: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error('加密密钥必须为 32 字节');
  }
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decrypt(payload: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error('加密密钥必须为 32 字节');
  }
  const sep = payload.indexOf(':');
  if (sep <= 0) {
    throw new Error('密文格式非法，缺少 iv 分隔符');
  }
  const iv = Buffer.from(payload.slice(0, sep), 'hex');
  const ciphertext = Buffer.from(payload.slice(sep + 1), 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** 加密 JSON 对象 */
export function encryptJson<T>(value: T, key: Buffer): string {
  return encrypt(JSON.stringify(value), key);
}

/** 解密为 JSON 对象 */
export function decryptJson<T>(payload: string, key: Buffer): T {
  return JSON.parse(decrypt(payload, key)) as T;
}

/** 计算 Buffer 的 SHA-256，取前 16 位 hex 作为内容哈希（用于去重） */
export function contentHash(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

export function randomUuid(): string {
  return crypto.randomUUID();
}
