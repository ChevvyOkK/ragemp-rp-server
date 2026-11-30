import type { MoneyKind } from '../../../shared/character';
import type { Session } from '../auth/auth.service';
import { isValidPayment, type Balance, type BalanceCache } from '../character/character.service';
import type { Sentence } from '../jail/jail.service';

// Minimum admin level per command. Levels live in accounts.admin_level.
export const COMMAND_LEVELS = { tp: 1, kick: 1, jail: 1, unjail: 1, veh: 2, ban: 2, givemoney: 3 } as const;
export type AdminCommand = keyof typeof COMMAND_LEVELS;

export interface AuditEntry {
  adminAccountId: number;
  action: AdminCommand;
  targetAccountId: number | null;
  details: Record<string, unknown>;
}

export interface NewBan {
  accountId: number;
  reason: string;
  /** null = permanent. */
  expiresAt: Date | null;
}

// Implemented by AdminRepository. Methods that change data write their audit entry in the same
// transaction: either both the change and its audit record exist, or neither does.
export interface AdminStore {
  audit(entry: AuditEntry): Promise<void>;
  giveMoney(entry: AuditEntry, characterId: number, kind: MoneyKind, amount: number): Promise<Balance>;
  ban(entry: AuditEntry, ban: NewBan): Promise<void>;
  /** Replaces the character's active sentence, if any. */
  jail(entry: AuditEntry, sentence: NewSentence): Promise<Sentence>;
  /** Returns false when the character had no active sentence. */
  unjail(entry: AuditEntry, characterId: number): Promise<boolean>;
}

/** Who an action is aimed at. accountId is null for a player who hasn't logged in yet. */
export interface Target {
  accountId: number | null;
  adminLevel: number;
  name: string;
}

export type ActionListener = (admin: Session, entry: AuditEntry) => void;

export type AdminErrorCode = 'no_permission' | 'target_protected' | 'invalid_amount' | 'not_jailed';

export interface NewSentence {
  characterId: number;
  minutes: number;
  reason: string;
}
type Fail = { ok: false; error: AdminErrorCode };
export type AdminResult<T = undefined> = { ok: true; value: T } | Fail;

const fail = (error: AdminErrorCode): Fail => ({ ok: false, error });
const done = <T>(value: T): AdminResult<T> => ({ ok: true, value });

export class AdminService {
  constructor(
    private readonly store: AdminStore,
    private readonly balances: BalanceCache,
    private readonly now: () => Date = () => new Date(),
    // Called after an action succeeded and its audit record exists (feeds the Discord bridge).
    private readonly onAction: ActionListener = () => undefined,
  ) {}

  can(admin: Session, command: AdminCommand): boolean {
    return admin.adminLevel >= COMMAND_LEVELS[command];
  }

  // A moderator can't kick or ban the admin above them (or a peer); acting on yourself is allowed.
  canTarget(admin: Session, target: Target): boolean {
    return target.accountId === admin.accountId || admin.adminLevel > target.adminLevel;
  }

  // Every method checks permission itself, even though the command layer already did: the service
  // stays safe whoever calls it.
  async teleport(admin: Session, details: Record<string, unknown>): Promise<AdminResult> {
    if (!this.can(admin, 'tp')) return fail('no_permission');
    const audit = entry(admin, 'tp', null, details);
    await this.store.audit(audit);
    this.onAction(admin, audit);
    return done(undefined);
  }

  async spawnVehicle(admin: Session, model: string): Promise<AdminResult> {
    if (!this.can(admin, 'veh')) return fail('no_permission');
    const audit = entry(admin, 'veh', null, { model });
    await this.store.audit(audit);
    this.onAction(admin, audit);
    return done(undefined);
  }

  // The audit record is written first: if it can't be written, the kick doesn't happen.
  async kick(admin: Session, target: Target, reason: string): Promise<AdminResult> {
    if (!this.can(admin, 'kick')) return fail('no_permission');
    if (!this.canTarget(admin, target)) return fail('target_protected');
    const audit = entry(admin, 'kick', target.accountId, { name: target.name, reason });
    await this.store.audit(audit);
    this.onAction(admin, audit);
    return done(undefined);
  }

  async ban(
    admin: Session,
    target: Target & { accountId: number },
    hours: number,
    reason: string,
  ): Promise<AdminResult<NewBan>> {
    if (!this.can(admin, 'ban')) return fail('no_permission');
    if (!this.canTarget(admin, target)) return fail('target_protected');

    const expiresAt = hours === 0 ? null : new Date(this.now().getTime() + hours * 3600 * 1000);
    const ban: NewBan = { accountId: target.accountId, reason, expiresAt };
    const audit = entry(admin, 'ban', target.accountId, { name: target.name, hours, reason });
    await this.store.ban(audit, ban);
    this.onAction(admin, audit);
    return done(ban);
  }

  async jail(
    admin: Session,
    target: Target & { characterId: number },
    minutes: number,
    reason: string,
  ): Promise<AdminResult<Sentence>> {
    if (!this.can(admin, 'jail')) return fail('no_permission');
    if (!this.canTarget(admin, target)) return fail('target_protected');

    const details = { name: target.name, characterId: target.characterId, minutes, reason };
    const audit = entry(admin, 'jail', target.accountId, details);
    const sentence = await this.store.jail(audit, { characterId: target.characterId, minutes, reason });
    this.onAction(admin, audit);
    return done(sentence);
  }

  async unjail(admin: Session, target: Target & { characterId: number }): Promise<AdminResult> {
    if (!this.can(admin, 'unjail')) return fail('no_permission');

    const details = { name: target.name, characterId: target.characterId };
    const audit = entry(admin, 'unjail', target.accountId, details);
    const released = await this.store.unjail(audit, target.characterId);
    if (!released) return fail('not_jailed');
    this.onAction(admin, audit);
    return done(undefined);
  }

  async giveMoney(
    admin: Session,
    target: Target & { characterId: number },
    kind: MoneyKind,
    amount: number,
  ): Promise<AdminResult<Balance>> {
    if (!this.can(admin, 'givemoney')) return fail('no_permission');
    if (!isValidPayment(amount)) return fail('invalid_amount');

    const details = { name: target.name, characterId: target.characterId, kind, amount };
    const audit = entry(admin, 'givemoney', target.accountId, details);
    const balance = await this.store.giveMoney(audit, target.characterId, kind, amount);
    this.onAction(admin, audit);
    this.balances.applyBalance(target.characterId, balance);
    return done(balance);
  }
}

function entry(
  admin: Session,
  action: AdminCommand,
  targetAccountId: number | null,
  details: Record<string, unknown>,
): AuditEntry {
  return { adminAccountId: admin.accountId, action, targetAccountId, details };
}
