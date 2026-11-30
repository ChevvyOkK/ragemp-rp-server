import type { MoneyReason } from '../../../shared/bank';
import type { MoneyKind } from '../../../shared/character';
import {
  ARRIVE_RADIUS,
  COURIER_DEPOT,
  DEPOT_RADIUS,
  distance2d,
  type JobErrorCode,
  type Point,
} from '../../../shared/jobs';
import type { Balance } from '../character/character.service';

// Implemented by CharacterService.
export interface Payroll {
  addMoney(characterId: number, kind: MoneyKind, amount: number, reason: MoneyReason): Promise<Balance>;
}

// Approximate street-level addresses. Server-only: the client learns one point at a time, so a
// modified client can't see or skip ahead through the route.
export const DELIVERY_POINTS: Point[] = [
  { x: 195.2, y: -933.8, z: 30.7 }, // Legion Square
  { x: 428.0, y: -981.0, z: 30.7 }, // Mission Row
  { x: 298.0, y: -584.0, z: 43.3 }, // Pillbox Hill
  { x: -365.0, y: -131.0, z: 38.7 }, // Burton
  { x: -598.0, y: -929.0, z: 23.9 }, // Little Seoul
  { x: -80.0, y: -1830.0, z: 26.9 }, // Grove Street
  { x: -1604.0, y: -1045.0, z: 13.0 }, // Del Perro Pier
  { x: -1388.0, y: -585.0, z: 30.2 }, // Del Perro
];

export const ROUTE_LENGTH = 3;
export const PAY_PER_STOP = 150;
export const PAY_PER_KM = 400;
// Well above what the job scooter can do. Legs are measured in a straight line and roads are always
// longer, so an honest player never gets near this; arriving faster means a teleport.
export const MAX_SPEED_MPS = 40;

interface Order {
  characterId: number;
  route: Point[];
  /** Index of the point the player is heading to. */
  next: number;
  legStartedAt: number;
  payout: number;
}

type Fail = { ok: false; error: JobErrorCode };
export type NextPoint = { ok: true; status: 'next'; point: Point; index: number; total: number };
export type StartResult = NextPoint | Fail;
export type ArriveResult =
  NextPoint | { ok: true; status: 'finished'; payout: number; balance: Balance } | Fail;

const fail = (error: JobErrorCode): Fail => ({ ok: false, error });

export class CourierService {
  // Keyed by player id. In memory: an order lives no longer than the connection.
  private readonly orders = new Map<number, Order>();

  constructor(
    private readonly payroll: Payroll,
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
  ) {}

  isWorking(playerId: number): boolean {
    return this.orders.has(playerId);
  }

  start(playerId: number, characterId: number, position: Point): StartResult {
    if (this.orders.has(playerId)) return fail('already_working');
    if (distance2d(position, COURIER_DEPOT) > DEPOT_RADIUS) return fail('not_at_depot');

    const order: Order = {
      characterId,
      route: this.pickRoute(),
      next: 0,
      legStartedAt: this.now(),
      payout: 0,
    };
    this.orders.set(playerId, order);
    return nextPoint(order);
  }

  // `position` is the server's view of the player; the client only says "I'm here".
  async arrive(playerId: number, position: Point): Promise<ArriveResult> {
    const order = this.orders.get(playerId);
    if (!order) return fail('not_working');

    const target = order.route[order.next]!;
    if (distance2d(position, target) > ARRIVE_RADIUS) return fail('not_at_point');

    const from = order.next === 0 ? COURIER_DEPOT : order.route[order.next - 1]!;
    const legMeters = distance2d(from, target);
    if (this.now() - order.legStartedAt < minLegTimeMs(legMeters)) {
      this.orders.delete(playerId);
      return fail('too_fast');
    }

    order.payout += legPay(legMeters);
    order.next++;
    order.legStartedAt = this.now();
    if (order.next < order.route.length) return nextPoint(order);

    // Removed before the await: a second "arrived" sent while the payment is in flight finds no order
    // instead of being paid again.
    this.orders.delete(playerId);
    const balance = await this.payroll.addMoney(order.characterId, 'cash', order.payout, 'job_courier');
    return { ok: true, status: 'finished', payout: order.payout, balance };
  }

  /** Returns false when there was no order to cancel. */
  cancel(playerId: number): boolean {
    return this.orders.delete(playerId);
  }

  // Fisher-Yates shuffle of a copy, then the first ROUTE_LENGTH points: no address repeats in a route.
  private pickRoute(): Point[] {
    const points = [...DELIVERY_POINTS];
    for (let i = points.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [points[i], points[j]] = [points[j]!, points[i]!];
    }
    return points.slice(0, ROUTE_LENGTH);
  }
}

function nextPoint(order: Order): NextPoint {
  return {
    ok: true,
    status: 'next',
    point: order.route[order.next]!,
    index: order.next + 1,
    total: order.route.length,
  };
}

export function minLegTimeMs(meters: number): number {
  return (meters / MAX_SPEED_MPS) * 1000;
}

export function legPay(meters: number): number {
  return Math.round(PAY_PER_STOP + (meters / 1000) * PAY_PER_KM);
}
