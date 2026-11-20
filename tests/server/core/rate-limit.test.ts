import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../../src/server/core/rate-limit';

function createLimiter() {
  let now = 0;
  const limiter = new RateLimiter({ limit: 3, windowMs: 1000 }, () => now);
  return { limiter, advance: (ms: number) => (now += ms) };
}

describe('RateLimiter', () => {
  it('allows up to the limit within a window, then rejects', () => {
    const { limiter } = createLimiter();
    expect([1, 2, 3, 4].map(() => limiter.tryConsume(1))).toEqual([true, true, true, false]);
  });

  it('starts a fresh window once the old one is over', () => {
    const { limiter, advance } = createLimiter();
    for (let i = 0; i < 3; i++) limiter.tryConsume(1);

    advance(999);
    expect(limiter.tryConsume(1)).toBe(false);
    advance(1);
    expect(limiter.tryConsume(1)).toBe(true);
  });

  it('counts each player separately', () => {
    const { limiter } = createLimiter();
    for (let i = 0; i < 3; i++) limiter.tryConsume(1);

    expect(limiter.tryConsume(1)).toBe(false);
    expect(limiter.tryConsume(2)).toBe(true);
  });

  it('forgets a player, so a reused player id starts clean', () => {
    const { limiter } = createLimiter();
    for (let i = 0; i < 3; i++) limiter.tryConsume(1);

    limiter.forget(1);
    expect(limiter.tryConsume(1)).toBe(true);
  });
});
