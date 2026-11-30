import type { Transaction } from 'kysely';
import type { MoneyKind } from '../../../shared/character';
import type { Db } from '../../core/db';
import type { Database } from '../../db/schema';
import { changeMoney, lockCharacters } from '../character/money';
import type { Balance } from '../character/character.service';
import type { Sentence } from '../jail/jail.service';
import type { AdminStore, AuditEntry, NewBan, NewSentence } from './admin.service';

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

  // The character row lock serializes two admins jailing the same player at once: the second waits,
  // then releases the first sentence instead of leaving two active ones.
  jail(entry: AuditEntry, sentence: NewSentence): Promise<Sentence> {
    return this.db.transaction().execute(async (trx) => {
      await lockCharacters(trx, [sentence.characterId]);
      await releaseActive(trx, sentence.characterId);

      const remainingSeconds = sentence.minutes * 60;
      const result = await trx
        .insertInto('jail_sentences')
        .values({
          character_id: sentence.characterId,
          admin_account_id: entry.adminAccountId,
          reason: sentence.reason,
          minutes: sentence.minutes,
          remaining_seconds: remainingSeconds,
        })
        .executeTakeFirstOrThrow();
      await insertAudit(trx, entry);

      return {
        id: Number(result.insertId),
        characterId: sentence.characterId,
        remainingSeconds,
        reason: sentence.reason,
      };
    });
  }

  unjail(entry: AuditEntry, characterId: number): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      await lockCharacters(trx, [characterId]);
      const released = await releaseActive(trx, characterId);
      if (released) await insertAudit(trx, entry);
      return released;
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

async function releaseActive(trx: Transaction<Database>, characterId: number): Promise<boolean> {
  const result = await trx
    .updateTable('jail_sentences')
    .set({ remaining_seconds: 0, released_at: new Date() })
    .where('character_id', '=', characterId)
    .where('released_at', 'is', null)
    .executeTakeFirstOrThrow();
  return result.numUpdatedRows > 0n;
}
