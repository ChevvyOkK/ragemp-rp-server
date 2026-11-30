import { beforeEach, describe, expect, it } from 'vitest';
import {
  AdminService,
  type AdminStore,
  type AuditEntry,
  type NewBan,
  type NewSentence,
  type Target,
} from '../../../../src/server/modules/admin/admin.service';
import type { Session } from '../../../../src/server/modules/auth/auth.service';
import type { Balance } from '../../../../src/server/modules/character/character.service';
import type { MoneyKind } from '../../../../src/shared/character';

class FakeStore implements AdminStore {
  readonly audits: AuditEntry[] = [];
  readonly bans: NewBan[] = [];

  async audit(entry: AuditEntry) {
    this.audits.push(entry);
  }

  async giveMoney(entry: AuditEntry, _characterId: number, kind: MoneyKind, amount: number) {
    this.audits.push(entry);
    return { cash: kind === 'cash' ? amount : 0, bank: kind === 'bank' ? amount : 0 };
  }

  async ban(entry: AuditEntry, ban: NewBan) {
    this.audits.push(entry);
    this.bans.push(ban);
  }

  readonly jailed = new Set<number>();

  async jail(entry: AuditEntry, sentence: NewSentence) {
    this.audits.push(entry);
    this.jailed.add(sentence.characterId);
    return {
      id: 1,
      characterId: sentence.characterId,
      remainingSeconds: sentence.minutes * 60,
      reason: sentence.reason,
    };
  }

  async unjail(entry: AuditEntry, characterId: number) {
    if (!this.jailed.delete(characterId)) return false;
    this.audits.push(entry);
    return true;
  }
}

const NOW = new Date('2026-11-23T12:00:00Z');
const admin = (adminLevel: number, accountId = 1): Session => ({ accountId, login: 'admin', adminLevel });
const player: Target & { accountId: number; characterId: number } = {
  accountId: 50,
  adminLevel: 0,
  name: 'John Smith',
  characterId: 500,
};

describe('AdminService', () => {
  let store: FakeStore;
  let applied: Array<{ characterId: number; balance: Balance }>;
  let service: AdminService;

  beforeEach(() => {
    store = new FakeStore();
    applied = [];
    service = new AdminService(
      store,
      { applyBalance: (characterId, balance) => applied.push({ characterId, balance }) },
      () => NOW,
    );
  });

  it.each([
    [0, 'tp', false],
    [1, 'tp', true],
    [1, 'kick', true],
    [1, 'veh', false],
    [2, 'ban', true],
    [2, 'givemoney', false],
    [3, 'givemoney', true],
  ] as const)('level %i can use /%s: %s', (level, command, allowed) => {
    expect(service.can(admin(level), command)).toBe(allowed);
  });

  it('refuses a command below the required level and writes nothing', async () => {
    expect(await service.giveMoney(admin(2), player, 'cash', 100)).toEqual({
      ok: false,
      error: 'no_permission',
    });
    expect(await service.ban(admin(1), player, 1, 'x')).toEqual({ ok: false, error: 'no_permission' });
    expect(store.audits).toEqual([]);
  });

  it('does not let an admin kick or ban a peer or a higher admin', async () => {
    const peer: Target & { accountId: number } = { accountId: 2, adminLevel: 2, name: 'Peer' };
    expect(await service.kick(admin(2), peer, 'x')).toEqual({ ok: false, error: 'target_protected' });
    expect(await service.ban(admin(2), { ...peer, adminLevel: 3 }, 1, 'x')).toEqual({
      ok: false,
      error: 'target_protected',
    });
  });

  it('lets an admin act on themselves', () => {
    expect(service.canTarget(admin(1, 7), { accountId: 7, adminLevel: 1, name: 'me' })).toBe(true);
  });

  it('allows kicking a player who has not logged in yet', async () => {
    expect((await service.kick(admin(1), { accountId: null, adminLevel: 0, name: 'Guest' }, 'spam')).ok).toBe(
      true,
    );
  });

  it('audits a kick with who, whom and why', async () => {
    await service.kick(admin(1), player, 'flood');
    expect(store.audits).toEqual([
      {
        adminAccountId: 1,
        action: 'kick',
        targetAccountId: 50,
        details: { name: 'John Smith', reason: 'flood' },
      },
    ]);
  });

  it('computes the ban end from the hours, 0 meaning permanent', async () => {
    await service.ban(admin(2), player, 24, 'cheating');
    await service.ban(admin(2), player, 0, 'cheating');

    expect(store.bans).toEqual([
      { accountId: 50, reason: 'cheating', expiresAt: new Date('2026-11-24T12:00:00Z') },
      { accountId: 50, reason: 'cheating', expiresAt: null },
    ]);
  });

  it('gives money with an audit entry and refreshes the target HUD cache', async () => {
    const result = await service.giveMoney(admin(3), player, 'bank', 1000);

    expect(result).toEqual({ ok: true, value: { cash: 0, bank: 1000 } });
    expect(store.audits[0]).toMatchObject({ action: 'givemoney', targetAccountId: 50 });
    expect(applied).toEqual([{ characterId: 500, balance: { cash: 0, bank: 1000 } }]);
  });

  it.each([0, -5, 1.5, 10_000_000])('refuses to give %s', async (amount) => {
    expect(await service.giveMoney(admin(3), player, 'cash', amount)).toEqual({
      ok: false,
      error: 'invalid_amount',
    });
    expect(store.audits).toEqual([]);
  });

  it('jails for minutes turned into seconds, with an audit entry', async () => {
    const result = await service.jail(admin(1), player, 15, 'DM');

    expect(result).toEqual({
      ok: true,
      value: { id: 1, characterId: 500, remainingSeconds: 900, reason: 'DM' },
    });
    expect(store.audits[0]).toMatchObject({ action: 'jail', targetAccountId: 50, details: { minutes: 15 } });
  });

  it('does not let a moderator jail an equal or higher admin', async () => {
    const peer = { ...player, adminLevel: 1 };
    expect(await service.jail(admin(1), peer, 15, 'DM')).toEqual({ ok: false, error: 'target_protected' });
  });

  it('unjails only a jailed player, auditing it', async () => {
    expect(await service.unjail(admin(1), player)).toEqual({ ok: false, error: 'not_jailed' });
    await service.jail(admin(1), player, 15, 'DM');
    expect(await service.unjail(admin(1), player)).toEqual({ ok: true, value: undefined });
    expect(store.audits.map((audit) => audit.action)).toEqual(['jail', 'unjail']);
  });
});

describe('AdminService action listener', () => {
  it('is told about an action once it is audited, and not about a refused one', async () => {
    const heard: Array<{ login: string; action: string }> = [];
    const store = new FakeStore();
    const service = new AdminService(
      store,
      { applyBalance: () => undefined },
      () => NOW,
      (who, entry) => heard.push({ login: who.login, action: entry.action }),
    );

    await service.kick(admin(0), player, 'no rights');
    await service.kick(admin(1), player, 'afk');
    await service.unjail(admin(1), player);

    expect(heard).toEqual([{ login: 'admin', action: 'kick' }]);
  });
});
