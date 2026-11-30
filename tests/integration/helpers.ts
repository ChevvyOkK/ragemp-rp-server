import dotenv from 'dotenv';
import Redis from 'ioredis';
import type { Appearance } from '../../src/shared/character';
import { loadConfig, type DbConfig } from '../../src/server/core/config';
import { createDb, type Db } from '../../src/server/core/db';
import { AccountRepository } from '../../src/server/modules/auth/auth.repository';
import { CharacterRepository } from '../../src/server/modules/character/character.repository';
import { DEFAULT_SPAWN } from '../../src/server/modules/character/character.service';

dotenv.config();

export function testDbConfig(): DbConfig {
  const { db } = loadConfig({ ...process.env, DB_NAME: process.env.TEST_DB_NAME ?? 'ragemp_test' });
  // These tests delete every row: refuse to run against anything that isn't clearly a test database.
  if (!db.database.endsWith('_test')) {
    throw new Error(`Integration tests need a database named *_test, got "${db.database}"`);
  }
  return db;
}

export function createTestDb(): Db {
  return createDb(testDbConfig());
}

export function createTestRedis(): Redis {
  return new Redis(process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15');
}

// Children first: foreign keys forbid deleting a parent row that still has children.
export async function resetDatabase(db: Db): Promise<void> {
  await db.deleteFrom('jail_sentences').execute();
  await db.deleteFrom('anticheat_alerts').execute();
  await db.deleteFrom('admin_audit').execute();
  await db.deleteFrom('bans').execute();
  await db.deleteFrom('money_transactions').execute();
  await db.deleteFrom('inventory_items').execute();
  await db.deleteFrom('characters').execute();
  await db.deleteFrom('accounts').execute();
}

const APPEARANCE: Appearance = {
  father: 0,
  mother: 21,
  similarity: 50,
  skinTone: 50,
  hair: 0,
  hairColor: 0,
  eyeColor: 0,
};

let sequence = 0;

// The number in base 26 written with letters (1 -> "b", 26 -> "ba"): unique per character, and
// character names allow letters only (NAME_PATTERN).
function letters(n: number): string {
  let result = '';
  for (let rest = n; rest > 0; rest = Math.floor(rest / 26)) {
    result = String.fromCharCode(97 + (rest % 26)) + result;
  }
  return result;
}

/** Inserts an account with a character and returns the character id. */
export async function createCharacter(db: Db): Promise<number> {
  sequence++;
  const accountId = await new AccountRepository(db).create(`player_${sequence}`, 'x'.repeat(60));
  if (accountId === null) throw new Error('Account already exists');

  const created = await new CharacterRepository(db).create({
    accountId,
    firstName: 'Test',
    lastName: `Player${letters(sequence)}`,
    gender: 'male',
    appearance: APPEARANCE,
    position: DEFAULT_SPAWN,
    health: 100,
    cash: 500,
    bank: 5000,
  });
  if (typeof created === 'string') throw new Error(`Character not created: ${created}`);
  return created.id;
}
