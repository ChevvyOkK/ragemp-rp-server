import { beforeEach, describe, expect, it } from 'vitest';
import type { Publisher } from '../../../../src/server/modules/bridge/bridge.connection';
import type { ToGameMessage } from '../../../../src/server/modules/bridge/bridge.messages';
import { BridgeService, type PlayerDirectory } from '../../../../src/server/modules/bridge/bridge.service';

const AT = '2026-12-01T10:00:00.000Z';
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const reply = (n = 1): ToGameMessage => ({
  id: idOf(n),
  type: 'report.reply',
  at: AT,
  payload: { reportId: 7, characterId: 3, adminName: 'Admin', text: 'Разберёмся' },
});

describe('BridgeService', () => {
  let kicked: Array<[number, string]>;
  let jailed: Array<[number, number, string]>;
  let unjailed: number[];
  let tags: Array<[number, string]>;
  let shown: string[];
  let published: Array<{ type: string; payload: unknown }>;
  let online: { characters: Set<number>; accounts: Set<number> };
  let brokerUp: boolean;
  let service: BridgeService;

  beforeEach(() => {
    kicked = [];
    jailed = [];
    unjailed = [];
    tags = [];
    shown = [];
    published = [];
    online = { characters: new Set([3]), accounts: new Set([5]) };
    brokerUp = true;

    const show = (isOnline: boolean, text: string): boolean => {
      if (isOnline) shown.push(text);
      return isOnline;
    };
    const players: PlayerDirectory = {
      notifyCharacter: (id, text) => show(online.characters.has(id), text),
      notifyAccount: (id, text) => show(online.accounts.has(id), text),
      kickAccount: (id, reason) => {
        if (online.accounts.has(id)) kicked.push([id, reason]);
        return online.accounts.has(id);
      },
      jailCharacter: (id, minutes, reason) => {
        if (online.characters.has(id)) jailed.push([id, minutes, reason]);
        return online.characters.has(id);
      },
      unjailCharacter: (id) => {
        if (online.characters.has(id)) unjailed.push(id);
        return online.characters.has(id);
      },
    };
    const publisher: Publisher = {
      publish: (type, payload) => {
        if (brokerUp) published.push({ type, payload });
        return Promise.resolve(brokerUp);
      },
    };
    const store = {
      setDiscordTag: (id: number, tag: string) => {
        tags.push([id, tag]);
        return Promise.resolve();
      },
    };
    service = new BridgeService(store, players, publisher);
  });

  it('shows a report reply to the online player', async () => {
    await service.handle(reply());
    expect(shown).toEqual(['[Репорт #7] Admin: Разберёмся']);
    expect(published).toEqual([]);
  });

  it('tells the bot when the player is offline', async () => {
    online.characters.clear();
    await service.handle(reply());
    expect(shown).toEqual([]);
    expect(published).toEqual([{ type: 'report.reply_undelivered', payload: { reportId: 7 } }]);
  });

  it('fails, and handles the retry from scratch, when the undelivered notice cannot be published', async () => {
    online.characters.clear();
    brokerUp = false;
    await expect(service.handle(reply())).rejects.toThrow('report.reply_undelivered');

    brokerUp = true;
    await service.handle(reply());
    expect(published).toHaveLength(1);
  });

  it('shows a redelivered reply only once', async () => {
    await service.handle(reply());
    await service.handle(reply());
    expect(shown).toHaveLength(1);
  });

  it('shows two different replies with the same text separately', async () => {
    await service.handle(reply(1));
    await service.handle(reply(2));
    expect(shown).toHaveLength(2);
  });

  it('forgets old ids so memory stays bounded', async () => {
    await service.handle(reply(1));
    for (let n = 2; n <= 600; n++) await service.handle(reply(n));
    await service.handle(reply(1));
    expect(shown).toHaveLength(601);
  });

  it('announces a closed report to the online player and ignores an offline one', async () => {
    const closed: ToGameMessage = {
      id: idOf(1),
      type: 'report.closed',
      at: AT,
      payload: { reportId: 7, characterId: 3, adminName: 'Admin' },
    };
    await service.handle(closed);
    expect(shown).toEqual(['Репорт #7 закрыт: Admin']);

    online.characters.clear();
    await service.handle({ ...closed, id: idOf(2) });
    expect(published).toEqual([]);
  });

  it('stores the Discord tag even when the player is offline, and again on redelivery', async () => {
    online.accounts.clear();
    const confirmed: ToGameMessage = {
      id: idOf(1),
      type: 'link.confirmed',
      at: AT,
      payload: { accountId: 5, discordTag: 'ivan' },
    };
    await service.handle(confirmed);
    await service.handle(confirmed);
    expect(tags).toEqual([
      [5, 'ivan'],
      [5, 'ivan'],
    ]);
    expect(shown).toEqual([]);
  });

  it('tells an online player that the account is linked', async () => {
    await service.handle({
      id: idOf(1),
      type: 'link.confirmed',
      at: AT,
      payload: { accountId: 5, discordTag: 'ivan' },
    });
    expect(shown).toEqual(['Аккаунт привязан к Discord: ivan']);
  });

  it('executes admin.kick, admin.ban, admin.jail, and admin.unjail idempotently', async () => {
    await service.handle({
      id: idOf(10),
      type: 'admin.kick',
      at: AT,
      payload: { accountId: 5, adminLogin: 'chief', reason: 'AFK' },
    });
    await service.handle({
      id: idOf(10),
      type: 'admin.kick',
      at: AT,
      payload: { accountId: 5, adminLogin: 'chief', reason: 'AFK' },
    });
    expect(kicked).toEqual([[5, 'Кик (chief): AFK']]);

    await service.handle({
      id: idOf(11),
      type: 'admin.ban',
      at: AT,
      payload: { accountId: 5, adminLogin: 'chief', reason: 'Cheats', expiresAt: null },
    });
    expect(kicked).toHaveLength(2);

    await service.handle({
      id: idOf(12),
      type: 'admin.jail',
      at: AT,
      payload: { accountId: 5, characterId: 3, adminLogin: 'mod', minutes: 15, reason: 'VDM' },
    });
    expect(jailed).toEqual([[3, 15, 'VDM']]);

    await service.handle({
      id: idOf(13),
      type: 'admin.unjail',
      at: AT,
      payload: { accountId: 5, characterId: 3, adminLogin: 'mod' },
    });
    expect(unjailed).toEqual([3]);
  });
});
