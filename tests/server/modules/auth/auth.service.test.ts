import { beforeEach, describe, expect, it } from 'vitest';
import { createBcryptHasher } from '../../../../src/server/modules/auth/auth.password';
import {
  AuthService,
  type AccountRecord,
  type AccountStore,
  type ActiveBan,
  type LoginAttempts,
} from '../../../../src/server/modules/auth/auth.service';

// Mirrors the case-insensitive UNIQUE index on accounts.login.
class InMemoryAccounts implements AccountStore {
  readonly rows: AccountRecord[] = [];
  readonly bans = new Map<number, ActiveBan>();

  async findByLogin(login: string) {
    return this.rows.find((row) => row.login.toLowerCase() === login.toLowerCase());
  }

  async create(login: string, passwordHash: string) {
    if (await this.findByLogin(login)) return null;
    const id = this.rows.length + 1;
    this.rows.push({ id, login, passwordHash, adminLevel: 0 });
    return id;
  }

  async touchLastLogin() {}

  async findActiveBan(accountId: number) {
    return this.bans.get(accountId);
  }
}

class FakeAttempts implements LoginAttempts {
  failures = 0;
  lockedForSec = 0;

  async retryAfter() {
    return this.lockedForSec;
  }
  async registerFailure() {
    this.failures++;
  }
  async reset() {
    this.failures = 0;
  }
}

const IP = '10.0.0.1';
const PASSWORD = 'correct-horse';
// Cost 4 keeps the suite fast; production uses 10.
const hasher = createBcryptHasher(4);

