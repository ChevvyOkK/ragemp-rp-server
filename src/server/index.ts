import path from 'path';
import dotenv from 'dotenv';
import { sql } from 'kysely';
import { loadConfig } from './core/config';
import { createDb, type Db } from './core/db';
import { createLogger, setLogLevel } from './core/logger';
import { notify } from './core/notify';
import { createRedis } from './core/redis';
import type Redis from 'ioredis';

const log = createLogger('server');

// Keep players out until DB and Redis are connected and all handlers are registered.
mp.events.delayInitialization = true;

async function bootstrap(): Promise<void> {
  // The bundle runs from server-files/packages/core, the .env lives in the repo root.
  // dotenv never overrides real env variables, so production can skip the file entirely.
  dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
  const config = loadConfig(process.env);
  setLogLevel(config.logLevel);

  // Logged on purpose: the Node version embedded in RAGE MP is not documented.
  log.info(`Starting on Node ${process.version}`);

  const db = createDb(config.db);
  await sql`select 1`.execute(db);
  log.info('MariaDB connected');

  const redis = createRedis(config.redisUrl);
  await redis.connect();
  log.info('Redis connected');

  mp.events.add('playerReady', (player) => {
    notify(player, 'info', `Добро пожаловать, ${player.name}`);
  });

  registerShutdown(db, redis);
}

function registerShutdown(db: Db, redis: Redis): void {
  mp.events.add('serverShutdown', async () => {
    // Must be set synchronously, before the first await, or the process exits mid-cleanup.
    mp.events.delayTermination = true;
    try {
      await redis.quit();
      await db.destroy();
      log.info('Connections closed');
    } finally {
      mp.events.delayTermination = false;
    }
  });
}

process.on('unhandledRejection', (reason) => log.error('Unhandled rejection', reason));

bootstrap()
  .then(() => {
    mp.events.delayInitialization = false;
    log.info('Server ready');
  })
  .catch((err: unknown) => {
    log.error('Startup failed', err);
    process.exit(1);
  });
