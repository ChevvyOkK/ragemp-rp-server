import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisLoginAttempts } from '../../src/server/modules/auth/auth.attempts';
import { createTestRedis } from './helpers';

const redis = createTestRedis();
const attempts = new RedisLoginAttempts(redis);
const IP = '10.0.0.1';

afterAll(() => redis.quit());

beforeEach(async () => {
  const keys = await redis.keys('auth:fail:*');
  if (keys.length > 0) await redis.del(...keys);
});

async function failTimes(count: number, login: (i: number) => string, ip = IP): Promise<void> {
  for (let i = 0; i < count; i++) await attempts.registerFailure(login(i), ip);
}

describe('RedisLoginAttempts', () => {
  it('allows logins below the limit', async () => {
    await failTimes(4, () => 'victim');
    expect(await attempts.retryAfter('victim', IP)).toBe(0);
  });

  it('locks a login after 5 failures for the rest of the 15 minute window', async () => {
    await failTimes(5, () => 'victim');

    const retryAfter = await attempts.retryAfter('victim', IP);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it('counts logins case-insensitively, like the database does', async () => {
    await failTimes(5, (i) => (i % 2 ? 'VICTIM' : 'victim'));
    expect(await attempts.retryAfter('Victim', '10.0.0.2')).toBeGreaterThan(0);
  });

  it('locks an IP that tries many different logins', async () => {
    await failTimes(30, (i) => `login_${i}`);
    expect(await attempts.retryAfter('fresh_login', IP)).toBeGreaterThan(0);
    expect(await attempts.retryAfter('fresh_login', '10.0.0.2')).toBe(0);
  });

  it('does not extend the window with every new failure (EXPIRE NX)', async () => {
    await attempts.registerFailure('victim', IP);
    await redis.expire('auth:fail:login:victim', 100);

    await attempts.registerFailure('victim', IP);
    expect(await redis.ttl('auth:fail:login:victim')).toBeLessThanOrEqual(100);
  });

  it('clears the login counter after a successful login', async () => {
    await failTimes(5, () => 'victim');
    await attempts.reset('victim');
    expect(await attempts.retryAfter('victim', '10.0.0.2')).toBe(0);
  });
});
