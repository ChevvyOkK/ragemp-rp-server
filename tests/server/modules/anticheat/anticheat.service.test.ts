import { beforeEach, describe, expect, it } from 'vitest';
import {
  AnticheatService,
  MAX_FOOT_SPEED,
  SPEED_STRIKES,
  TRUST_AFTER_SERVER_MOVE_MS,
  type Alert,
  type AnticheatStore,
  type Sample,
} from '../../../../src/server/modules/anticheat/anticheat.service';

class FakeAudit implements AnticheatStore {
  mismatches: Awaited<ReturnType<AnticheatStore['findLedgerMismatches']>> = [];
  spikes: Awaited<ReturnType<AnticheatStore['findIncomeSpikes']>> = [];
  readonly alerts: Alert[] = [];

  async recordAlert(alert: Alert) {
    this.alerts.push(alert);
  }

  async findLedgerMismatches() {
    return this.mismatches;
  }
  async findIncomeSpikes() {
    return this.spikes;
  }
}

const PLAYER = 1;
const at = (x: number, overrides: Partial<Sample> = {}): Sample => ({
  x,
  y: 0,
  z: 30,
  dimension: 0,
  inVehicle: false,
  health: 100,
  armour: 0,
  ...overrides,
});
const types = (violations: Array<{ type: string }>) => violations.map((violation) => violation.type);

describe('AnticheatService', () => {
  let now: number;
  let audit: FakeAudit;
  let anticheat: AnticheatService;

  beforeEach(() => {
    now = 0;
    audit = new FakeAudit();
    anticheat = new AnticheatService(audit, () => now);
  });

  // One sample per second, like the sampling tick.
  function walk(positions: Array<number | Sample>): string[][] {
    return positions.map((position) => {
      now += 1000;
      return types(anticheat.check(PLAYER, typeof position === 'number' ? at(position) : position));
    });
  }

  describe('movement', () => {
    it('lets a running player be', () => {
      expect(walk([0, 7, 14, 21, 28]).flat()).toEqual([]);
    });

    it('flags a jump of hundreds of metres in one second as a teleport', () => {
      expect(walk([0, 5, 900])).toEqual([[], [], ['teleport']]);
    });

    it('ignores a single fast sample, which is usually lag catching up', () => {
      expect(walk([0, 40, 45, 50]).flat()).toEqual([]);
    });

    it(`flags ${SPEED_STRIKES} fast samples in a row as a speedhack`, () => {
      const step = MAX_FOOT_SPEED * 3;
      expect(walk([0, step, step * 2, step * 3]).at(-1)).toEqual(['speedhack']);
    });

    it('allows car speeds in a vehicle', () => {
      const driving = [0, 60, 120, 180].map((x) => at(x, { inVehicle: true }));
      expect(walk(driving).flat()).toEqual([]);
    });

    it('does not judge the jump right after the server itself moved the player', () => {
      walk([0]);
      anticheat.trust(PLAYER);
      expect(walk([5000]).flat()).toEqual([]);
    });

    it('judges again once the trust window is over', () => {
      walk([0]);
      anticheat.trust(PLAYER);
      now += TRUST_AFTER_SERVER_MOVE_MS;
      expect(walk([5000]).flat()).toEqual(['teleport']);
    });

    it('starts over after a dimension change (login, spawn)', () => {
      expect(walk([0, at(3000, { dimension: 1000001 }), at(-1000, { dimension: 0 })]).flat()).toEqual([]);
    });

    it('starts over for a player who reconnected with the same id', () => {
      walk([0]);
      anticheat.forget(PLAYER);
      expect(walk([5000]).flat()).toEqual([]);
    });
  });

  describe('health', () => {
    it('kicks for health or armour above the maximum', () => {
      now += 1000;
      const [violation] = anticheat.check(PLAYER, at(0, { health: 200 }));
      expect(violation).toMatchObject({ type: 'health_overflow', kick: true });
      expect(types(anticheat.check(PLAYER, at(0, { armour: 150 })))).toEqual(['health_overflow']);
    });

    it('accepts full health and armour', () => {
      expect(walk([at(0, { health: 100, armour: 100 })]).flat()).toEqual([]);
    });
  });

  describe('economy audit', () => {
    it('reports a ledger mismatch once, not on every audit', async () => {
      audit.mismatches = [{ characterId: 5, kind: 'cash', balance: 999999, ledger: 500 }];

      expect(types(await anticheat.auditEconomy())).toEqual(['ledger_mismatch']);
      expect(await anticheat.auditEconomy()).toEqual([]);
    });

    it('reports the same character again if the mismatch changes', async () => {
      audit.mismatches = [{ characterId: 5, kind: 'cash', balance: 999999, ledger: 500 }];
      await anticheat.auditEconomy();
      audit.mismatches = [{ characterId: 5, kind: 'cash', balance: 1999999, ledger: 500 }];

      expect(types(await anticheat.auditEconomy())).toEqual(['ledger_mismatch']);
    });

    it('reports an income spike once per hour', async () => {
      audit.spikes = [{ characterId: 7, income: 250000 }];

      expect(types(await anticheat.auditEconomy())).toEqual(['income_spike']);
      expect(await anticheat.auditEconomy()).toEqual([]);
      now += 3600 * 1000;
      expect(types(await anticheat.auditEconomy())).toEqual(['income_spike']);
    });
  });
});
