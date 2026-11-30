import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { BankRepository } from '../../src/server/modules/bank/bank.repository';
import { BankService } from '../../src/server/modules/bank/bank.service';
import { createCharacter, createTestDb, resetDatabase } from './helpers';

// Every character starts with $500 cash and $5000 in the bank (see helpers.ts).

const db: Db = createTestDb();
const bank = new BankService(new BankRepository(db), { applyBalance: () => undefined });

afterAll(() => db.destroy());

async function nameOf(characterId: number): Promise<[string, string]> {
  const row = await db
    .selectFrom('characters')
    .select(['first_name', 'last_name'])
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
  return [row.first_name, row.last_name];
}

async function balanceOf(characterId: number) {
  return db
    .selectFrom('characters')
    .select(['cash', 'bank'])
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
}

async function ledgerTotal(characterIds: number[]): Promise<number> {
  const row = await db
    .selectFrom('money_transactions')
    .select((eb) => eb.fn.sum<string>('amount').as('total'))
    .where('character_id', 'in', characterIds)
    .executeTakeFirstOrThrow();
  return Number(row.total);
}

describe('bank under concurrent requests', () => {
  let alice: number;
  let bob: number;

  beforeEach(async () => {
    await resetDatabase(db);
    alice = await createCharacter(db);
    bob = await createCharacter(db);
  });

  it('lets only one of two transfers through when the balance covers just one', async () => {
    const [first, last] = await nameOf(bob);

    const results = await Promise.all([
      bank.transfer(alice, first, last, 4000),
      bank.transfer(alice, first, last, 4000),
    ]);

    expect(results.map((result) => (result.ok ? 'ok' : result.error)).sort()).toEqual([
      'insufficient_funds',
      'ok',
    ]);
    expect((await balanceOf(alice)).bank).toBe(1000);
    expect((await balanceOf(bob)).bank).toBe(9000);
  });

  it('does not deadlock when two players send money to each other at the same moment', async () => {
    const [aliceFirst, aliceLast] = await nameOf(alice);
    const [bobFirst, bobLast] = await nameOf(bob);

    for (let round = 0; round < 5; round++) {
      const results = await Promise.all([
        bank.transfer(alice, bobFirst, bobLast, 100),
        bank.transfer(bob, aliceFirst, aliceLast, 100),
      ]);
      expect(results.every((result) => result.ok)).toBe(true);
    }

    expect((await balanceOf(alice)).bank + (await balanceOf(bob)).bank).toBe(10000);
  });

  it('never withdraws more than the account holds, however many requests arrive', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => bank.withdraw(alice, 300)));

    expect(results.filter((result) => result.ok)).toHaveLength(16);
    expect(await balanceOf(alice)).toEqual({ cash: 500 + 16 * 300, bank: 5000 - 16 * 300 });
  });

  it('keeps the ledger equal to the money in the game after a storm of operations', async () => {
    const [bobFirst, bobLast] = await nameOf(bob);
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        i % 3 === 0
          ? bank.deposit(alice, 50)
          : i % 3 === 1
            ? bank.withdraw(alice, 70)
            : bank.transfer(alice, bobFirst, bobLast, 90),
      ),
    );

    const a = await balanceOf(alice);
    const b = await balanceOf(bob);
    // Deposits, withdrawals and transfers only move money: the total stays what the game created.
    expect(a.cash + a.bank + b.cash + b.bank).toBe(2 * 5500);
    expect(await ledgerTotal([alice, bob])).toBe(2 * 5500);
  });

  it('shows the history newest first, with the other side of a transfer', async () => {
    const [bobFirst, bobLast] = await nameOf(bob);
    await bank.deposit(alice, 100);
    await bank.transfer(alice, bobFirst, bobLast, 250);

    const history = await bank.history(alice);

    expect(history[0]).toMatchObject({
      reason: 'transfer_out',
      kind: 'bank',
      amount: -250,
      counterpartyName: `${bobFirst} ${bobLast}`,
    });
    expect(history.map((entry) => entry.reason)).toEqual([
      'transfer_out',
      'bank_deposit',
      'bank_deposit',
      'starting',
      'starting',
    ]);
  });
});
