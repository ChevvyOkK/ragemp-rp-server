import { createLogger } from '../../core/logger';
import { notify } from '../../core/notify';
import { describePlayer } from '../../core/remote';
import type { Publisher } from '../bridge/bridge.connection';
import { alertPayload } from '../bridge/bridge.messages';
import type { AuthService } from '../auth/auth.service';
import type { CharacterService } from '../character/character.service';
import type { AnticheatService, Violation, ViolationType } from './anticheat.service';

const log = createLogger('anticheat');

const SAMPLE_INTERVAL_MS = 1000;
const AUDIT_INTERVAL_MS = 10 * 60 * 1000;
const ALERT_TEXT: Record<ViolationType, string> = {
  teleport: 'телепорт',
  speedhack: 'спидхак',
  health_overflow: 'здоровье или броня выше максимума',
  ledger_mismatch: 'деньги появились в обход журнала',
  income_spike: 'аномальный доход за час',
};

interface Offender {
  characterId: number | null;
  name: string;
  player?: PlayerMp;
}

export function registerAnticheatEvents(
  anticheat: AnticheatService,
  auth: AuthService,
  characters: CharacterService,
  publisher: Publisher,
): void {
  async function raise(violation: Violation, offender: Offender): Promise<void> {
    log.warn(`${ALERT_TEXT[violation.type]}: ${offender.name}`, violation.details);
    const alert = {
      characterId: offender.characterId,
      playerName: offender.name,
      type: violation.type,
      details: violation.details,
    };
    await anticheat.record(alert);
    // Not awaited: a slow or absent RabbitMQ must not delay the kick below. publish() never rejects.
    void publisher.publish('alert.raised', alertPayload(alert));

    mp.players.forEach((player) => {
      if ((auth.getSession(player.id)?.adminLevel ?? 0) > 0) {
        notify(player, 'error', `[Античит] ${offender.name}: ${ALERT_TEXT[violation.type]}`);
      }
    });
    // Recorded first, kicked second: the evidence exists even if the kick fails.
    if (violation.kick && offender.player && mp.players.exists(offender.player)) {
      offender.player.kick('Античит');
    }
  }

  // Only characters in the world are judged: login and character creation happen in private
  // dimensions where the server moves players around itself.
  setInterval(() => {
    mp.players.forEach((player) => {
      const character = characters.get(player.id);
      if (!character) return;

      const { x, y, z } = player.position;
      const violations = anticheat.check(player.id, {
        x,
        y,
        z,
        dimension: player.dimension,
        inVehicle: Boolean(player.vehicle),
        health: player.health,
        armour: player.armour,
      });
      for (const violation of violations) {
        raise(violation, { characterId: character.id, name: player.name, player }).catch((err: unknown) =>
          log.error(`Failed to record an alert for ${describePlayer(player)}`, err),
        );
      }
    });
  }, SAMPLE_INTERVAL_MS);

  function nameOf(characterId: number): string {
    let name = `персонаж #${characterId}`;
    mp.players.forEach((player) => {
      if (characters.get(player.id)?.id === characterId) name = player.name;
    });
    return name;
  }

  async function auditEconomy(): Promise<void> {
    for (const violation of await anticheat.auditEconomy()) {
      await raise(violation, { characterId: violation.characterId, name: nameOf(violation.characterId) });
    }
  }

  // Once at startup (problems that happened while the server was down), then periodically.
  auditEconomy().catch((err: unknown) => log.error('Economy audit failed', err));
  setInterval(() => {
    auditEconomy().catch((err: unknown) => log.error('Economy audit failed', err));
  }, AUDIT_INTERVAL_MS);

  mp.events.add('playerQuit', (player: PlayerMp) => {
    anticheat.forget(player.id);
  });
}
