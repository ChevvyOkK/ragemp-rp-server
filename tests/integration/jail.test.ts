import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { AdminRepository } from '../../src/server/modules/admin/admin.repository';
import type { AuditEntry } from '../../src/server/modules/admin/admin.service';
import { JailRepository } from '../../src/server/modules/jail/jail.repository';
import { createCharacter, createTestDb, resetDatabase } from './helpers';

const db: Db = createTestDb();
const admin = new AdminRepository(db);
const jail = new JailRepository(db);

afterAll(() => db.destroy());

async function accountOf(characterId: number): Promise<number> {
  const row = await db
    .selectFrom('characters')
    .select('account_id')
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
  return row.account_id;
}

describe('jail sentences', () => {
  let prisoner: number;
  let entry: AuditEntry;

  beforeEach(async () => {
    await resetDatabase(db);
    const adminCharacter = await createCharacter(db);
    prisoner = await createCharacter(db);
    entry = {
      adminAccountId: await accountOf(adminCharacter),
      action: 'jail',
      targetAccountId: await accountOf(prisoner),
      details: {},
    };
  });

  it('stores a sentence the next spawn finds, with an audit entry', async () => {
    const sentence = await admin.jail(entry, { characterId: prisoner, minutes: 10, reason: 'DM' });

    expect(await jail.findActive(prisoner)).toEqual({
      id: sentence.id,
      characterId: prisoner,
      remainingSeconds: 600,
      reason: 'DM',
    });
    expect(await db.selectFrom('admin_audit').select('action').execute()).toEqual([{ action: 'jail' }]);
  });

  it('keeps the remaining time saved on quit', async () => {
    const sentence = await admin.jail(entry, { characterId: prisoner, minutes: 10, reason: 'DM' });
    await jail.saveRemaining(sentence.id, 420);

    expect((await jail.findActive(prisoner))?.remainingSeconds).toBe(420);
  });

  it('replaces the active sentence instead of stacking a second one', async () => {
    await admin.jail(entry, { characterId: prisoner, minutes: 10, reason: 'first' });
    await admin.jail(entry, { characterId: prisoner, minutes: 30, reason: 'second' });

    const active = await db
      .selectFrom('jail_sentences')
      .select('reason')
      .where('character_id', '=', prisoner)
      .where('released_at', 'is', null)
      .execute();
    expect(active).toEqual([{ reason: 'second' }]);
  });

  it('ends a sentence on /unjail, and a late save from the timer cannot revive it', async () => {
    const sentence = await admin.jail(entry, { characterId: prisoner, minutes: 10, reason: 'DM' });

    expect(await admin.unjail({ ...entry, action: 'unjail' }, prisoner)).toBe(true);
    await jail.saveRemaining(sentence.id, 300);

    expect(await jail.findActive(prisoner)).toBeUndefined();
    expect(await admin.unjail({ ...entry, action: 'unjail' }, prisoner)).toBe(false);
  });
});
