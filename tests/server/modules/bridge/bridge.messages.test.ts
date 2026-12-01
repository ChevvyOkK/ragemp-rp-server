import { describe, expect, it } from 'vitest';
import {
  adminActionPayload,
  alertPayload,
  createMessage,
  linkCode,
  linkPayload,
  newMessageId,
  parseReportText,
  parseToGame,
} from '../../../../src/server/modules/bridge/bridge.messages';

const ID = '3f2a9c1e-5b7d-4e8a-9c3b-1a2b3c4d5e6f';
const AT = '2026-12-01T10:00:00.000Z';

const reply = { reportId: 7, characterId: 3, adminName: 'Admin', text: 'Разберёмся' };

describe('createMessage', () => {
  it('wraps the payload in the contract envelope', () => {
    expect(createMessage('report.reply_undelivered', { reportId: 7 }, ID, new Date(AT))).toEqual({
      id: ID,
      type: 'report.reply_undelivered',
      at: AT,
      payload: { reportId: 7 },
    });
  });
});

describe('newMessageId', () => {
  it('formats a version 4 uuid', () => {
    expect(newMessageId(Buffer.alloc(16, 0xff))).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(newMessageId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('payload builders', () => {
  it('truncates names and alert types to the contract limits', () => {
    const payload = alertPayload({
      type: 'x'.repeat(40),
      playerName: 'n'.repeat(80),
      characterId: null,
      details: { a: 1 },
    });
    expect(payload.alertType).toHaveLength(32);
    expect(payload.playerName).toHaveLength(64);
    expect(payload.characterId).toBeNull();
  });

  it('takes the admin target from details.name, or details.to for /tp', () => {
    expect(adminActionPayload('root', { action: 'kick', details: { name: 'Ivan', reason: 'x' } })).toEqual({
      adminLogin: 'root',
      action: 'kick',
      targetName: 'Ivan',
      details: { name: 'Ivan', reason: 'x' },
    });
    expect(adminActionPayload('root', { action: 'tp', details: { to: 'Petr' } }).targetName).toBe('Petr');
    expect(adminActionPayload('root', { action: 'veh', details: { model: 'faggio' } }).targetName).toBeNull();
  });

  it('builds a link request that expires in ten minutes', () => {
    expect(linkPayload('042917', { accountId: 5, login: 'ivan' }, new Date(AT))).toEqual({
      code: '042917',
      accountId: 5,
      login: 'ivan',
      expiresAt: '2026-12-01T10:10:00.000Z',
    });
  });

  it.each([
    [0, '000000'],
    [42, '000042'],
    [1234567, '234567'],
    [4294967295, '967295'],
  ])('turns random %i into the six digit code %s', (random, code) => {
    expect(linkCode(random)).toBe(code);
  });
});

describe('parseReportText', () => {
  it('trims and accepts 1 to 500 characters', () => {
    expect(parseReportText('  help  ')).toBe('help');
    expect(parseReportText('a'.repeat(500))).toHaveLength(500);
  });

  it.each(['', '   ', 'a'.repeat(501)])('rejects "%s"', (text) => {
    expect(parseReportText(text)).toBeUndefined();
  });
});

describe('parseToGame', () => {
  const envelope = (type: string, payload: unknown) => ({ id: ID, type, at: AT, payload });

  it('accepts every game-direction message', () => {
    const messages = [
      envelope('report.reply', reply),
      envelope('report.closed', { reportId: 7, characterId: 3, adminName: 'Admin' }),
      envelope('link.confirmed', { accountId: 5, discordTag: 'ivan#0001' }),
      envelope('admin.kick', { accountId: 5, adminLogin: 'chief', reason: 'AFK' }),
      envelope('admin.ban', { accountId: 5, adminLogin: 'chief', reason: 'Cheats', expiresAt: null }),
      envelope('admin.jail', {
        accountId: 5,
        characterId: 3,
        adminLogin: 'mod',
        minutes: 30,
        reason: 'DM',
      }),
      envelope('admin.unjail', { accountId: 5, characterId: 3, adminLogin: 'mod' }),
    ];
    for (const message of messages) expect(parseToGame(message)).toEqual(message);
  });

  it.each([
    ['not an object', 'text'],
    ['null', null],
    ['unknown type', envelope('report.created', reply)],
    ['bad id', { ...envelope('report.reply', reply), id: 'abc' }],
    ['bad date', { ...envelope('report.reply', reply), at: 'yesterday' }],
    ['missing payload field', envelope('report.reply', { ...reply, text: undefined })],
    ['empty text', envelope('report.reply', { ...reply, text: '' })],
    ['text over 500', envelope('report.reply', { ...reply, text: 'a'.repeat(501) })],
    ['report id as string', envelope('report.reply', { ...reply, reportId: '7' })],
    ['zero character id', envelope('report.reply', { ...reply, characterId: 0 })],
    ['unexpected payload key', envelope('report.reply', { ...reply, extra: 1 })],
  ])('rejects %s', (_label, value) => {
    expect(parseToGame(value)).toBeUndefined();
  });
});
