import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { AnticheatRepository } from '../../src/server/modules/anticheat/anticheat.repository';
import { BankRepository } from '../../src/server/modules/bank/bank.repository';
import { CharacterRepository } from '../../src/server/modules/character/character.repository';
import { createCharacter, createTestDb, resetDatabase } from './helpers';

const db: Db = createTestDb();
const anticheat = new AnticheatRepository(db);
const characters = new CharacterRepository(db);
const bank = new BankRepository(db);

afterAll(() => db.destroy());

describe('AnticheatRepository', () => {
  let character: number;

  beforeEach(async () => {
    await resetDatabase(db);
    character = await createCharacter(db);
  });

  it('finds nothing while every change goes through the ledger', async () => {
    await characters.addMoney(character, 'cash', 300, 'job_courier');
    await bank.applyMoneyChanges([
      { characterId: character, kind: 'cash', amount: -100, reason: 'bank_deposit' },
      { characterId: character, kind: 'bank', amount: 100, reason: 'bank_deposit' },
    ]);

    expect(await anticheat.findLedgerMismatches()).toEqual([]);
  });

  it('catches money that appeared without a ledger row', async () => {
    // What a dupe bug or a hand-written UPDATE would look like.
    await db
      .updateTable('characters')
      .set((eb) => ({ cash: eb('cash', '+', 1000) }))
      .where('id', '=', character)
      .execute();

    expect(await anticheat.findLedgerMismatches()).toEqual([
      { characterId: character, kind: 'cash', balance: 1500, ledger: 500 },
    ]);
  });

  it('counts outside income towards a spike, but not moves between own balances', async () => {
    const hourAgo = new Date(Date.now() - 3600 * 1000);
    await characters.addMoney(character, 'cash', 60000, 'job_courier');
    await characters.addMoney(character, 'bank', 50000, 'admin_give');
    await bank.applyMoneyChanges([
      { characterId: character, kind: 'cash', amount: -60000, reason: 'bank_deposit' },
      { characterId: character, kind: 'bank', amount: 60000, reason: 'bank_deposit' },
    ]);

    expect(await anticheat.findIncomeSpikes(hourAgo, 100000)).toEqual([
      { characterId: character, income: 110000 },
    ]);
    expect(await anticheat.findIncomeSpikes(hourAgo, 200000)).toEqual([]);
  });

  it('stores alerts with their details', async () => {
    await anticheat.recordAlert({
      characterId: character,
      playerName: 'Test Player',
      type: 'teleport',
      details: { meters: 900 },
    });

    const row = await db.selectFrom('anticheat_alerts').selectAll().executeTakeFirstOrThrow();
    expect(row).toMatchObject({ character_id: character, type: 'teleport', details: { meters: 900 } });
  });
});
