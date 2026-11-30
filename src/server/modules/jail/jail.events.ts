import { distance2d, type Point } from '../../../shared/jobs';
import { createLogger } from '../../core/logger';
import { notify } from '../../core/notify';
import type { JailService, Sentence } from './jail.service';

const log = createLogger('jail');

// Bolingbroke Penitentiary yard and the road outside its gate (approximate coordinates).
const JAIL_POSITION: Point = { x: 1691.6, y: 2565.0, z: 45.6 };
const JAIL_RADIUS = 40;
const RELEASE_POSITION: Point = { x: 1846.0, y: 2585.0, z: 45.7 };

const TICK_MS = 1000;
// How much of a sentence a server crash can lose at most.
const SAVE_MS = 60 * 1000;

const minutesOf = (seconds: number): number => Math.max(1, Math.ceil(seconds / 60));

export function registerJailEvents(jail: JailService, anticheat: { trust(playerId: number): void }) {
  // Every move the server makes is announced to the anticheat first, so it isn't flagged as a teleport.
  function moveTo(player: PlayerMp, point: Point): void {
    anticheat.trust(player.id);
    player.dimension = 0;
    player.position = new mp.Vector3(point.x, point.y, point.z);
  }

  function lockUp(player: PlayerMp, sentence: Sentence): void {
    moveTo(player, JAIL_POSITION);
    notify(
      player,
      'error',
      `Вы в тюрьме ещё ${minutesOf(sentence.remainingSeconds)} мин. Причина: ${sentence.reason}`,
    );
  }

  /** Called right after a character spawns: an unfinished sentence puts them back in the cell. */
  async function onSpawned(player: PlayerMp, characterId: number): Promise<void> {
    const sentence = await jail.load(player.id, characterId);
    if (!sentence) return;
    // Quit while the sentence was loading: playerQuit already ran, so stop tracking here, or the
    // next player to get this id would inherit the sentence. Nothing to save: no time was served.
    if (!mp.players.exists(player)) {
      jail.untrack(player.id);
      return;
    }
    lockUp(player, sentence);
  }

  /** After /jail. */
  function imprison(player: PlayerMp, sentence: Sentence): void {
    jail.track(player.id, sentence);
    lockUp(player, sentence);
  }

  /** After /unjail. */
  function free(player: PlayerMp): void {
    jail.untrack(player.id);
    moveTo(player, RELEASE_POSITION);
    notify(player, 'success', 'Вы освобождены досрочно');
  }

  async function releaseFinished(playerId: number): Promise<void> {
    await jail.release(playerId);
    if (!mp.players.exists(playerId)) return;
    const player = mp.players.at(playerId);
    moveTo(player, RELEASE_POSITION);
    notify(player, 'success', 'Срок окончен, вы на свободе');
  }

  setInterval(() => {
    for (const playerId of jail.tick()) {
      releaseFinished(playerId).catch((err: unknown) =>
        log.error(`Failed to release player #${playerId}`, err),
      );
    }
    // Escapes (walking out, a modified client teleporting away) end up back in the yard.
    mp.players.forEach((player) => {
      if (!jail.isJailed(player.id)) return;
      if (player.dimension === 0 && distance2d(player.position, JAIL_POSITION) <= JAIL_RADIUS) return;
      moveTo(player, JAIL_POSITION);
      notify(player, 'error', 'Из тюрьмы не сбежать');
    });
  }, TICK_MS);

  function saveAll(): Promise<void> {
    return jail.saveAll();
  }

  setInterval(() => {
    saveAll().catch((err: unknown) => log.error('Failed to save sentences', err));
  }, SAVE_MS);

  mp.events.add('playerQuit', (player: PlayerMp) => {
    jail.saveAndUntrack(player.id).catch((err: unknown) => {
      log.error(`Failed to save the sentence of player #${player.id} on quit`, err);
    });
  });

  return { onSpawned, imprison, free, saveAll };
}
