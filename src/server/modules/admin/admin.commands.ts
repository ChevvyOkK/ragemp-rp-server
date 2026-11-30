import { MONEY_KINDS, type MoneyKind } from '../../../shared/character';

// Chat command arguments are client input like any remote event: plain strings split on spaces.
// Each parser either returns typed values or the usage line to show the admin.

export type Parsed<T> = { ok: true; value: T } | { ok: false; usage: string };

// Vehicles /veh may spawn. A whitelist, because mp.joaat() turns any string into some hash.
export const ADMIN_VEHICLES = [
  'faggio',
  'bati',
  'sanchez',
  'sultan',
  'buffalo',
  'baller',
  'adder',
  'police',
] as const;
export type AdminVehicle = (typeof ADMIN_VEHICLES)[number];

export const MAX_BAN_HOURS = 24 * 365;
export const MAX_JAIL_MINUTES = 12 * 60;
const MAX_REASON_LENGTH = 200;
// Slightly beyond the GTA V map in every direction.
const MAP_LIMIT = 10000;
const MIN_Z = -200;
const MAX_Z = 3000;

const INTEGER = /^\d{1,9}$/;
const COORDINATE = /^-?\d{1,5}(\.\d{1,3})?$/;

export type TpArgs =
  { kind: 'player'; playerId: number } | { kind: 'coords'; x: number; y: number; z: number };

export function parseTp(args: string[]): Parsed<TpArgs> {
  const usage = '/tp [id игрока] или /tp [x] [y] [z]';
  if (args.length === 1) {
    const playerId = parseInteger(args[0]);
    return playerId === null ? { ok: false, usage } : { ok: true, value: { kind: 'player', playerId } };
  }
  if (args.length === 3) {
    const x = parseCoordinate(args[0]);
    const y = parseCoordinate(args[1]);
    const z = parseCoordinate(args[2]);
    if (x !== null && y !== null && z !== null && isOnMap(x, y, z)) {
      return { ok: true, value: { kind: 'coords', x, y, z } };
    }
  }
  return { ok: false, usage };
}

function isOnMap(x: number, y: number, z: number): boolean {
  return Math.abs(x) <= MAP_LIMIT && Math.abs(y) <= MAP_LIMIT && z >= MIN_Z && z <= MAX_Z;
}

export function parseVeh(args: string[]): Parsed<AdminVehicle> {
  const model = args[0]?.toLowerCase();
  if (args.length === 1 && (ADMIN_VEHICLES as readonly string[]).includes(model ?? '')) {
    return { ok: true, value: model as AdminVehicle };
  }
  return { ok: false, usage: `/veh [модель]: ${ADMIN_VEHICLES.join(', ')}` };
}

export function parseGiveMoney(
  args: string[],
): Parsed<{ playerId: number; kind: MoneyKind; amount: number }> {
  const usage = '/givemoney [id игрока] [cash|bank] [сумма]';
  if (args.length !== 3) return { ok: false, usage };

  const playerId = parseInteger(args[0]);
  const kind = MONEY_KINDS.find((candidate) => candidate === args[1]);
  const amount = parseInteger(args[2]);
  if (playerId === null || kind === undefined || amount === null) return { ok: false, usage };
  // The amount range itself (> 0, cap) is a business rule, checked by AdminService.
  return { ok: true, value: { playerId, kind, amount } };
}

export function parseKick(args: string[]): Parsed<{ playerId: number; reason: string }> {
  const usage = '/kick [id игрока] [причина]';
  const playerId = parseInteger(args[0]);
  const reason = parseReason(args.slice(1));
  if (playerId === null || reason === null) return { ok: false, usage };
  return { ok: true, value: { playerId, reason } };
}

export function parseBan(args: string[]): Parsed<{ playerId: number; hours: number; reason: string }> {
  const usage = `/ban [id игрока] [часы, 0 = навсегда, до ${MAX_BAN_HOURS}] [причина]`;
  const playerId = parseInteger(args[0]);
  const hours = parseInteger(args[1]);
  const reason = parseReason(args.slice(2));
  if (playerId === null || hours === null || hours > MAX_BAN_HOURS || reason === null) {
    return { ok: false, usage };
  }
  return { ok: true, value: { playerId, hours, reason } };
}

export function parseJail(args: string[]): Parsed<{ playerId: number; minutes: number; reason: string }> {
  const usage = `/jail [id игрока] [минуты, 1–${MAX_JAIL_MINUTES}] [причина]`;
  const playerId = parseInteger(args[0]);
  const minutes = parseInteger(args[1]);
  const reason = parseReason(args.slice(2));
  if (playerId === null || minutes === null || minutes < 1 || minutes > MAX_JAIL_MINUTES || reason === null) {
    return { ok: false, usage };
  }
  return { ok: true, value: { playerId, minutes, reason } };
}

export function parseUnjail(args: string[]): Parsed<{ playerId: number }> {
  const playerId = args.length === 1 ? parseInteger(args[0]) : null;
  return playerId === null ? { ok: false, usage: '/unjail [id игрока]' } : { ok: true, value: { playerId } };
}

// Digits only: rejects "-1", "1e3", "0x10" and " 5" that Number() would happily accept.
function parseInteger(raw: string | undefined): number | null {
  return raw !== undefined && INTEGER.test(raw) ? Number(raw) : null;
}

function parseCoordinate(raw: string | undefined): number | null {
  return raw !== undefined && COORDINATE.test(raw) ? Number(raw) : null;
}

function parseReason(words: string[]): string | null {
  const reason = words.join(' ').trim();
  return reason.length > 0 && reason.length <= MAX_REASON_LENGTH ? reason : null;
}
