import { LOGIN_MAX_LENGTH, PASSWORD_MAX_BYTES } from '../../../shared/auth';
import { ClientToServer, ServerToClient } from '../../../shared/events';
import { notify } from '../../core/notify';
import { onRemote } from '../../core/remote';
import { str, type Checks } from '../../core/validation';
import type { AuthResult, AuthService } from './auth.service';

// Each unauthenticated player gets a dimension of their own: nobody streams them in and they
// stream in nobody. This is what the server enforces; client-side freezing is only cosmetics.
const AUTH_DIMENSION_OFFSET = 1000000;
const SPAWN_POSITION = new mp.Vector3(-1037.7, -2738.0, 20.2);

// Generous for a human pressing "Login", tight for a script.
const AUTH_RATE_LIMIT = { limit: 5, windowMs: 10000 };
// Upper bounds only; the actual login/password rules are checked in AuthService.
const credentialArgs: Checks<[login: string, password: string]> = [
  str(1, LOGIN_MAX_LENGTH),
  str(1, PASSWORD_MAX_BYTES),
];

export function registerAuthEvents(auth: AuthService): void {
  mp.events.add('playerJoin', (player: PlayerMp) => {
    player.spawn(SPAWN_POSITION);
    player.dimension = AUTH_DIMENSION_OFFSET + player.id;
    player.alpha = 0;
  });

  mp.events.add('playerReady', (player: PlayerMp) => {
    player.call(ServerToClient.AuthShow);
  });

  mp.events.add('playerQuit', (player: PlayerMp) => {
    auth.logout(player.id);
  });

  onRemote(
    ClientToServer.AuthLogin,
    { args: credentialArgs, rateLimit: AUTH_RATE_LIMIT },
    async (player, login, password) => {
      const result = await auth.login(player.id, player.ip, { login, password });
      applyResult(auth, player, result);
    },
  );

  onRemote(
    ClientToServer.AuthRegister,
    { args: credentialArgs, rateLimit: AUTH_RATE_LIMIT },
    async (player, login, password) => {
      const result = await auth.register(player.id, { login, password });
      applyResult(auth, player, result);
    },
  );
}

function applyResult(auth: AuthService, player: PlayerMp, result: AuthResult): void {
  // The player may have quit while we were awaiting bcrypt/DB; playerQuit already ran by then,
  // so a fresh session would block the account as "online" forever.
  if (!mp.players.exists(player)) {
    auth.logout(player.id);
    return;
  }

  if (!result.ok) {
    player.call(ServerToClient.AuthError, [result.error, result.retryAfterSec ?? 0]);
    return;
  }

  player.dimension = 0;
  player.alpha = 255;
  player.call(ServerToClient.AuthSuccess);
  notify(player, 'success', `Вы вошли как ${result.session.login}`);
}
