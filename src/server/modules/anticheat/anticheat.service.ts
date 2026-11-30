import { distance2d } from '../../../shared/jobs';

// What the server sees of a player once per sampling tick. Position and health are synced from the
// client, so these checks look for values no honest client can produce.
export interface Sample {
  x: number;
  y: number;
  z: number;
  dimension: number;
  inVehicle: boolean;
  health: number;
  armour: number;
}

export type ViolationType = 'teleport' | 'speedhack' | 'health_overflow' | 'ledger_mismatch' | 'income_spike';

export interface Violation {
  type: ViolationType;
  /** Kick right away: only for values that are impossible without a cheat. */
  kick: boolean;
  details: Record<string, unknown>;
}

export interface Alert {
  characterId: number | null;
  playerName: string;
  type: ViolationType;
  details: Record<string, unknown>;
}

// Implemented by AnticheatRepository.
export interface AnticheatStore {
  recordAlert(alert: Alert): Promise<void>;
  /** Characters whose balance differs from the sum of their ledger rows. */
  findLedgerMismatches(): Promise<
    Array<{ characterId: number; kind: 'cash' | 'bank'; balance: number; ledger: number }>
  >;
  /** Characters who received more than `threshold` from outside (jobs, admins, transfers) since `since`. */
  findIncomeSpikes(since: Date, threshold: number): Promise<Array<{ characterId: number; income: number }>>;
}

// Sprinting is ~7 m/s; the margin covers ragdolls, slopes and position sync jitter.
export const MAX_FOOT_SPEED = 15;
// The fastest cars /veh can spawn stay well below this.
export const MAX_VEHICLE_SPEED = 90;
// More than this in one tick is not driving, whatever the vehicle.
export const TELEPORT_DISTANCE = 150;
// A single fast sample is often lag catching up; a cheat stays fast.
export const SPEED_STRIKES = 3;
export const MAX_HEALTH = 100;
export const MAX_ARMOUR = 100;
export const INCOME_SPIKE_PER_HOUR = 100000;
/** After the server itself moves a player, their next samples are not judged for this long. */
export const TRUST_AFTER_SERVER_MOVE_MS = 3000;

interface PlayerTrack {
  last: Sample & { at: number };
  speedStrikes: number;
  trustedUntil: number;
}

export class AnticheatService {
  // Keyed by player id; dropped on quit.
  private readonly tracks = new Map<number, PlayerTrack>();
  // Economy findings already reported, so a standing problem doesn't raise an alert every audit.
  private readonly reported = new Set<string>();

  constructor(
    private readonly store: AnticheatStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Called wherever the server itself moves a player (admin teleport): that jump is legitimate. */
  trust(playerId: number): void {
    const track = this.tracks.get(playerId);
    if (track) track.trustedUntil = this.now() + TRUST_AFTER_SERVER_MOVE_MS;
  }

  forget(playerId: number): void {
    this.tracks.delete(playerId);
  }

  check(playerId: number, sample: Sample): Violation[] {
    const at = this.now();
    const violations: Violation[] = [];

    if (sample.health > MAX_HEALTH || sample.armour > MAX_ARMOUR) {
      violations.push({
        type: 'health_overflow',
        kick: true,
        details: { health: sample.health, armour: sample.armour },
      });
    }

    const track = this.tracks.get(playerId);
    this.tracks.set(playerId, {
      last: { ...sample, at },
      speedStrikes: track?.speedStrikes ?? 0,
      trustedUntil: track?.trustedUntil ?? 0,
    });
    // First sample, a server-side move or a dimension change (spawn, login): nothing to compare with.
    if (!track || at < track.trustedUntil || track.last.dimension !== sample.dimension) {
      this.resetStrikes(playerId);
      return violations;
    }

    const seconds = (at - track.last.at) / 1000;
    if (seconds <= 0) return violations;
    const meters = distance2d(track.last, sample);
    const speed = meters / seconds;

    if (meters > TELEPORT_DISTANCE) {
      this.resetStrikes(playerId);
      violations.push({ type: 'teleport', kick: false, details: { meters: Math.round(meters), seconds } });
      return violations;
    }

    const limit = sample.inVehicle ? MAX_VEHICLE_SPEED : MAX_FOOT_SPEED;
    if (speed <= limit) {
      this.resetStrikes(playerId);
      return violations;
    }

    const strikes = track.speedStrikes + 1;
    if (strikes < SPEED_STRIKES) {
      this.tracks.get(playerId)!.speedStrikes = strikes;
      return violations;
    }
    this.resetStrikes(playerId);
    violations.push({
      type: 'speedhack',
      kick: false,
      details: { speed: Math.round(speed), limit, inVehicle: sample.inVehicle },
    });
    return violations;
  }

  // Not kicked automatically: the money is already in the database, an admin has to look at it.
  async auditEconomy(): Promise<Array<Violation & { characterId: number }>> {
    const violations: Array<Violation & { characterId: number }> = [];

    for (const mismatch of await this.store.findLedgerMismatches()) {
      if (!this.firstReport(`ledger:${mismatch.characterId}:${mismatch.kind}:${mismatch.balance}`)) continue;
      violations.push({
        type: 'ledger_mismatch',
        kick: false,
        characterId: mismatch.characterId,
        details: mismatch,
      });
    }

    const hourAgo = new Date(this.now() - 3600 * 1000);
    for (const spike of await this.store.findIncomeSpikes(hourAgo, INCOME_SPIKE_PER_HOUR)) {
      const hour = Math.floor(this.now() / (3600 * 1000));
      if (!this.firstReport(`income:${spike.characterId}:${hour}`)) continue;
      violations.push({ type: 'income_spike', kick: false, characterId: spike.characterId, details: spike });
    }

    return violations;
  }

  /** Kept in the database for admins (and later the Discord bridge) to review. */
  record(alert: Alert): Promise<void> {
    return this.store.recordAlert(alert);
  }

  private resetStrikes(playerId: number): void {
    const track = this.tracks.get(playerId);
    if (track) track.speedStrikes = 0;
  }

  private firstReport(key: string): boolean {
    if (this.reported.has(key)) return false;
    this.reported.add(key);
    return true;
  }
}
