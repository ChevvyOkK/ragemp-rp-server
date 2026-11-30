import { beforeEach, describe, expect, it } from 'vitest';
import {
  InventoryService,
  planAdd,
  STARTING_KIT,
  type InventoryStore,
  type InventoryTx,
} from '../../../../src/server/modules/inventory/inventory.service';
import { INVENTORY_SLOTS, type InventorySlot, type ItemKey } from '../../../../src/shared/items';

// Rules only. No locking here: concurrency is tested against real MariaDB in tests/integration.
class InMemoryInventory implements InventoryStore, InventoryTx {
  private readonly slots = new Map<number, InventorySlot[]>();

  async list(characterId: number) {
    return this.getSlots(characterId);
  }

  async withLockedCharacters<T>(_ids: number[], work: (tx: InventoryTx) => Promise<T>) {
    return work(this);
  }

  async getSlots(characterId: number) {
    return (this.slots.get(characterId) ?? []).map((slot) => ({ ...slot }));
  }

  async setSlot(characterId: number, slot: number, itemKey: ItemKey, quantity: number) {
    const rest = (this.slots.get(characterId) ?? []).filter((stack) => stack.slot !== slot);
    if (quantity > 0) rest.push({ slot, itemKey, quantity });
    this.slots.set(
      characterId,
      rest.sort((a, b) => a.slot - b.slot),
    );
  }
}

const A = 1;
const B = 2;

describe('planAdd', () => {
  it('tops up an existing stack before taking a free slot', () => {
    const slots: InventorySlot[] = [{ slot: 3, itemKey: 'water', quantity: 8 }];
    expect(planAdd(slots, 'water', 4)).toEqual([
      { slot: 3, itemKey: 'water', quantity: 10 },
      { slot: 0, itemKey: 'water', quantity: 2 },
    ]);
  });

  it('splits into several new stacks by maxStack', () => {
    expect(planAdd([], 'burger', 12)).toEqual([
      { slot: 0, itemKey: 'burger', quantity: 5 },
      { slot: 1, itemKey: 'burger', quantity: 5 },
      { slot: 2, itemKey: 'burger', quantity: 2 },
    ]);
  });

  it('skips full stacks and stacks of other items', () => {
    const slots: InventorySlot[] = [
      { slot: 0, itemKey: 'water', quantity: 10 },
      { slot: 1, itemKey: 'burger', quantity: 1 },
    ];
    expect(planAdd(slots, 'water', 1)).toEqual([{ slot: 2, itemKey: 'water', quantity: 1 }]);
  });

  it('returns null instead of a partial plan when it does not all fit', () => {
    const full: InventorySlot[] = Array.from({ length: INVENTORY_SLOTS - 1 }, (_, slot) => ({
      slot,
      itemKey: 'phone',
      quantity: 1,
    }));
    expect(planAdd(full, 'phone', 1)).toEqual([{ slot: INVENTORY_SLOTS - 1, itemKey: 'phone', quantity: 1 }]);
    expect(planAdd(full, 'phone', 2)).toBeNull();
  });
});

