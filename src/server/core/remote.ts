import { createLogger } from './logger';
import { RateLimiter, type RateLimit } from './rate-limit';
import { checkArgs, type Checks } from './validation';

const log = createLogger('remote');
const limiters: RateLimiter[] = [];

interface RemoteOptions<T extends unknown[]> {
  args: Checks<T>;
  rateLimit: RateLimit;
}

export function describePlayer(player: PlayerMp): string {
  return `${player.name}#${player.id} (${player.ip})`;
}

// Our own client never produces these requests, so whoever did is running a modified client.
// Never pass raw argument values here: they may contain a password.
export function reportSuspicious(player: PlayerMp, event: string, reason: string, details?: unknown): void {
  log.warn(`Suspicious ${event} from ${describePlayer(player)}: ${reason}`, details);
}

// Per-player limiter whose counters are dropped when the player leaves (see playerQuit below).
export function createPlayerLimiter(rule: RateLimit): RateLimiter {
  const limiter = new RateLimiter(rule);
  limiters.push(limiter);
  return limiter;
}

// The only way modules subscribe to client -> server events: every handler gets a rate limit and
// argument validation, so forgetting either is impossible.
export function onRemote<T extends unknown[]>(
  event: string,
  options: RemoteOptions<T>,
  handler: (player: PlayerMp, ...args: T) => Promise<void> | void,
): void {
  const limiter = createPlayerLimiter(options.rateLimit);

  mp.events.add(event, async (player: PlayerMp, ...args: unknown[]) => {
    if (!limiter.tryConsume(player.id)) {
      log.warn(`Rate limit hit: ${event} from ${describePlayer(player)}`);
      return;
    }
    if (!checkArgs(args, options.args)) {
      reportSuspicious(
        player,
        event,
        'invalid arguments',
        args.map((arg) => typeof arg),
      );
      return;
    }
    try {
      await handler(player, ...args);
    } catch (err) {
      log.error(`Handler failed: ${event} from ${describePlayer(player)}`, err);
    }
  });
}

mp.events.add('playerQuit', (player: PlayerMp) => {
  for (const limiter of limiters) limiter.forget(player.id);
});
