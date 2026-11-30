import { sql } from 'kysely';
import type { MoneyReason } from '../../../shared/bank';
import type { Db } from '../../core/db';
import type { Alert, AnticheatStore } from './anticheat.service';

// Money that enters a character's balances from outside. Deposits and withdrawals only move money
// between a character's own balances, and starting money is the same fixed amount for everyone.
const EXTERNAL_INCOME: MoneyReason[] = ['job_courier', 'admin_give', 'transfer_in'];

export class AnticheatRepository implements AnticheatStore {
  constructor(private readonly db: Db) {}

  async recordAlert(alert: Alert): Promise<void> {
    await this.db
      .insertInto('anticheat_alerts')
      .values({
        character_id: alert.characterId,
        player_name: alert.playerName,
        type: alert.type,
        details: JSON.stringify(alert.details),
      })
      .execute();
  }

  // Replays the ledger: any balance changed without going through changeMoney() (a bug, a manual
  // UPDATE, a compromised admin tool) shows up here. Written as plain SQL because it's a report, not
  // a CRUD query; nothing in it comes from a player.
  // Scans the whole ledger, fine at this size. At scale: compare with balance_after of each
  // character's latest ledger row instead, which reads one row per character.
  async findLedgerMismatches(): Promise<
    Array<{ characterId: number; kind: 'cash' | 'bank'; balance: number; ledger: number }>
  > {
    const { rows } = await sql<{
      id: number;
      cash: number;
      bank: number;
      ledger_cash: string;
      ledger_bank: string;
    }>`
      SELECT c.id, c.cash, c.bank,
             COALESCE(SUM(CASE WHEN mt.kind = 'cash' THEN mt.amount END), 0) AS ledger_cash,
             COALESCE(SUM(CASE WHEN mt.kind = 'bank' THEN mt.amount END), 0) AS ledger_bank
      FROM characters c
      LEFT JOIN money_transactions mt ON mt.character_id = c.id
      GROUP BY c.id, c.cash, c.bank
      HAVING ledger_cash <> c.cash OR ledger_bank <> c.bank
    `.execute(this.db);

    // SUM() comes back as a DECIMAL string from mysql2.
    return rows.flatMap((row) => {
      const found: Array<{ characterId: number; kind: 'cash' | 'bank'; balance: number; ledger: number }> =
        [];
      if (Number(row.ledger_cash) !== row.cash) {
        found.push({ characterId: row.id, kind: 'cash', balance: row.cash, ledger: Number(row.ledger_cash) });
      }
      if (Number(row.ledger_bank) !== row.bank) {
        found.push({ characterId: row.id, kind: 'bank', balance: row.bank, ledger: Number(row.ledger_bank) });
      }
      return found;
    });
  }

  async findIncomeSpikes(
    since: Date,
    threshold: number,
  ): Promise<Array<{ characterId: number; income: number }>> {
    const rows = await this.db
      .selectFrom('money_transactions')
      .select(['character_id', (eb) => eb.fn.sum<string>('amount').as('income')])
      .where('created_at', '>=', since)
      .where('amount', '>', 0)
      .where('reason', 'in', EXTERNAL_INCOME)
      .groupBy('character_id')
      .having((eb) => eb.fn.sum('amount'), '>=', threshold)
      .execute();

    return rows.map((row) => ({ characterId: row.character_id, income: Number(row.income) }));
  }
}
