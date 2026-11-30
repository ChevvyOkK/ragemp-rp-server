import { CefToClient, ClientToCef, ClientToServer, ServerToClient } from '../shared/events';
import { callCef, getScreen, showScreen } from './cef';

const KEY_I = 0x49;

// The server also pushes fresh contents after a use or a transfer; only an "I" press opens the screen.
let openRequested = false;

mp.keys.bind(KEY_I, false, () => {
  if (getScreen() === 'inventory') {
    showScreen('none');
    return;
  }
  // Not over another screen (auth, creator) and not while typing in chat.
  if (getScreen() !== 'none' || mp.players.local.isTypingInTextChat) return;

  openRequested = true;
  mp.events.callRemote(ClientToServer.InventoryOpen);
});

mp.events.add(ServerToClient.Inventory, (rawView: string) => {
  callCef(ClientToCef.Inventory, rawView);
  if (openRequested && getScreen() === 'none') showScreen('inventory');
  openRequested = false;
});

// Slot numbers, amounts and the target come from the UI and are re-checked by the server.
mp.events.add(CefToClient.InventoryUse, (slot: number) => {
  mp.events.callRemote(ClientToServer.InventoryUse, slot);
});

mp.events.add(CefToClient.InventoryDrop, (slot: number, quantity: number) => {
  mp.events.callRemote(ClientToServer.InventoryDrop, slot, quantity);
});

mp.events.add(CefToClient.InventoryGive, (targetId: number, slot: number, quantity: number) => {
  mp.events.callRemote(ClientToServer.InventoryGive, targetId, slot, quantity);
});

mp.events.add(CefToClient.InventoryMove, (fromSlot: number, toSlot: number) => {
  mp.events.callRemote(ClientToServer.InventoryMove, fromSlot, toSlot);
});

mp.events.add(CefToClient.InventoryClose, () => {
  if (getScreen() === 'inventory') showScreen('none');
});
