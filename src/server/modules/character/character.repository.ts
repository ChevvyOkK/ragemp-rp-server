import type { Selectable, Transaction } from 'kysely';
import { isDuplicateKeyError, type Db } from '../../core/db';
import type { CharactersTable, Database } from '../../db/schema';
import type { MoneyKind } from '../../../shared/character';
import type { Balance, Character, CharacterState, CharacterStore, NewCharacter } from './character.service';

export class CharacterRepository implements CharacterStore {
  constructor(private readonly db: Db) {}

  async findByAccount(accountId: number): Promise<Character | undefined> {
    const row = await this.db
      .selectFrom('characters')
      .selectAll()
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return row && toCharacter(row);
  }

  // Both uniqueness rules (one character per account, unique full name) are enforced by indexes,
  // so concurrent creations can't slip past a "SELECT first" check.
  async create(character: NewCharacter): Promise<Character | 'name_taken' | 'already_has_character'> {
    const { appearance: a, position: p } = character;
    try {
      const result = await this.db
        .insertInto('characters')
        .values({
          account_id: character.accountId,
          first_name: character.firstName,
          last_name: character.lastName,
          gender: character.gender,
          father: a.father,
          mother: a.mother,
          similarity: a.similarity,
          skin_tone: a.skinTone,
          hair: a.hair,
          hair_color: a.hairColor,
          eye_color: a.eyeColor,
          pos_x: p.x,
          pos_y: p.y,
          pos_z: p.z,
          heading: p.heading,
          health: character.health,
          cash: character.cash,
          bank: character.bank,
        })
        .executeTakeFirstOrThrow();
      return { ...character, id: Number(result.insertId) };
    } catch (err) {
      if (isDuplicateKeyError(err, 'characters_name_unique')) return 'name_taken';
      if (isDuplicateKeyError(err, 'account_id')) return 'already_has_character';
      throw err;
    }
  }

  addMoney(characterId: number, kind: MoneyKind, amount: number): Promise<Balance> {
    return this.db.transaction().execute((trx) => creditMoney(trx, characterId, kind, amount));
  }

  async saveState(characterId: number, { position, health }: CharacterState): Promise<void> {
    await this.db
      .updateTable('characters')
      .set({
        pos_x: position.x,
        pos_y: position.y,
        pos_z: position.z,
        heading: position.heading,
        health,
      })
      .where('id', '=', characterId)
      .execute();
  }
}

/**
 * The one place that changes a balance. Must run inside a transaction (the caller's), so other
 * writes, such as an admin audit record, can commit or roll back together with it.
 */
export async function creditMoney(
  trx: Transaction<Database>,
  characterId: number,
  kind: MoneyKind,
  amount: number,
): Promise<Balance> {
  // Relative update: the database adds to whatever the balance is at this moment. Reading the
  // balance into JS, adding and writing it back would lose one of two concurrent payments.
  // The UPDATE also locks the row until commit, so the SELECT below returns our own result.
  await trx
    .updateTable('characters')
    .set((eb) => (kind === 'cash' ? { cash: eb('cash', '+', amount) } : { bank: eb('bank', '+', amount) }))
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();

  return trx
    .selectFrom('characters')
    .select(['cash', 'bank'])
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
}

function toCharacter(row: Selectable<CharactersTable>): Character {
  return {
    id: row.id,
    accountId: row.account_id,
    firstName: row.first_name,
    lastName: row.last_name,
    gender: row.gender,
    appearance: {
      father: row.father,
      mother: row.mother,
      similarity: row.similarity,
      skinTone: row.skin_tone,
      hair: row.hair,
      hairColor: row.hair_color,
      eyeColor: row.eye_color,
    },
    position: { x: row.pos_x, y: row.pos_y, z: row.pos_z, heading: row.heading },
    health: row.health,
    cash: row.cash,
    bank: row.bank,
  };
}
