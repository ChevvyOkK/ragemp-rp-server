interface Window {
  count: number;
  resetAt: number;
}

export interface RateLimit {
  limit: number;
  windowMs: number;
}

// Fixed window counter per key (player id). Kept in memory, not Redis: a player is connected to exactly
// one server process, it runs on every remote event (a network round trip would cost more than the
// handler itself), and losing the counters on restart is harmless.
export class RateLimiter {
  private readonly windows = new Map<number, Window>();

  constructor(
    private readonly rule: RateLimit,
    private readonly now: () => number = Date.now,
  ) {}

  tryConsume(key: number): boolean {
    const now = this.now();
    const window = this.windows.get(key);

    if (!window || now >= window.resetAt) {
      this.windows.set(key, { count: 1, resetAt: now + this.rule.windowMs });
      return true;
    }
    if (window.count >= this.rule.limit) return false;

    window.count++;
    return true;
  }

  forget(key: number): void {
    this.windows.delete(key);
  }
}
