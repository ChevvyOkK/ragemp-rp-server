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
import { BridgeConnection, offlinePublisher, type Publisher } from './modules/bridge/bridge.connection';
import { registerBridgeEvents, createPlayerDirectory } from './modules/bridge/bridge.events';
import { adminActionPayload } from './modules/bridge/bridge.messages';
import { BridgeRepository } from './modules/bridge/bridge.repository';
import { BridgeService } from './modules/bridge/bridge.service';
import { registerAuthEvents } from './modules/auth/auth.events';
import { Worker } from 'worker_threads';
import { createBcryptHasher, createPooledHasher, type HashWorker } from './modules/auth/auth.password';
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
import { JailService, type Sentence } from './modules/jail/jail.service';
import { registerJobEvents } from './modules/jobs/jobs.events';
import { CourierService } from './modules/jobs/jobs.service';

const log = createLogger('server');

// ~100 ms per hash in pure JS: slow enough for offline brute force, fast enough for a login screen.
const BCRYPT_ROUNDS = 10;
// Two threads keep logins off the main thread without starving the host of cores.
const HASH_THREADS = 2;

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
    createPooledHasher(
      // Built next to this bundle by scripts/build.mjs.
      () => new Worker(path.join(__dirname, 'bcrypt-worker.js')) as unknown as HashWorker,
      HASH_THREADS,
      BCRYPT_ROUNDS,
      createBcryptHasher(BCRYPT_ROUNDS),
    ),
  );
  const characters = new CharacterService(new CharacterRepository(db));
  const inventory = new InventoryService(new InventoryRepository(db));
  const anticheat = new AnticheatService(new AnticheatRepository(db));
  const jailEvents = registerJailEvents(new JailService(new JailRepository(db)), anticheat);
  const characterEvents = registerCharacterEvents(characters, auth, inventory, jailEvents.onSpawned);
  const bridge = startBridge(config.amqpUrl, db, auth, characters, jailEvents);
  registerInventoryEvents(inventory, characters);
  registerJobEvents(new CourierService(characters), characters);
  registerBankEvents(new BankService(new BankRepository(db), characters), characters);
  registerAnticheatEvents(anticheat, auth, characters, bridge.publisher);
  registerBridgeEvents(bridge.publisher, auth, characters);
  registerAdminEvents(
    new AdminService(new AdminRepository(db), characters, undefined, (session, entry) => {
      void bridge.publisher.publish('admin.action', adminActionPayload(session.login, entry));
    }),
    auth,
    characters,
    anticheat,
    jailEvents,
  );
  registerAuthEvents(auth, characterEvents.onAuthenticated);

  registerShutdown(db, redis, bridge, [characterEvents.saveAll, jailEvents.saveAll]);
}

// RabbitMQ is optional and may be down: the game starts either way, and the connection keeps retrying.
function startBridge(
  amqpUrl: string | undefined,
  db: Db,
  auth: AuthService,
  characters: CharacterService,
  jailEvents: { imprison(player: PlayerMp, sentence: Sentence): void; free(player: PlayerMp): void },
): { publisher: Publisher; close(): Promise<void> } {
  if (!amqpUrl) {
    log.info('AMQP_URL is not set: the Discord bridge is disabled');
    return { publisher: offlinePublisher, close: () => Promise.resolve() };
  }
  const connection = new BridgeConnection(amqpUrl, createLogger('bridge'));
  // The service publishes through the connection (undelivered replies) and the connection feeds the service.
  const service = new BridgeService(
    new BridgeRepository(db),
    createPlayerDirectory(auth, characters, jailEvents),
    connection,
  );
  connection.start((message) => service.handle(message));
  return { publisher: connection, close: () => connection.close() };
}

function registerShutdown(
  db: Db,
  redis: Redis,
  bridge: { close(): Promise<void> },
  savers: Array<() => Promise<void>>,
): void {
  mp.events.add('serverShutdown', async () => {
    // Must be set synchronously, before the first await, or the process exits mid-cleanup.
    mp.events.delayTermination = true;
    try {
      // Player state first, while the database is still open.
      await Promise.all(savers.map((save) => save()));
      await bridge.close();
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
