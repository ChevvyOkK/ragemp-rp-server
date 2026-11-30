import { describe, expect, it } from 'vitest';
import {
  MAX_BAN_HOURS,
  MAX_JAIL_MINUTES,
  parseBan,
  parseGiveMoney,
  parseJail,
  parseKick,
  parseTp,
  parseUnjail,
  parseVeh,
} from '../../../../src/server/modules/admin/admin.commands';

const words = (text: string) => text.split(' ').filter(Boolean);

describe('parseTp', () => {
  it('accepts a player id or three coordinates', () => {
    expect(parseTp(['12'])).toEqual({ ok: true, value: { kind: 'player', playerId: 12 } });
    expect(parseTp(words('-1037.5 -2738 20.25'))).toEqual({
      ok: true,
      value: { kind: 'coords', x: -1037.5, y: -2738, z: 20.25 },
    });
  });

  it.each(['', 'abc', '1 2', '1e3 0 0', '99999 0 0', '0 0 5000', '-5', 'NaN NaN NaN'])(
    'rejects "%s"',
    (text) => {
      expect(parseTp(words(text)).ok).toBe(false);
    },
  );
});

describe('parseVeh', () => {
  it('accepts whitelisted models in any case', () => {
    expect(parseVeh(['Sultan'])).toEqual({ ok: true, value: 'sultan' });
  });

  it.each(['rhino', 'lazer', '', 'sultan extra'])('rejects "%s"', (text) => {
    expect(parseVeh(words(text)).ok).toBe(false);
  });
});

describe('parseGiveMoney', () => {
  it('parses id, account and amount', () => {
    expect(parseGiveMoney(words('3 bank 5000'))).toEqual({
      ok: true,
      value: { playerId: 3, kind: 'bank', amount: 5000 },
    });
  });

  it.each(['3 wallet 100', '3 cash -100', '3 cash 1e6', '3 cash 0x10', 'x cash 100', '3 cash', '3 cash 1 2'])(
    'rejects "%s"',
    (text) => {
      expect(parseGiveMoney(words(text)).ok).toBe(false);
    },
  );
});

describe('parseKick and parseBan', () => {
  it('joins the rest of the words into the reason', () => {
    expect(parseKick(words('4 spam in chat'))).toEqual({
      ok: true,
      value: { playerId: 4, reason: 'spam in chat' },
    });
    expect(parseBan(words('4 0 speed hack'))).toEqual({
      ok: true,
      value: { playerId: 4, hours: 0, reason: 'speed hack' },
    });
  });

  it('requires a reason', () => {
    expect(parseKick(['4']).ok).toBe(false);
    expect(parseBan(['4', '24']).ok).toBe(false);
  });

  it('caps the ban length and the reason length', () => {
    expect(parseBan(['4', String(MAX_BAN_HOURS + 1), 'x']).ok).toBe(false);
    expect(parseKick(['4', 'x'.repeat(201)]).ok).toBe(false);
  });
});

describe('parseJail and parseUnjail', () => {
  it('parses id, minutes and reason', () => {
    expect(parseJail(words('4 30 non RP'))).toEqual({
      ok: true,
      value: { playerId: 4, minutes: 30, reason: 'non RP' },
    });
    expect(parseUnjail(['4'])).toEqual({ ok: true, value: { playerId: 4 } });
  });

  it.each(['4 0 x', `4 ${MAX_JAIL_MINUTES + 1} x`, '4 -5 x', '4 30', 'x 30 reason'])(
    'rejects "%s"',
    (text) => {
      expect(parseJail(words(text)).ok).toBe(false);
    },
  );

  it('rejects anything but a single id for unjail', () => {
    expect(parseUnjail([]).ok).toBe(false);
    expect(parseUnjail(['4', '5']).ok).toBe(false);
  });
});
