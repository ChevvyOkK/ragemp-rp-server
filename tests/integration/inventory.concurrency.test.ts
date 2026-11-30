import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { InventoryRepository } from '../../src/server/modules/inventory/inventory.repository';
import { InventoryService } from '../../src/server/modules/inventory/inventory.service';
import type { ItemKey } from '../../src/shared/items';
import { createCharacter, createTestDb, resetDatabase } from './helpers';

// Every test fires requests in parallel, the way a cheat spams one remote event, and checks that
// items are never created out of thin air. Promise.all here means truly concurrent transactions:
// each one takes its own connection from the pool.

const db: Db = createTestDb();
const repository = new InventoryRepository(db);
const inventory = new InventoryService(repository);

afterAll(() => db.destroy());

async function countItem(characterIds: number[], itemKey: ItemKey): Promise<number> {
  let total = 0;
  for (const id of characterIds) {
    for (const stack of await repository.list(id)) if (stack.itemKey === itemKey) total += stack.quantity;
  }
  return total;
}

async function give(characterId: number, itemKey: ItemKey, quantity: number): Promise<void> {
  await repository.withLockedCharacters([characterId], async (tx) => {
    const free = (await tx.getSlots(characterId)).length;
    await tx.setSlot(characterId, free, itemKey, quantity);
  });
}

const outcomes = (results: Array<{ ok: boolean }>) => ({
  ok: results.filter((result) => result.ok).length,
  failed: results.filter((result) => !result.ok).length,
});

describe('inventory under concurrent requests', () => {
  let alice: number;
  let bob: number;
  let carol: number;

  beforeEach(async () => {
    await resetDatabase(db);
    alice = await createCharacter(db);
    bob = await createCharacter(db);
    carol = await createCharacter(db);
  });

  it('gives a single item only once, however many requests arrive at the same time', async () => {
    await give(alice, 'phone', 1);

    const results = await Promise.all(Array.from({ length: 10 }, () => inventory.give(alice, bob, 0, 1)));

    expect(outcomes(results)).toEqual({ ok: 1, failed: 9 });
    expect(await countItem([alice], 'phone')).toBe(0);
    expect(await countItem([bob], 'phone')).toBe(1);
  });

  it('never lets one stack reach two different receivers', async () => {
    await give(alice, 'water', 1);

    const results = await Promise.all([inventory.give(alice, bob, 0, 1), inventory.give(alice, carol, 0, 1)]);

    expect(outcomes(results)).toEqual({ ok: 1, failed: 1 });
    expect(await countItem([alice, bob, carol], 'water')).toBe(1);
  });

  it('never uses more items than the stack holds', async () => {
    await give(alice, 'water', 3);

    const results = await Promise.all(Array.from({ length: 10 }, () => inventory.use(alice, 0)));

    expect(outcomes(results)).toEqual({ ok: 3, failed: 7 });
    expect(await countItem([alice], 'water')).toBe(0);
  });

  it('does not deadlock when two players give to each other at the same moment', async () => {
    await give(alice, 'water', 10);
    await give(bob, 'burger', 5);

    for (let round = 0; round < 5; round++) {
      // Opposite lock order is the classic deadlock; sorted locking makes one of them wait instead.
      const results = await Promise.all([inventory.give(alice, bob, 0, 1), inventory.give(bob, alice, 0, 1)]);
      expect(outcomes(results)).toEqual({ ok: 2, failed: 0 });
    }

    expect(await countItem([alice, bob], 'water')).toBe(10);
    expect(await countItem([alice, bob], 'burger')).toBe(5);
  });

  it('keeps the total number of items constant under a storm of random transfers', async () => {
    await give(alice, 'water', 10);
    await give(bob, 'water', 10);
    await give(carol, 'water', 10);
    const players = [alice, bob, carol];

    const requests = Array.from({ length: 60 }, (_, i) => {
      const from = players[i % 3]!;
      const to = players[(i + 1 + (i % 2)) % 3]!;
      return inventory.give(from, to, i % 4, 1 + (i % 3));
    });
    await Promise.all(requests);

    expect(await countItem(players, 'water')).toBe(30);
  });

  it('keeps items intact when drag & drop moves race with transfers', async () => {
    await give(alice, 'water', 7);
    await give(alice, 'burger', 4);

    const requests = Array.from({ length: 40 }, (_, i) =>
      i % 4 === 0 ? inventory.give(alice, bob, i % 3, 1) : inventory.move(alice, i % 5, (i * 3) % 7),
    );
    await Promise.all(requests);

    expect(await countItem([alice, bob], 'water')).toBe(7);
    expect(await countItem([alice, bob], 'burger')).toBe(4);
    // No slot holds two stacks and no stack exceeds its maxStack.
    for (const stack of await repository.list(alice)) expect(stack.quantity).toBeLessThanOrEqual(10);
  });
});