describe('InventoryService', () => {
  let store: InMemoryInventory;
  let inventory: InventoryService;

  beforeEach(async () => {
    store = new InMemoryInventory();
    inventory = new InventoryService(store);
    await store.setSlot(A, 0, 'water', 2);
    await store.setSlot(A, 1, 'phone', 1);
  });

  describe('use', () => {
    it('consumes one item and returns its effect', async () => {
      expect(await inventory.use(A, 0)).toEqual({ ok: true, itemKey: 'water', heal: 10 });
      expect(await inventory.list(A)).toContainEqual({ slot: 0, itemKey: 'water', quantity: 1 });
    });

    it('frees the slot when the last item is used', async () => {
      await inventory.use(A, 0);
      await inventory.use(A, 0);
      expect(await inventory.use(A, 0)).toEqual({ ok: false, error: 'empty_slot' });
    });

    it('refuses items without a use effect', async () => {
      expect(await inventory.use(A, 1)).toEqual({ ok: false, error: 'not_usable' });
    });
  });

  describe('drop', () => {
    it('removes the requested quantity', async () => {
      expect(await inventory.drop(A, 0, 2)).toEqual({ ok: true, itemKey: 'water', quantity: 2 });
      expect(await inventory.list(A)).toEqual([{ slot: 1, itemKey: 'phone', quantity: 1 }]);
    });

    it('refuses to drop more than the slot holds', async () => {
      expect(await inventory.drop(A, 0, 3)).toEqual({ ok: false, error: 'not_enough' });
    });
  });

  describe('give', () => {
    it('moves items and stacks them in the receiver inventory', async () => {
      await store.setSlot(B, 5, 'water', 1);

      expect(await inventory.give(A, B, 0, 2)).toEqual({ ok: true, itemKey: 'water', quantity: 2 });
      expect(await inventory.list(A)).toEqual([{ slot: 1, itemKey: 'phone', quantity: 1 }]);
      expect(await inventory.list(B)).toEqual([{ slot: 5, itemKey: 'water', quantity: 3 }]);
    });

    it('changes nothing when the receiver has no room', async () => {
      for (let slot = 0; slot < INVENTORY_SLOTS; slot++) await store.setSlot(B, slot, 'phone', 1);

      expect(await inventory.give(A, B, 0, 1)).toEqual({ ok: false, error: 'target_full' });
      expect(await inventory.list(A)).toContainEqual({ slot: 0, itemKey: 'water', quantity: 2 });
    });

    it('refuses giving to yourself', async () => {
      expect(await inventory.give(A, A, 0, 1)).toEqual({ ok: false, error: 'invalid_target' });
    });

    it('refuses more than the slot holds', async () => {
      expect(await inventory.give(A, B, 0, 5)).toEqual({ ok: false, error: 'not_enough' });
      expect(await inventory.list(B)).toEqual([]);
    });
  });

  it('grants the whole starting kit', async () => {
    await inventory.grantStartingKit(B);
    const total = (await inventory.list(B)).reduce((sum, stack) => sum + stack.quantity, 0);
    expect(total).toBe(STARTING_KIT.reduce((sum, item) => sum + item.quantity, 0));
  });

  // A has water x2 in slot 0 and a phone in slot 1 (see beforeEach).
  describe('move (drag & drop)', () => {
    it('moves a stack into an empty slot', async () => {
      expect(await inventory.move(A, 0, 7)).toEqual({ ok: true });
      expect(await inventory.list(A)).toEqual([
        { slot: 1, itemKey: 'phone', quantity: 1 },
        { slot: 7, itemKey: 'water', quantity: 2 },
      ]);
    });

    it('swaps two different items', async () => {
      await inventory.move(A, 0, 1);
      expect(await inventory.list(A)).toEqual([
        { slot: 0, itemKey: 'phone', quantity: 1 },
        { slot: 1, itemKey: 'water', quantity: 2 },
      ]);
    });

    it('merges the same item up to maxStack and leaves the rest', async () => {
      await store.setSlot(A, 2, 'water', 9);

      await inventory.move(A, 0, 2);

      expect(await inventory.list(A)).toEqual([
        { slot: 0, itemKey: 'water', quantity: 1 },
        { slot: 1, itemKey: 'phone', quantity: 1 },
        { slot: 2, itemKey: 'water', quantity: 10 },
      ]);
    });

    it('refuses to move from an empty slot', async () => {
      expect(await inventory.move(A, 5, 6)).toEqual({ ok: false, error: 'empty_slot' });
    });

    it('never changes the item count', async () => {
      await store.setSlot(A, 2, 'water', 9);
      for (const [from, to] of [
        [0, 2],
        [2, 0],
        [1, 3],
        [3, 0],
        [0, 4],
      ] as const) {
        await inventory.move(A, from, to);
      }
      const total = (await inventory.list(A)).reduce((sum, stack) => sum + stack.quantity, 0);
      expect(total).toBe(12);
    });
  });
});
