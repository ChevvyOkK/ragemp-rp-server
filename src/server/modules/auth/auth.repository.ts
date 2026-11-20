import { isDuplicateKeyError, type Db } from '../../core/db';
import type { AccountRecord, AccountStore } from './auth.service';

export class AccountRepository implements AccountStore {
  constructor(private readonly db: Db) {}

  async findByLogin(login: string): Promise<AccountRecord | undefined> {
    const row = await this.db
      .selectFrom('accounts')
      .select(['id', 'login', 'password_hash'])
      .where('login', '=', login)
      .executeTakeFirst();

    return row && { id: row.id, login: row.login, passwordHash: row.password_hash };
  }

  // Insert-and-catch instead of "SELECT, then INSERT": two players registering the same login at once
  // would both pass the SELECT. The UNIQUE index makes the check atomic.
  async create(login: string, passwordHash: string): Promise<number | null> {
    try {
      const result = await this.db
        .insertInto('accounts')
        .values({ login, password_hash: passwordHash })
        .executeTakeFirstOrThrow();
      return Number(result.insertId);
    } catch (err) {
      if (isDuplicateKeyError(err)) return null;
      throw err;
    }
  }

  async touchLastLogin(id: number): Promise<void> {
    await this.db.updateTable('accounts').set({ last_login_at: new Date() }).where('id', '=', id).execute();
  }
}
