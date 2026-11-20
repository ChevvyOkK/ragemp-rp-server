import { ClientToServer, ServerToClient } from '../shared/events';
import { ARRIVE_RADIUS, COURIER_DEPOT, DEPOT_RADIUS, distance2d } from '../shared/jobs';
import { getScreen } from './cef';

const KEY_E = 0x45;
const BLIP_SPRITE = 1;
const BLIP_YELLOW = 5;
const MARKER_CYLINDER = 1;
const CHECKPOINT_CYLINDER = 1;
const CHECK_INTERVAL_MS = 500;
// If the server didn't move us on (e.g. our position hadn't synced yet), report again after this.
const REPORT_RETRY_MS = 3000;

const depot = new mp.Vector3(COURIER_DEPOT.x, COURIER_DEPOT.y, COURIER_DEPOT.z);
mp.blips.new(BLIP_SPRITE, depot, { name: 'Курьерская служба', color: BLIP_YELLOW, shortRange: true });
mp.markers.new(MARKER_CYLINDER, new mp.Vector3(depot.x, depot.y, depot.z - 1), 1.5, {
  color: [255, 200, 0, 120],
  visible: true,
});

interface Target {
  position: Vector3;
  blip: BlipMp;
  checkpoint: CheckpointMp;
}

let target: Target | null = null;
let lastReportAt = 0;

function clearTarget(): void {
  if (!target) return;
  target.blip.destroy();
  target.checkpoint.destroy();
  target = null;
}

// E at the depot: take an order, or end the shift if one is running. The server re-checks both.
mp.keys.bind(KEY_E, false, () => {
  if (getScreen() !== 'none' || mp.players.local.isTypingInTextChat) return;
  if (distance2d(mp.players.local.position, depot) > DEPOT_RADIUS) return;
  mp.events.callRemote(target ? ClientToServer.JobCancel : ClientToServer.JobTake);
});

mp.events.add(ServerToClient.JobPoint, (x: number, y: number, z: number) => {
  clearTarget();
  const position = new mp.Vector3(x, y, z);
  const blip = mp.blips.new(BLIP_SPRITE, position, { name: 'Точка доставки', color: BLIP_YELLOW });
  blip.setRoute(true);
  const checkpoint = mp.checkpoints.new(CHECKPOINT_CYLINDER, new mp.Vector3(x, y, z - 1), ARRIVE_RADIUS / 2, {
    color: [255, 200, 0, 100],
    visible: true,
  });
  target = { position, blip, checkpoint };
  lastReportAt = 0;
});

mp.events.add(ServerToClient.JobFinished, () => {
  clearTarget();
});

let lastCheckAt = 0;

// The client's whole part in the job: notice we're at the point and say so. It sends no
// coordinates and no amounts; the server checks the position and the timing itself.
// Driven by `render` (every frame) and throttled, rather than relying on timers in the client runtime.
mp.events.add('render', () => {
  if (!target || Date.now() - lastCheckAt < CHECK_INTERVAL_MS) return;
  lastCheckAt = Date.now();
  // A margin inside the server's radius, so position sync lag doesn't make the report bounce.
  if (distance2d(mp.players.local.position, target.position) > ARRIVE_RADIUS - 2) return;
  if (Date.now() - lastReportAt < REPORT_RETRY_MS) return;

  lastReportAt = Date.now();
  mp.events.callRemote(ClientToServer.JobArrived);
});
