import { CefToClient, ClientToCef, ClientToServer, ServerToClient } from '../shared/events';
import { showStaticCamera } from './camera';
import { callCef, showScreen } from './cef';

// Near the server-side spawn point, so the map around the camera is already streamed in.
const CAMERA_POSITION = new mp.Vector3(-1090, -2800, 45);
const CAMERA_LOOK_AT = new mp.Vector3(-1037.7, -2738.0, 25);

// After a successful login the server answers with either the character creator or a spawn
// (see character.ts), so there is no separate "auth success" event.
mp.events.add(ServerToClient.AuthShow, () => {
  mp.players.local.freezePosition(true);
  showStaticCamera(CAMERA_POSITION, CAMERA_LOOK_AT);
  showScreen('auth');
});

// The client only relays what the form typed; the server validates everything again.
mp.events.add(CefToClient.AuthLogin, (login: string, password: string) => {
  mp.events.callRemote(ClientToServer.AuthLogin, login, password);
});

mp.events.add(CefToClient.AuthRegister, (login: string, password: string) => {
  mp.events.callRemote(ClientToServer.AuthRegister, login, password);
});

mp.events.add(
  ServerToClient.AuthError,
  (code: string, retryAfterSec: number, banReason: string, banUntil: string) => {
    callCef(ClientToCef.AuthError, code, retryAfterSec, banReason, banUntil);
  },
);
