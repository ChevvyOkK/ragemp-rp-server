import { ClientToServer, ServerToClient } from '../../../shared/events';
import { COURIER_DEPOT, type JobErrorCode, type Point } from '../../../shared/jobs';
import { createLogger } from '../../core/logger';
import { notify } from '../../core/notify';
import { onRemote, reportSuspicious } from '../../core/remote';
import type { CharacterService } from '../character/character.service';
import type { ArriveResult, CourierService, NextPoint } from './jobs.service';

const log = createLogger('jobs');

const ERROR_TEXT: Record<JobErrorCode, string> = {
  not_at_depot: 'Подойдите к курьерской службе',
  already_working: 'У вас уже есть заказ',
  not_working: 'У вас нет заказа',
  not_at_point: 'Вы ещё не на точке доставки',
  too_fast: 'Заказ отменён',
};

const SCOOTER = 'faggio';
const DRIVER_SEAT = 0;
// A few metres from the depot marker, so the scooter doesn't spawn on top of the player.
const SCOOTER_SPAWN = { x: COURIER_DEPOT.x + 4, y: COURIER_DEPOT.y, z: COURIER_DEPOT.z, heading: 240 };
const RATE_LIMIT = { limit: 3, windowMs: 3000 };

const toPoint = ({ x, y, z }: Vector3): Point => ({ x, y, z });

export function registerJobEvents(courier: CourierService, characters: CharacterService): void {
  const scooters = new Map<number, VehicleMp>();

  // Every way a shift can end (done, cancelled, cheating, payment error, quit) goes through here,
  // so no job scooter is ever left behind on the map.
  function endShift(playerId: number): void {
    courier.cancel(playerId);
    const scooter = scooters.get(playerId);
    scooters.delete(playerId);
    if (scooter && mp.vehicles.exists(scooter)) scooter.destroy();
  }

  function endShiftAndTell(player: PlayerMp): void {
    endShift(player.id);
    player.call(ServerToClient.JobFinished);
  }

  function sendPoint(player: PlayerMp, next: NextPoint): void {
    const { x, y, z } = next.point;
    player.call(ServerToClient.JobPoint, [x, y, z]);
    notify(player, 'info', `Доставка ${next.index} из ${next.total}: точка отмечена на карте`);
  }

  onRemote(ClientToServer.JobTake, { args: [], rateLimit: RATE_LIMIT }, (player) => {
    const character = characters.get(player.id);
    if (!character) return reportSuspicious(player, ClientToServer.JobTake, 'no character');

    const result = courier.start(player.id, character.id, toPoint(player.position));
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    const scooter = mp.vehicles.new(
      mp.joaat(SCOOTER),
      new mp.Vector3(SCOOTER_SPAWN.x, SCOOTER_SPAWN.y, SCOOTER_SPAWN.z),
      { heading: SCOOTER_SPAWN.heading, dimension: player.dimension, numberPlate: 'COURIER' },
    );
    scooters.set(player.id, scooter);
    player.putIntoVehicle(scooter, DRIVER_SEAT);
    sendPoint(player, result);
  });

  // No arguments: the client only says "I'm here". Where "here" is, and whether it counts,
  // is decided from the server's view of the player.
  onRemote(ClientToServer.JobArrived, { args: [], rateLimit: RATE_LIMIT }, async (player) => {
    let result: ArriveResult;
    try {
      result = await courier.arrive(player.id, toPoint(player.position));
    } catch (err) {
      log.error(`Courier payment failed for player #${player.id}`, err);
      endShift(player.id);
      if (mp.players.exists(player)) {
        player.call(ServerToClient.JobFinished);
        notify(player, 'error', 'Не удалось выплатить зарплату, обратитесь к администрации');
      }
      return;
    }
    // Quit while the payment was in flight: the money is already in the database, playerQuit
    // has cleaned up the scooter, there is nobody left to tell.
    if (!mp.players.exists(player)) return;

    if (!result.ok) {
      if (result.error === 'too_fast') {
        reportSuspicious(player, ClientToServer.JobArrived, 'delivery leg faster than any vehicle');
        endShiftAndTell(player);
      }
      // A duplicate "arrived" racing the previous answer is harmless: nothing to tell the player.
      if (result.error !== 'not_working') notify(player, 'error', ERROR_TEXT[result.error]);
      return;
    }

    if (result.status === 'next') {
      sendPoint(player, result);
      return;
    }

    endShiftAndTell(player);
    player.call(ServerToClient.MoneyChanged, [result.balance.cash, result.balance.bank]);
    notify(player, 'success', `Все заказы доставлены. Оплата: $${result.payout}`);
  });

  onRemote(ClientToServer.JobCancel, { args: [], rateLimit: RATE_LIMIT }, (player) => {
    if (!courier.isWorking(player.id)) return;
    endShiftAndTell(player);
    notify(player, 'info', 'Смена завершена без оплаты');
  });

  mp.events.add('playerQuit', (player: PlayerMp) => {
    endShift(player.id);
  });
}
