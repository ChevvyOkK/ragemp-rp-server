import type { Transaction } from 'kysely';
import type { MoneyKind } from '../../../shared/character';
import type { Db } from '../../core/db';
import type { Database } from '../../db/schema';
import { changeMoney } from '../character/money';
import type { Balance } from '../character/character.service';
import type { AdminStore, AuditEntry, NewBan } from './admin.service';

export class AdminRepository implements AdminStore {
  constructor(private readonly db: Db) {}

  async audit(entry: AuditEntry): Promise<void> {
    await insertAudit(this.db, entry);
  }

  // One transaction: if the audit insert fails, the money change is rolled back too.
  // There is never money that appeared without a record of who gave it.
  giveMoney(entry: AuditEntry, characterId: number, kind: MoneyKind, amount: number): Promise<Balance> {
    return this.db.transaction().execute(async (trx) => {
      const balance = await changeMoney(trx, { characterId, kind, amount, reason: 'admin_give' });
      // A credit can't be refused for lack of funds, so null here would be a bug.
      if (!balance) throw new Error(`Credit to character ${characterId} was not applied`);
      await insertAudit(trx, entry);
      return balance;
    });
  }

  async ban(entry: AuditEntry, ban: NewBan): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('bans')
        .values({
          account_id: ban.accountId,
          admin_account_id: entry.adminAccountId,
          reason: ban.reason,
          expires_at: ban.expiresAt,
        })
        .execute();
      await insertAudit(trx, entry);
    });
  }
}

async function insertAudit(db: Db | Transaction<Database>, entry: AuditEntry): Promise<void> {
  await db
    .insertInto('admin_audit')
    .values({
      admin_account_id: entry.adminAccountId,
      action: entry.action,
      target_account_id: entry.targetAccountId,
      details: JSON.stringify(entry.details),
    })
    .execute();
}
