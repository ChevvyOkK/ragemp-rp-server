import path from 'path';
import dotenv from 'dotenv';
import type Redis from 'ioredis';
import { sql } from 'kysely';
import { loadConfig } from './core/config';
import { createDb, type Db } from './core/db';
import { createLogger, setLogLevel } from './core/logger';
import { createRedis } from './core/redis';
import { registerAdminEvents } from './modules/admin/admin.events';
import { AdminRepository } from './modules/admin/admin.repository';
import { AdminService } from './modules/admin/admin.service';
import { registerAnticheatEvents } from './modules/anticheat/anticheat.events';
import { AnticheatRepository } from './modules/anticheat/anticheat.repository';
import { AnticheatService } from './modules/anticheat/anticheat.service';
import { RedisLoginAttempts } from './modules/auth/auth.attempts';
import { registerBankEvents } from './modules/bank/bank.events';
import { BankRepository } from './modules/bank/bank.repository';
import { BankService } from './modules/bank/bank.service';
import { registerAuthEvents } from './modules/auth/auth.events';
import { createBcryptHasher } from './modules/auth/auth.password';
import { AccountRepository } from './modules/auth/auth.repository';
import { AuthService } from './modules/auth/auth.service';
import { registerCharacterEvents } from './modules/character/character.events';
import { CharacterRepository } from './modules/character/character.repository';
import { CharacterService } from './modules/character/character.service';
import { registerInventoryEvents } from './modules/inventory/inventory.events';
import { InventoryRepository } from './modules/inventory/inventory.repository';
import { InventoryService } from './modules/inventory/inventory.service';
import { registerJailEvents } from './modules/jail/jail.events';
import { JailRepository } from './modules/jail/jail.repository';
import { JailService } from './modules/jail/jail.service';
import { registerJobEvents } from './modules/jobs/jobs.events';
import { CourierService } from './modules/jobs/jobs.service';

const log = createLogger('server');

// ~100 ms per hash in pure JS: slow enough for offline brute force, fast enough for a login screen.
const BCRYPT_ROUNDS = 10;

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

  // Composition root: every dependency is created here and passed in explicitly.
  const auth = new AuthService(
    new AccountRepository(db),
    new RedisLoginAttempts(redis),
    createBcryptHasher(BCRYPT_ROUNDS),
  );
  const characters = new CharacterService(new CharacterRepository(db));
  const inventory = new InventoryService(new InventoryRepository(db));
  const anticheat = new AnticheatService(new AnticheatRepository(db));
  const jailEvents = registerJailEvents(new JailService(new JailRepository(db)), anticheat);
  const characterEvents = registerCharacterEvents(characters, auth, inventory, jailEvents.onSpawned);
  registerInventoryEvents(inventory, characters);
  registerJobEvents(new CourierService(characters), characters);
  registerBankEvents(new BankService(new BankRepository(db), characters), characters);
  registerAnticheatEvents(anticheat, auth, characters);
  registerAdminEvents(
    new AdminService(new AdminRepository(db), characters),
    auth,
    characters,
    anticheat,
    jailEvents,
  );
  registerAuthEvents(auth, characterEvents.onAuthenticated);

  registerShutdown(db, redis, [characterEvents.saveAll, jailEvents.saveAll]);
}

function registerShutdown(db: Db, redis: Redis, savers: Array<() => Promise<void>>): void {
  mp.events.add('serverShutdown', async () => {
    // Must be set synchronously, before the first await, or the process exits mid-cleanup.
    mp.events.delayTermination = true;
    try {
      // Player state first, while the database is still open.
      await Promise.all(savers.map((save) => save()));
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