describe('AuthService', () => {
  let accounts: InMemoryAccounts;
  let attempts: FakeAttempts;
  let auth: AuthService;

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    attempts = new FakeAttempts();
    auth = new AuthService(accounts, attempts, hasher);
  });

  async function registerAs(playerId: number, login = 'Player_One') {
    const result = await auth.register(playerId, { login, password: PASSWORD });
    auth.logout(playerId);
    return result;
  }

  describe('register', () => {
    it('creates an account and opens a session', async () => {
      const result = await auth.register(1, { login: 'Player_One', password: PASSWORD });

      expect(result).toEqual({ ok: true, session: { accountId: 1, login: 'Player_One', adminLevel: 0 } });
      expect(auth.getSession(1)).toEqual({ accountId: 1, login: 'Player_One', adminLevel: 0 });
    });

    it('stores a hash, never the password itself', async () => {
      await registerAs(1);
      const stored = await accounts.findByLogin('Player_One');

      expect(stored?.passwordHash).not.toContain(PASSWORD);
      expect(await hasher.verify(PASSWORD, stored?.passwordHash ?? '')).toBe(true);
    });

    it.each(['ab', 'a'.repeat(21), 'has space', 'кириллица', "x' OR 1=1"])(
      'rejects login %j',
      async (login) => {
        expect(await auth.register(1, { login, password: PASSWORD })).toEqual({
          ok: false,
          error: 'invalid_login',
        });
      },
    );

    it('rejects a short password and one longer than 72 bytes', async () => {
      const tooShort = await auth.register(1, { login: 'Player_One', password: '1234567' });
      // 37 Cyrillic letters = 74 bytes in UTF-8, although only 37 characters.
      const tooLong = await auth.register(1, { login: 'Player_One', password: 'я'.repeat(37) });

      expect(tooShort).toEqual({ ok: false, error: 'invalid_password' });
      expect(tooLong).toEqual({ ok: false, error: 'invalid_password' });
    });

    it('rejects a taken login regardless of case', async () => {
      await registerAs(1, 'Player_One');
      expect(await auth.register(2, { login: 'player_one', password: PASSWORD })).toEqual({
        ok: false,
        error: 'login_taken',
      });
    });
  });

  describe('login', () => {
    beforeEach(async () => {
      await registerAs(1);
    });

    it('opens a session with the stored login spelling', async () => {
      const result = await auth.login(2, IP, { login: 'player_one', password: PASSWORD });
      expect(result).toEqual({ ok: true, session: { accountId: 1, login: 'Player_One', adminLevel: 0 } });
    });

    it('gives the same error for a wrong password and an unknown login', async () => {
      const wrongPassword = await auth.login(2, IP, { login: 'Player_One', password: 'wrong-password' });
      const unknownLogin = await auth.login(2, IP, { login: 'Nobody', password: PASSWORD });

      expect(wrongPassword).toEqual({ ok: false, error: 'wrong_credentials' });
      expect(unknownLogin).toEqual({ ok: false, error: 'wrong_credentials' });
      expect(attempts.failures).toBe(2);
    });

    it('refuses while locked out, even with the right password', async () => {
      attempts.lockedForSec = 600;
      expect(await auth.login(2, IP, { login: 'Player_One', password: PASSWORD })).toEqual({
        ok: false,
        error: 'too_many_attempts',
        retryAfterSec: 600,
      });
    });

    it('resets the failure counter after a successful login', async () => {
      await auth.login(2, IP, { login: 'Player_One', password: 'wrong-password' });
      await auth.login(2, IP, { login: 'Player_One', password: PASSWORD });
      expect(attempts.failures).toBe(0);
    });

    it('refuses a second login of an already authenticated player', async () => {
      await auth.login(2, IP, { login: 'Player_One', password: PASSWORD });
      expect(await auth.login(2, IP, { login: 'Player_One', password: PASSWORD })).toEqual({
        ok: false,
        error: 'already_authenticated',
      });
    });

    it('refuses an account that is already online on another player', async () => {
      await auth.login(2, IP, { login: 'Player_One', password: PASSWORD });
      expect(await auth.login(3, IP, { login: 'Player_One', password: PASSWORD })).toEqual({
        ok: false,
        error: 'already_online',
      });
    });

    it('frees the account on logout', async () => {
      await auth.login(2, IP, { login: 'Player_One', password: PASSWORD });
      auth.logout(2);
      expect((await auth.login(3, IP, { login: 'Player_One', password: PASSWORD })).ok).toBe(true);
    });

    it('carries the admin level from the database into the session', async () => {
      accounts.rows[0]!.adminLevel = 3;
      await auth.login(2, IP, { login: 'Player_One', password: PASSWORD });
      expect(auth.getSession(2)?.adminLevel).toBe(3);
    });

    it('refuses a banned account and tells why and until when', async () => {
      const ban = { reason: 'cheating', expiresAt: new Date('2030-01-01T00:00:00Z') };
      accounts.bans.set(1, ban);

      expect(await auth.login(2, IP, { login: 'Player_One', password: PASSWORD })).toEqual({
        ok: false,
        error: 'banned',
        ban,
      });
      expect(auth.getSession(2)).toBeUndefined();
    });

    it('reveals a ban only to someone who knows the password', async () => {
      accounts.bans.set(1, { reason: 'cheating', expiresAt: null });
      expect(await auth.login(2, IP, { login: 'Player_One', password: 'wrong-password' })).toEqual({
        ok: false,
        error: 'wrong_credentials',
      });
    });
  });

  describe('concurrency', () => {
    beforeEach(async () => {
      await registerAs(1);
    });

    it('processes one request per player at a time (double click)', async () => {
      const results = await Promise.all([
        auth.login(2, IP, { login: 'Player_One', password: PASSWORD }),
        auth.login(2, IP, { login: 'Player_One', password: PASSWORD }),
      ]);

      expect(results.map((result) => (result.ok ? 'ok' : result.error))).toEqual(['ok', 'busy']);
    });

    it('lets only one of two players into the same account when both log in at once', async () => {
      const results = await Promise.all([
        auth.login(2, IP, { login: 'Player_One', password: PASSWORD }),
        auth.login(3, IP, { login: 'Player_One', password: PASSWORD }),
      ]);

      const outcomes = results.map((result) => (result.ok ? 'ok' : result.error)).sort();
      expect(outcomes).toEqual(['already_online', 'ok']);
    });
  });
});
