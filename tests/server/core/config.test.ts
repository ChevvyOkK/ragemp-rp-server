import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/server/core/config';

const validEnv = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_NAME: 'ragemp',
  DB_USER: 'ragemp',
  DB_PASSWORD: 'secret',
  REDIS_URL: 'redis://127.0.0.1:6379',
};

describe('loadConfig', () => {
  it('parses a complete env', () => {
    expect(loadConfig({ ...validEnv, LOG_LEVEL: 'debug' })).toEqual({
      db: { host: '127.0.0.1', port: 3306, database: 'ragemp', user: 'ragemp', password: 'secret' },
      redisUrl: 'redis://127.0.0.1:6379',
      logLevel: 'debug',
    });
  });

  it('defaults the log level to info', () => {
    expect(loadConfig(validEnv).logLevel).toBe('info');
  });

  it('names the missing variable', () => {
    expect(() => loadConfig({ ...validEnv, DB_PASSWORD: undefined })).toThrow('DB_PASSWORD');
  });

  it('treats a whitespace-only value as missing', () => {
    expect(() => loadConfig({ ...validEnv, DB_HOST: '   ' })).toThrow('DB_HOST');
  });

  it.each(['0', '65536', '3306.5', 'abc'])('rejects port "%s"', (value) => {
    expect(() => loadConfig({ ...validEnv, DB_PORT: value })).toThrow('DB_PORT');
  });

  it.each(['verbose', 'toString', '__proto__'])('rejects log level "%s"', (value) => {
    expect(() => loadConfig({ ...validEnv, LOG_LEVEL: value })).toThrow('LOG_LEVEL');
  });
});
