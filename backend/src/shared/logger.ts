import winston from 'winston';
import path from 'node:path';
import fs from 'node:fs';

/** 日志中需脱敏的字段名（不区分大小写匹配） */
const SENSITIVE_KEYS = [
  'token',
  'password',
  'secret',
  'accesskeyid',
  'secretaccesskey',
  'authorization',
  'cookie',
  'jwt',
];

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (SENSITIVE_KEYS.some((s) => lower.includes(s))) {
        out[k] = '***REDACTED***';
      } else {
        out[k] = redact(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const redactFormat = winston.format((info) => {
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(info)) {
    if (k === 'level' || k === 'message' || k === 'timestamp') continue;
    rest[k] = redact(v);
  }
  return { level: info.level, message: info.message, timestamp: info.timestamp, ...rest };
});

export interface LoggerOptions {
  level: string;
  logDir?: string;
  nodeEnv: string;
}

export function createLogger(opts: LoggerOptions): winston.Logger {
  const transports: winston.transport[] = [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        redactFormat(),
        winston.format.printf(({ timestamp, level, message, ...rest }) => {
          const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
          return `${timestamp} ${level} ${message}${extra}`;
        }),
      ),
    }),
  ];

  if (opts.logDir && opts.nodeEnv === 'production') {
    fs.mkdirSync(path.resolve(opts.logDir), { recursive: true });
    transports.push(
      new winston.transports.File({
        filename: path.join(path.resolve(opts.logDir), 'app.log'),
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
        format: winston.format.combine(
          winston.format.timestamp(),
          redactFormat(),
          winston.format.json(),
        ),
      }),
    );
  }

  return winston.createLogger({
    level: opts.level,
    transports,
  });
}

export type Logger = winston.Logger;
