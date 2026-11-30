import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/server/core/db';
import { AccountRepository } from '../../src/server/modules/auth/auth.repository';
import { CharacterRepository } from '../../src/server/modules/character/character.repository';
import type { NewCharacter } from '../../src/server/modules/character/character.service';
import { createTestDb, resetDatabase } from './helpers';

const db: Db = createTestDb();
const accounts = new AccountRepository(db);
const characters = new CharacterRepository(db);

afterAll(() => db.destroy());
beforeEach(() => resetDatabase(db));

const HASH = 'x'.repeat(60);

describe('AccountRepository', () => {
  it('finds an account case-insensitively and returns the stored spelling', async () => {
    const id = await accounts.create('Player_One', HASH);

    expect(await accounts.findByLogin('player_one')).toEqual({
      id,
      login: 'Player_One',
      passwordHash: HASH,
      adminLevel: 0,
    });
  });

  it('returns null for a login taken in another case, through the UNIQUE index', async () => {
    await accounts.create('Player_One', HASH);
    expect(await accounts.create('PLAYER_ONE', HASH)).toBeNull();
  });

  it('lets exactly one of two simultaneous registrations of the same login through', async () => {
    const results = await Promise.all([accounts.create('Racer', HASH), accounts.create('racer', HASH)]);
    expect(results.filter((id) => id !== null)).toHaveLength(1);
  });
});

describe('CharacterRepository', () => {
  async function newCharacter(accountLogin: string): Promise<NewCharacter> {
    const accountId = await accounts.create(accountLogin, HASH);
    if (accountId === null) throw new Error('account exists');
    return {
      accountId,
      firstName: 'John',
      lastName: 'Smith',
      gender: 'female',
      appearance: { father: 1, mother: 2, similarity: 30, skinTone: 70, hair: 4, hairColor: 5, eyeColor: 6 },
      position: { x: 1.5, y: -2.25, z: 30, heading: 90 },
      health: 80,
      cash: 500,
      bank: 5000,
    };
  }

  it('stores and loads every field unchanged', async () => {
    const draft = await newCharacter('owner');
    const created = await characters.create(draft);

    expect(created).toMatchObject(draft);
    expect(await characters.findByAccount(draft.accountId)).toEqual(created);
  });

  it('tells a taken name apart from a second character on the same account', async () => {
    const first = await newCharacter('first');
    await characters.create(first);

    expect(await characters.create(await newCharacter('second'))).toBe('name_taken');
    expect(await characters.create({ ...first, firstName: 'Jack' })).toBe('already_has_character');
  });

  it('saves position and health', async () => {
    const created = await characters.create(await newCharacter('mover'));
    if (typeof created === 'string') throw new Error(created);

    const state = { position: { x: 100, y: 200, z: 30, heading: 180 }, health: 42 };
    await characters.saveState(created.id, state);

    expect(await characters.findByAccount(created.accountId)).toMatchObject(state);
  });

  it('loses no payment when many arrive at the same time (no lost update)', async () => {
    const created = await characters.create(await newCharacter('earner'));
    if (typeof created === 'string') throw new Error(created);

    await Promise.all(
      Array.from({ length: 20 }, () => characters.addMoney(created.id, 'cash', 10, 'job_courier')),
    );

    expect(await characters.findByAccount(created.accountId)).toMatchObject({ cash: 500 + 200, bank: 5000 });
  });

  it('returns the balances right after its own change', async () => {
    const created = await characters.create(await newCharacter('saver'));
    if (typeof created === 'string') throw new Error(created);

    expect(await characters.addMoney(created.id, 'bank', 250, 'admin_give')).toEqual({
      cash: 500,
      bank: 5250,
    });
  });

  // The invariant the economy dashboard relies on: replaying the ledger gives exactly the balance.
  it('keeps the ledger in step with the balance, starting money included', async () => {
    const created = await characters.create(await newCharacter('ledger'));
    if (typeof created === 'string') throw new Error(created);

    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        characters.addMoney(created.id, i % 2 ? 'cash' : 'bank', 7, 'job_courier'),
      ),
    );

    const totals = await db
      .selectFrom('money_transactions')
      .select(['kind', (eb) => eb.fn.sum<string>('amount').as('total')])
      .where('character_id', '=', created.id)
      .groupBy('kind')
      .execute();
    const balance = await characters.findByAccount(created.accountId);

    expect(Object.fromEntries(totals.map((row) => [row.kind, Number(row.total)]))).toEqual({
      cash: balance?.cash,
      bank: balance?.bank,
    });
  });
});
