import { ServerToClient } from '../../../shared/events';
import { createLogger } from '../../core/logger';
import { notify } from '../../core/notify';
import { createPlayerLimiter, describePlayer } from '../../core/remote';
import type { AuthService, Session } from '../auth/auth.service';
import type { CharacterService } from '../character/character.service';
import type { Sentence } from '../jail/jail.service';
import {
  parseBan,
  parseGiveMoney,
  parseJail,
  parseKick,
  parseTp,
  parseUnjail,
  parseVeh,
} from './admin.commands';
import type { AdminCommand, AdminErrorCode, AdminService, Target } from './admin.service';

const log = createLogger('admin');

const ERROR_TEXT: Record<AdminErrorCode, string> = {
  no_permission: 'Недостаточно прав',
  target_protected: 'Нельзя применить к администратору вашего уровня или выше',
  invalid_amount: 'Сумма должна быть от $1 до $1 000 000',
  not_jailed: 'Игрок не в тюрьме',
};

const COMMAND_RATE_LIMIT = { limit: 5, windowMs: 5000 };
const DRIVER_SEAT = 0;

type CommandHandler = (player: PlayerMp, admin: Session, args: string[]) => Promise<void> | void;

export function registerAdminEvents(
  admin: AdminService,
  auth: AuthService,
  characters: CharacterService,
  // The anticheat must not flag the jump of a teleport the server itself performs.
  anticheat: { trust(playerId: number): void },
  // The database part of /jail is done by AdminService; moving the player is the jail module's job.
  jail: { imprison(player: PlayerMp, sentence: Sentence): void; free(player: PlayerMp): void },
): void {
  // The vehicle each admin spawned last: a new /veh or leaving the server removes it, so admin
  // vehicles don't pile up on the map.
  const vehicles = new Map<number, VehicleMp>();

  // Commands are typed in chat, i.e. sent by the client, so they get the same treatment as remote
  // events: rate limit, permission from the server-side session, strict argument parsing.
  function command(name: AdminCommand, handler: CommandHandler): void {
    const limiter = createPlayerLimiter(COMMAND_RATE_LIMIT);

    mp.events.addCommand(name, async (player: PlayerMp, _fullText: string, ...args: string[]) => {
      if (!limiter.tryConsume(player.id)) return;

      const session = auth.getSession(player.id);
      if (!session || !admin.can(session, name)) {
        log.warn(`Denied /${name} for ${describePlayer(player)}`);
        notify(player, 'error', ERROR_TEXT.no_permission);
        return;
      }

      try {
        await handler(player, session, args);
      } catch (err) {
        log.error(`/${name} by ${describePlayer(player)} failed`, err);
        if (mp.players.exists(player))
          notify(player, 'error', 'Команда не выполнена, подробности в логе сервера');
      }
    });
  }

  function findTarget(playerId: number): { player: PlayerMp; target: Target } | undefined {
    if (!mp.players.exists(playerId)) return undefined;
    const player = mp.players.at(playerId);
    const session = auth.getSession(player.id);
    return {
      player,
      target: {
        accountId: session?.accountId ?? null,
        adminLevel: session?.adminLevel ?? 0,
        name: player.name,
      },
    };
  }

  command('tp', async (player, session, args) => {
    const parsed = parseTp(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    let destination: Vector3;
    let dimension = player.dimension;
    let details: Record<string, unknown>;
    if (parsed.value.kind === 'player') {
      const found = findTarget(parsed.value.playerId);
      if (!found) return notify(player, 'error', 'Игрок не найден');
      destination = found.player.position;
      dimension = found.player.dimension;
      details = { to: found.target.name, playerId: parsed.value.playerId };
    } else {
      const { x, y, z } = parsed.value;
      destination = new mp.Vector3(x, y, z);
      details = { x, y, z };
    }

    const result = await admin.teleport(session, details);
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
    if (!mp.players.exists(player)) return;
    anticheat.trust(player.id);
    player.position = destination;
    player.dimension = dimension;
  });

  command('veh', async (player, session, args) => {
    const parsed = parseVeh(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const result = await admin.spawnVehicle(session, parsed.value);
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
    if (!mp.players.exists(player)) return;

    destroyVehicle(player.id);
    const vehicle = mp.vehicles.new(mp.joaat(parsed.value), player.position, {
      heading: player.heading,
      dimension: player.dimension,
      numberPlate: 'ADMIN',
    });
    vehicles.set(player.id, vehicle);
    player.putIntoVehicle(vehicle, DRIVER_SEAT);
  });

  command('givemoney', async (player, session, args) => {
    const parsed = parseGiveMoney(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const found = findTarget(parsed.value.playerId);
    const character = found && characters.get(found.player.id);
    if (!found || !character) return notify(player, 'error', 'Игрок не найден или ещё не создал персонажа');

    const { kind, amount } = parsed.value;
    const result = await admin.giveMoney(
      session,
      { ...found.target, characterId: character.id },
      kind,
      amount,
    );
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    const where = kind === 'cash' ? 'наличными' : 'на счёт';
    if (mp.players.exists(found.player)) {
      found.player.call(ServerToClient.MoneyChanged, [result.value.cash, result.value.bank]);
      notify(found.player, 'success', `Администратор выдал вам $${amount} ${where}`);
    }
    if (mp.players.exists(player))
      notify(player, 'success', `${found.target.name} получил $${amount} ${where}`);
  });

  command('kick', async (player, session, args) => {
    const parsed = parseKick(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const found = findTarget(parsed.value.playerId);
    if (!found) return notify(player, 'error', 'Игрок не найден');

    const result = await admin.kick(session, found.target, parsed.value.reason);
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    if (mp.players.exists(player)) notify(player, 'success', `${found.target.name} кикнут`);
    if (mp.players.exists(found.player)) found.player.kick(parsed.value.reason);
  });

  command('ban', async (player, session, args) => {
    const parsed = parseBan(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const found = findTarget(parsed.value.playerId);
    if (!found) return notify(player, 'error', 'Игрок не найден');
    const { accountId } = found.target;
    // Bans are stored per account; someone still on the login screen has none yet.
    if (accountId === null) return notify(player, 'error', 'Игрок ещё не вошёл в аккаунт, используйте /kick');

    const { hours, reason } = parsed.value;
    const result = await admin.ban(session, { ...found.target, accountId }, hours, reason);
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    const duration = hours === 0 ? 'навсегда' : `на ${hours} ч.`;
    if (mp.players.exists(player)) notify(player, 'success', `${found.target.name} забанен ${duration}`);
    if (mp.players.exists(found.player)) found.player.kick(`Бан ${duration}: ${reason}`);
  });

  command('jail', async (player, session, args) => {
    const parsed = parseJail(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const found = findTarget(parsed.value.playerId);
    const character = found && characters.get(found.player.id);
    if (!found || !character) return notify(player, 'error', 'Игрок не найден или ещё не создал персонажа');

    const { minutes, reason } = parsed.value;
    const result = await admin.jail(session, { ...found.target, characterId: character.id }, minutes, reason);
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    if (mp.players.exists(found.player)) jail.imprison(found.player, result.value);
    if (mp.players.exists(player))
      notify(player, 'success', `${found.target.name} в тюрьме на ${minutes} мин.`);
  });

  command('unjail', async (player, session, args) => {
    const parsed = parseUnjail(args);
    if (!parsed.ok) return notify(player, 'info', parsed.usage);

    const found = findTarget(parsed.value.playerId);
    const character = found && characters.get(found.player.id);
    if (!found || !character) return notify(player, 'error', 'Игрок не найден или ещё не создал персонажа');

    const result = await admin.unjail(session, { ...found.target, characterId: character.id });
    if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

    if (mp.players.exists(found.player)) jail.free(found.player);
    if (mp.players.exists(player)) notify(player, 'success', `${found.target.name} освобождён`);
  });

  function destroyVehicle(playerId: number): void {
    const vehicle = vehicles.get(playerId);
    vehicles.delete(playerId);
    if (vehicle && mp.vehicles.exists(vehicle)) vehicle.destroy();
  }

  mp.events.add('playerQuit', (player: PlayerMp) => {
    destroyVehicle(player.id);
  });
}
