import path from 'path';
import dotenv from 'dotenv';
import { Migrator } from 'kysely';
import { loadConfig } from '../core/config';
import { createDb } from '../core/db';
import { createLogger } from '../core/logger';
import { migrations } from './migrations';

const log = createLogger('migrate');

async function main(): Promise<void> {
  const direction = process.argv[2];
  if (direction !== 'up' && direction !== 'down') {
    throw new Error('Usage: tsx src/server/db/migrate.ts up|down');
  }

  dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
  const db = createDb(loadConfig(process.env).db);
  const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });

  try {
    const { error, results } =
      direction === 'up' ? await migrator.migrateToLatest() : await migrator.migrateDown();

    for (const result of results ?? []) {
      log.info(`${result.direction} ${result.migrationName}: ${result.status}`);
    }
    if (results?.length === 0) log.info('Nothing to migrate');
    if (error) throw error;
  } finally {
    await db.destroy();
  }
}

main().catch((err: unknown) => {
  log.error('Migration failed', err);
  process.exitCode = 1;
});
