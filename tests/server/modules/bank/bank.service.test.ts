import { beforeEach, describe, expect, it } from 'vitest';
import { BankService, type BankStore } from '../../../../src/server/modules/bank/bank.service';
import type { Balance, MoneyChange } from '../../../../src/server/modules/character/character.service';

// All-or-nothing like the real store, without locking: races are tested against MariaDB in tests/integration.
class InMemoryBank implements BankStore {
  readonly balances = new Map<number, Balance>([
    [1, { cash: 500, bank: 1000 }],
    [2, { cash: 0, bank: 0 }],
  ]);
  readonly names = new Map([
    ['John Smith', 1],
    ['Jane Doe', 2],
  ]);
  readonly applied: MoneyChange[][] = [];

  async applyMoneyChanges(changes: MoneyChange[]) {
    const next = new Map([...this.balances].map(([id, balance]) => [id, { ...balance }]));
    for (const change of changes) {
      const balance = next.get(change.characterId)!;
      if (balance[change.kind] + change.amount < 0) return null;
      balance[change.kind] += change.amount;
    }
    for (const [id, balance] of next) this.balances.set(id, balance);
    this.applied.push(changes);
    return new Map(changes.map((change) => [change.characterId, next.get(change.characterId)!]));
  }

  async findCharacterIdByName(firstName: string, lastName: string) {
    return this.names.get(`${firstName} ${lastName}`);
  }

  async history() {
    return [];
  }
}

describe('BankService', () => {
  let store: InMemoryBank;
  let cache: Map<number, Balance>;
  let bank: BankService;

  beforeEach(() => {
    store = new InMemoryBank();
    cache = new Map();
    bank = new BankService(store, { applyBalance: (id, balance) => cache.set(id, balance) });
  });

  it('deposits cash into the account', async () => {
    expect(await bank.deposit(1, 200)).toEqual({ ok: true, balance: { cash: 300, bank: 1200 } });
    expect(store.applied[0]).toEqual([
      { characterId: 1, kind: 'cash', amount: -200, reason: 'bank_deposit' },
      { characterId: 1, kind: 'bank', amount: 200, reason: 'bank_deposit' },
    ]);
  });

  it('withdraws from the account into cash', async () => {
    expect(await bank.withdraw(1, 1000)).toEqual({ ok: true, balance: { cash: 1500, bank: 0 } });
  });

  it('refuses to withdraw more than the account holds and changes nothing', async () => {
    expect(await bank.withdraw(1, 1001)).toEqual({ ok: false, error: 'insufficient_funds' });
    expect(store.balances.get(1)).toEqual({ cash: 500, bank: 1000 });
  });

  it('transfers between accounts, recording the counterparty on both sides', async () => {
    const result = await bank.transfer(1, 'Jane', 'Doe', 300);

    expect(result).toEqual({
      ok: true,
      balance: { cash: 500, bank: 700 },
      recipientId: 2,
      recipientBalance: { cash: 0, bank: 300 },
    });
    expect(store.applied[0]).toEqual([
      { characterId: 1, kind: 'bank', amount: -300, reason: 'transfer_out', counterpartyId: 2 },
      { characterId: 2, kind: 'bank', amount: 300, reason: 'transfer_in', counterpartyId: 1 },
    ]);
  });

  it('refreshes the HUD cache of both sides', async () => {
    await bank.transfer(1, 'Jane', 'Doe', 300);
    expect(cache.get(1)?.bank).toBe(700);
    expect(cache.get(2)?.bank).toBe(300);
  });

  it.each([
    ['Nobody', 'Here', 'recipient_not_found'],
    ['jane', 'doe', 'recipient_not_found'],
    ["Jane'", 'Doe', 'recipient_not_found'],
    ['John', 'Smith', 'self_transfer'],
  ])('refuses a transfer to %s %s: %s', async (firstName, lastName, error) => {
    expect(await bank.transfer(1, firstName, lastName, 10)).toEqual({ ok: false, error });
    expect(store.applied).toEqual([]);
  });

  it.each([0, -50, 2.5, 10_000_000])('refuses amount %s', async (amount) => {
    expect(await bank.deposit(1, amount)).toEqual({ ok: false, error: 'invalid_amount' });
    expect(await bank.transfer(1, 'Jane', 'Doe', amount)).toEqual({ ok: false, error: 'invalid_amount' });
  });
});
