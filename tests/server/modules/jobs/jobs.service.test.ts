import { beforeEach, describe, expect, it } from 'vitest';
import {
  CourierService,
  legPay,
  minLegTimeMs,
  ROUTE_LENGTH,
  type ArriveResult,
  type Payroll,
  type StartResult,
} from '../../../../src/server/modules/jobs/jobs.service';
import type { MoneyKind } from '../../../../src/shared/character';
import { COURIER_DEPOT, distance2d, type Point } from '../../../../src/shared/jobs';

class FakePayroll implements Payroll {
  readonly payments: Array<{ characterId: number; kind: MoneyKind; amount: number }> = [];

  async addMoney(characterId: number, kind: MoneyKind, amount: number) {
    // A real payment is a database round trip; the delay lets concurrent calls overlap.
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.payments.push({ characterId, kind, amount });
    return { cash: amount, bank: 0 };
  }
}

const PLAYER = 1;
const CHARACTER = 42;

function pointOf(result: StartResult | ArriveResult): Point {
  if (!result.ok || result.status !== 'next')
    throw new Error(`Expected a next point, got ${JSON.stringify(result)}`);
  return result.point;
}

describe('CourierService', () => {
  let now: number;
  let payroll: FakePayroll;
  let courier: CourierService;

  beforeEach(() => {
    now = 0;
    payroll = new FakePayroll();
    courier = new CourierService(payroll, () => now);
  });

  // Walks to each point at a plausible speed and returns the visited route.
  async function driveRoute(): Promise<{ route: Point[]; last: ArriveResult }> {
    const route = [pointOf(courier.start(PLAYER, CHARACTER, COURIER_DEPOT))];
    let from = COURIER_DEPOT;
    for (;;) {
      const target = route[route.length - 1]!;
      now += minLegTimeMs(distance2d(from, target)) * 2;
      const result = await courier.arrive(PLAYER, target);
      if (!result.ok || result.status === 'finished') return { route, last: result };
      from = target;
      route.push(result.point);
    }
  }

  describe('start', () => {
    it('gives the first of ROUTE_LENGTH points to a player at the depot', () => {
      expect(courier.start(PLAYER, CHARACTER, COURIER_DEPOT)).toMatchObject({
        ok: true,
        status: 'next',
        index: 1,
        total: ROUTE_LENGTH,
      });
      expect(courier.isWorking(PLAYER)).toBe(true);
    });

    it('refuses a player away from the depot', () => {
      const away = { ...COURIER_DEPOT, x: COURIER_DEPOT.x + 50 };
      expect(courier.start(PLAYER, CHARACTER, away)).toEqual({ ok: false, error: 'not_at_depot' });
    });

    it('refuses a second order while one is active', () => {
      courier.start(PLAYER, CHARACTER, COURIER_DEPOT);
      expect(courier.start(PLAYER, CHARACTER, COURIER_DEPOT)).toEqual({
        ok: false,
        error: 'already_working',
      });
    });
  });

  describe('arrive', () => {
    it('refuses a player without an order', async () => {
      expect(await courier.arrive(PLAYER, COURIER_DEPOT)).toEqual({ ok: false, error: 'not_working' });
    });

    it('refuses a player who is not at the point, keeping the order', async () => {
      courier.start(PLAYER, CHARACTER, COURIER_DEPOT);
      now += 600000;

      expect(await courier.arrive(PLAYER, COURIER_DEPOT)).toEqual({ ok: false, error: 'not_at_point' });
      expect(courier.isWorking(PLAYER)).toBe(true);
    });

    it('cancels the order without pay when a leg is covered faster than any vehicle can', async () => {
      const first = pointOf(courier.start(PLAYER, CHARACTER, COURIER_DEPOT));
      now += minLegTimeMs(distance2d(COURIER_DEPOT, first)) / 2;

      expect(await courier.arrive(PLAYER, first)).toEqual({ ok: false, error: 'too_fast' });
      expect(courier.isWorking(PLAYER)).toBe(false);
      expect(payroll.payments).toEqual([]);
    });

    it('pays once, to cash, the sum computed from the route legs', async () => {
      const { route, last } = await driveRoute();

      const legs = [COURIER_DEPOT, ...route].slice(0, -1).map((from, i) => distance2d(from, route[i]!));
      const expected = legs.reduce((sum, meters) => sum + legPay(meters), 0);

      expect(route).toHaveLength(ROUTE_LENGTH);
      expect(last).toMatchObject({ ok: true, status: 'finished', payout: expected });
      expect(payroll.payments).toEqual([{ characterId: CHARACTER, kind: 'cash', amount: expected }]);
      expect(courier.isWorking(PLAYER)).toBe(false);
    });

    it('pays only once when "arrived" for the last point is sent twice at the same time', async () => {
      let point = pointOf(courier.start(PLAYER, CHARACTER, COURIER_DEPOT));
      for (let i = 1; i < ROUTE_LENGTH; i++) {
        now += 600000;
        point = pointOf(await courier.arrive(PLAYER, point));
      }
      now += 600000;

      const results = await Promise.all([courier.arrive(PLAYER, point), courier.arrive(PLAYER, point)]);

      expect(results.map((result) => (result.ok ? result.status : result.error))).toEqual([
        'finished',
        'not_working',
      ]);
      expect(payroll.payments).toHaveLength(1);
    });
  });

  it('never repeats an address within one route', async () => {
    for (let i = 0; i < 20; i++) {
      const service = new CourierService(payroll, () => now);
      const route: Point[] = [pointOf(service.start(PLAYER, CHARACTER, COURIER_DEPOT))];
      for (let leg = 1; leg < ROUTE_LENGTH; leg++) {
        now += 600000;
        route.push(pointOf(await service.arrive(PLAYER, route[leg - 1]!)));
      }
      expect(new Set(route.map((point) => `${point.x},${point.y}`)).size).toBe(ROUTE_LENGTH);
    }
  });

  it('cancel ends the order', () => {
    courier.start(PLAYER, CHARACTER, COURIER_DEPOT);
    expect(courier.cancel(PLAYER)).toBe(true);
    expect(courier.cancel(PLAYER)).toBe(false);
  });
});
