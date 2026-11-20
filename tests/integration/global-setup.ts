import { createMigrator } from '../../src/server/db/migrator';
import { createTestDb } from './helpers';

// Brings the test database to the latest schema once, before any integration test file runs.
export default async function setup(): Promise<void> {
  const db = createTestDb();
  try {
    const { error } = await createMigrator(db).migrateToLatest();
    if (error) throw error;
  } finally {
    await db.destroy();
  }
}
