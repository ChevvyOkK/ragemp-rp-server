import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { AdminRepository } from '../../src/server/modules/admin/admin.repository';
import type { AuditEntry } from '../../src/server/modules/admin/admin.service';
import { AccountRepository } from '../../src/server/modules/auth/auth.repository';
import { createCharacter, createTestDb, resetDatabase } from './helpers';

const db: Db = createTestDb();
const admin = new AdminRepository(db);
const accounts = new AccountRepository(db);

afterAll(() => db.destroy());

async function accountOf(characterId: number): Promise<number> {
  const row = await db
    .selectFrom('characters')
    .select('account_id')
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
  return row.account_id;
}

async function cashOf(characterId: number): Promise<number> {
  const row = await db
    .selectFrom('characters')
    .select('cash')
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
  return row.cash;
}

describe('AdminRepository', () => {
  let adminAccountId: number;
  let targetCharacterId: number;
  let targetAccountId: number;

  beforeEach(async () => {
    await resetDatabase(db);
    adminAccountId = await accountOf(await createCharacter(db));
    targetCharacterId = await createCharacter(db);
    targetAccountId = await accountOf(targetCharacterId);
  });

  const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
    adminAccountId,
    action: 'givemoney',
    targetAccountId,
    details: { amount: 100 },
    ...overrides,
  });

  it('gives money and records who did it, in one transaction', async () => {
    const balance = await admin.giveMoney(entry(), targetCharacterId, 'cash', 100);

    expect(balance.cash).toBe(600);
    const audit = await db.selectFrom('admin_audit').selectAll().executeTakeFirstOrThrow();
    expect(audit).toMatchObject({
      admin_account_id: adminAccountId,
      action: 'givemoney',
      target_account_id: targetAccountId,
    });
    expect(JSON.parse(audit.details)).toEqual({ amount: 100 });
  });

  it('rolls the money back when the audit record cannot be written', async () => {
    // No such account: the audit insert violates its foreign key after the balance was already updated.
    await expect(
      admin.giveMoney(entry({ adminAccountId: 999999 }), targetCharacterId, 'cash', 100),
    ).rejects.toThrow();

    expect(await cashOf(targetCharacterId)).toBe(500);
    expect(await db.selectFrom('admin_audit').selectAll().execute()).toEqual([]);
  });

  it('stores a ban that the login check then finds', async () => {
    const expiresAt = new Date(Date.now() + 3600 * 1000);
    await admin.ban(entry({ action: 'ban' }), { accountId: targetAccountId, reason: 'cheating', expiresAt });

    const ban = await accounts.findActiveBan(targetAccountId);
    expect(ban?.reason).toBe('cheating');
    // DATETIME has second precision.
    expect(Math.abs(ban!.expiresAt!.getTime() - expiresAt.getTime())).toBeLessThan(1000);
    expect(await db.selectFrom('admin_audit').select('action').execute()).toEqual([{ action: 'ban' }]);
  });

  it('ignores expired bans and prefers a permanent one', async () => {
    const past = new Date(Date.now() - 3600 * 1000);
    const future = new Date(Date.now() + 3600 * 1000);
    await admin.ban(entry({ action: 'ban' }), { accountId: targetAccountId, reason: 'old', expiresAt: past });
    expect(await accounts.findActiveBan(targetAccountId)).toBeUndefined();

    await admin.ban(entry({ action: 'ban' }), {
      accountId: targetAccountId,
      reason: 'temporary',
      expiresAt: future,
    });
    await admin.ban(entry({ action: 'ban' }), {
      accountId: targetAccountId,
      reason: 'forever',
      expiresAt: null,
    });
    expect(await accounts.findActiveBan(targetAccountId)).toEqual({ reason: 'forever', expiresAt: null });
  });

  it('reads the admin level as part of the account', async () => {
    await db.updateTable('accounts').set({ admin_level: 3 }).where('id', '=', adminAccountId).execute();
    const login = (
      await db
        .selectFrom('accounts')
        .select('login')
        .where('id', '=', adminAccountId)
        .executeTakeFirstOrThrow()
    ).login;

    expect((await accounts.findByLogin(login))?.adminLevel).toBe(3);
  });
});
