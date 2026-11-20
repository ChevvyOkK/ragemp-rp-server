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

// The only way modules subscribe to client -> server events: every handler gets a rate limit and
// argument validation, so forgetting either is impossible.
export function onRemote<T extends unknown[]>(
  event: string,
  options: RemoteOptions<T>,
  handler: (player: PlayerMp, ...args: T) => Promise<void> | void,
): void {
  const limiter = new RateLimiter(options.rateLimit);
  limiters.push(limiter);

  mp.events.add(event, async (player: PlayerMp, ...args: unknown[]) => {
    if (!limiter.tryConsume(player.id)) {
      log.warn(`Rate limit hit: ${event} from ${describePlayer(player)}`);
      return;
    }
    if (!checkArgs(args, options.args)) {
      // Our own client never sends malformed arguments, so this is a modified client.
      // Only types are logged: the values may contain a password.
      log.warn(
        `Invalid arguments: ${event} from ${describePlayer(player)}`,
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
