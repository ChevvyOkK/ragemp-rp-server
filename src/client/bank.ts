import { ATM_RADIUS, ATMS } from '../shared/bank';
import { CefToClient, ClientToCef, ClientToServer, ServerToClient } from '../shared/events';
import { distance2d } from '../shared/jobs';
import { callCef, getScreen, showScreen } from './cef';

const KEY_E = 0x45;
const BLIP_SPRITE = 1;
const BLIP_GREEN = 2;
const MARKER_CYLINDER = 1;

for (const atm of ATMS) {
  const position = new mp.Vector3(atm.x, atm.y, atm.z);
  mp.blips.new(BLIP_SPRITE, position, { name: 'Банкомат', color: BLIP_GREEN, shortRange: true });
  mp.markers.new(MARKER_CYLINDER, new mp.Vector3(atm.x, atm.y, atm.z - 1), 1, {
    color: [80, 200, 120, 120],
    visible: true,
  });
}

// The server also pushes a fresh view after every operation; only an E press opens the screen.
let openRequested = false;

mp.keys.bind(KEY_E, false, () => {
  if (getScreen() !== 'none' || mp.players.local.isTypingInTextChat) return;
  const atAtm = ATMS.some((atm) => distance2d(mp.players.local.position, atm) <= ATM_RADIUS);
  if (!atAtm) return;

  openRequested = true;
  mp.events.callRemote(ClientToServer.BankOpen);
});

mp.events.add(ServerToClient.Bank, (rawView: string) => {
  callCef(ClientToCef.Bank, rawView);
  if (openRequested && getScreen() === 'none') showScreen('bank');
  openRequested = false;
});

// Amounts and the recipient come from the UI and are validated again by the server.
mp.events.add(CefToClient.BankDeposit, (amount: number) => {
  mp.events.callRemote(ClientToServer.BankDeposit, amount);
});

mp.events.add(CefToClient.BankWithdraw, (amount: number) => {
  mp.events.callRemote(ClientToServer.BankWithdraw, amount);
});

mp.events.add(CefToClient.BankTransfer, (firstName: string, lastName: string, amount: number) => {
  mp.events.callRemote(ClientToServer.BankTransfer, firstName, lastName, amount);
});

mp.events.add(CefToClient.BankClose, () => {
  if (getScreen() === 'bank') showScreen('none');
});
