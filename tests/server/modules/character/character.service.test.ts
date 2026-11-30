import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterDraft, MoneyKind } from '../../../../src/shared/character';
import {
  CharacterService,
  DEFAULT_SPAWN,
  FULL_HEALTH,
  MAX_SINGLE_PAYMENT,
  STARTING_BANK,
  STARTING_CASH,
  type Character,
  type CharacterState,
  type CharacterStore,
  type NewCharacter,
} from '../../../../src/server/modules/character/character.service';

// Mirrors the two UNIQUE indexes: one character per account and a unique full name.
class InMemoryCharacters implements CharacterStore {
  readonly rows: Character[] = [];
  readonly saved: Array<{ id: number; state: CharacterState }> = [];

  async findByAccount(accountId: number) {
    const row = this.rows.find((character) => character.accountId === accountId);
    // A copy, like a fresh row from the database.
    return row && structuredClone(row);
  }

  async create(character: NewCharacter) {
    if (this.rows.some((row) => row.accountId === character.accountId))
      return 'already_has_character' as const;
    const sameName = this.rows.some(
      (row) => row.firstName === character.firstName && row.lastName === character.lastName,
    );
    if (sameName) return 'name_taken' as const;

    const created = { ...character, id: this.rows.length + 1 };
    this.rows.push(structuredClone(created));
    return created;
  }

  async saveState(id: number, state: CharacterState) {
    this.saved.push({ id, state });
  }

  async addMoney(id: number, kind: MoneyKind, amount: number) {
    const row = this.rows.find((character) => character.id === id)!;
    row[kind] += amount;
    return { cash: row.cash, bank: row.bank };
  }
}

const draft: CharacterDraft = {
  firstName: 'John',
  lastName: 'Smith',
  gender: 'male',
  appearance: { father: 1, mother: 2, similarity: 50, skinTone: 50, hair: 3, hairColor: 4, eyeColor: 5 },
};

const state: CharacterState = { position: { x: 1, y: 2, z: 3, heading: 90 }, health: 70 };

describe('CharacterService', () => {
  let store: InMemoryCharacters;
  let characters: CharacterService;

  beforeEach(() => {
    store = new InMemoryCharacters();
    characters = new CharacterService(store);
  });

  describe('create', () => {
    it('creates a character with server-decided money, health and spawn point', async () => {
      const result = await characters.create(1, 10, draft);

      expect(result).toEqual({
        ok: true,
        character: {
          ...draft,
          id: 1,
          accountId: 10,
          position: DEFAULT_SPAWN,
          health: FULL_HEALTH,
          cash: STARTING_CASH,
          bank: STARTING_BANK,
        },
      });
      expect(characters.get(1)?.id).toBe(1);
    });

    it.each(['john', 'JOHN', 'J', 'Johnathanjohnathan', 'Jo hn', 'Джон', 'John1'])(
      'rejects first name %j',
      async (firstName) => {
        expect(await characters.create(1, 10, { ...draft, firstName })).toEqual({
          ok: false,
          error: 'invalid_name',
        });
      },
    );

    it('rejects a full name that is already taken', async () => {
      await characters.create(1, 10, draft);
      expect(await characters.create(2, 20, draft)).toEqual({ ok: false, error: 'name_taken' });
    });

    it('refuses a second character for a player who already has one', async () => {
      await characters.create(1, 10, draft);
      expect(await characters.create(1, 10, { ...draft, firstName: 'Jack' })).toEqual({
        ok: false,
        error: 'already_has_character',
      });
    });

    it('processes one creation per player at a time (double click)', async () => {
      const results = await Promise.all([
        characters.create(1, 10, draft),
        characters.create(1, 10, { ...draft, firstName: 'Jack' }),
      ]);
      expect(results.map((result) => (result.ok ? 'ok' : result.error))).toEqual(['ok', 'busy']);
    });
  });

  describe('load', () => {
    it('returns undefined and stays offline when the account has no character', async () => {
      expect(await characters.load(1, 10)).toBeUndefined();
      expect(characters.get(1)).toBeUndefined();
    });

    it('loads the saved character and marks it online', async () => {
      await characters.create(1, 10, draft);
      characters.unload(1);

      const loaded = await characters.load(2, 10);
      expect(loaded?.firstName).toBe('John');
      expect(characters.get(2)).toBe(loaded);
    });

    it('revives a character that logged out dead', async () => {
      await characters.create(1, 10, draft);
      characters.unload(1);
      store.rows[0]!.health = 0;

      expect((await characters.load(2, 10))?.health).toBe(FULL_HEALTH);
    });
  });

  describe('saving', () => {
    beforeEach(async () => {
      await characters.create(1, 10, draft);
    });

    it('writes position and health and updates the cached character', async () => {
      await characters.save(1, state);

      expect(store.saved).toEqual([{ id: 1, state }]);
      expect(characters.get(1)).toMatchObject(state);
    });

    it('does nothing for a player without a character', async () => {
      await characters.save(99, state);
      expect(store.saved).toEqual([]);
    });

    it('unloads before the write finishes, so a reused player id never sees the old character', async () => {
      const saving = characters.saveAndUnload(1, state);
      expect(characters.get(1)).toBeUndefined();

      await saving;
      expect(store.saved).toEqual([{ id: 1, state }]);
    });
  });

  describe('addMoney', () => {
    beforeEach(async () => {
      await characters.create(1, 10, draft);
    });

    it('adds to the chosen balance and refreshes the online character for the HUD', async () => {
      expect(await characters.addMoney(1, 'cash', 250, 'admin_give')).toEqual({
        cash: STARTING_CASH + 250,
        bank: STARTING_BANK,
      });
      expect(characters.get(1)?.cash).toBe(STARTING_CASH + 250);
    });

    it.each([0, -100, 1.5, NaN, MAX_SINGLE_PAYMENT + 1])('refuses amount %s', async (amount) => {
      await expect(characters.addMoney(1, 'bank', amount, 'admin_give')).rejects.toThrow(
        'Invalid payment amount',
      );
      expect(store.rows[0]!.bank).toBe(STARTING_BANK);
    });
  });
});
