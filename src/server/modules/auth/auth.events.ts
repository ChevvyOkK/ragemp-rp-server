import { LOGIN_MAX_LENGTH, PASSWORD_MAX_BYTES } from '../../../shared/auth';
import { ClientToServer, ServerToClient } from '../../../shared/events';
import { notify } from '../../core/notify';
import { onRemote } from '../../core/remote';
import { str, type Checks } from '../../core/validation';
import type { AuthResult, AuthService, Session } from './auth.service';

// Until their character spawns, each player gets a dimension of their own: nobody streams them in
// and they stream in nobody. This is what the server enforces; client-side freezing is cosmetics.
const PRIVATE_DIMENSION_OFFSET = 1000000;
const LOGIN_POSITION = new mp.Vector3(-1037.7, -2738.0, 20.2);

// Generous for a human pressing "Login", tight for a script.
const AUTH_RATE_LIMIT = { limit: 5, windowMs: 10000 };
// Upper bounds only; the actual login/password rules are checked in AuthService.
const credentialArgs: Checks<[login: string, password: string]> = [
  str(1, LOGIN_MAX_LENGTH),
  str(1, PASSWORD_MAX_BYTES),
];

// Called with a plain function, not mp.events.call: server event names can also be triggered by
// clients through callRemote, so an internal "loggedIn" event would be callable by a cheater.
export type OnAuthenticated = (player: PlayerMp, session: Session) => Promise<void>;

export function registerAuthEvents(auth: AuthService, onAuthenticated: OnAuthenticated): void {
  mp.events.add('playerJoin', (player: PlayerMp) => {
    player.spawn(LOGIN_POSITION);
    player.dimension = PRIVATE_DIMENSION_OFFSET + player.id;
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
      await applyResult(player, result);
    },
  );

  onRemote(
    ClientToServer.AuthRegister,
    { args: credentialArgs, rateLimit: AUTH_RATE_LIMIT },
    async (player, login, password) => {
      const result = await auth.register(player.id, { login, password });
      await applyResult(player, result);
    },
  );

  async function applyResult(player: PlayerMp, result: AuthResult): Promise<void> {
    // The player may have quit while we were awaiting bcrypt/DB; playerQuit already ran by then,
    // so a fresh session would block the account as "online" forever.
    if (!mp.players.exists(player)) {
      auth.logout(player.id);
      return;
    }

    if (!result.ok) {
      const { ban } = result;
      player.call(ServerToClient.AuthError, [
        result.error,
        result.retryAfterSec ?? 0,
        ban?.reason ?? '',
        // Empty string = no expiry (permanent ban).
        ban?.expiresAt?.toISOString() ?? '',
      ]);
      return;
    }

    notify(player, 'success', `Вы вошли как ${result.session.login}`);
    await onAuthenticated(player, result.session);
  }
}
