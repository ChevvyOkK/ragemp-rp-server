import type { Appearance } from '../shared/character';
import { CefToClient, ClientToCef, ClientToServer, ServerToClient } from '../shared/events';
import { applyAppearance } from './appearance';
import { destroyStaticCamera, showStaticCamera } from './camera';
import { callCef, showScreen } from './cef';

let previewAppearance: Appearance | null = null;

mp.events.add(ServerToClient.CharacterCreatorShow, () => {
  // The server put the ped facing south (-Y), so the camera stands south of it at head height.
  const { x, y, z } = mp.players.local.position;
  showStaticCamera(new mp.Vector3(x, y - 1.5, z + 0.6), new mp.Vector3(x, y, z + 0.6), 40);
  showScreen('creator');
});

mp.events.add(CefToClient.CharacterPreview, (rawAppearance: string) => {
  previewAppearance = JSON.parse(rawAppearance) as Appearance;
  applyAppearance(mp.players.local, previewAppearance);
});

mp.events.add(CefToClient.CharacterGender, (gender: string) => {
  mp.events.callRemote(ClientToServer.CharacterGender, gender);
});

// A new model comes with a default face, so the preview has to be applied again.
mp.events.add(ServerToClient.CharacterModelChanged, () => {
  if (previewAppearance) applyAppearance(mp.players.local, previewAppearance);
});

// Relayed as the raw JSON string: the server parses and validates it.
mp.events.add(CefToClient.CharacterCreate, (rawDraft: string) => {
  mp.events.callRemote(ClientToServer.CharacterCreate, rawDraft);
});

mp.events.add(ServerToClient.CharacterError, (code: string) => {
  callCef(ClientToCef.CharacterError, code);
});

mp.events.add(ServerToClient.CharacterSpawned, () => {
  previewAppearance = null;
  showScreen('none');
  destroyStaticCamera();
  mp.players.local.freezePosition(false);
});

mp.events.add(ServerToClient.MoneyChanged, (cash: number, bank: number) => {
  callCef(ClientToCef.Money, cash, bank);
});
