import {
  APPEARANCE_LIMITS,
  GENDERS,
  type Appearance,
  type CharacterDraft,
  type Gender,
} from '../../../shared/character';
import { ClientToServer, ServerToClient } from '../../../shared/events';
import { createLogger } from '../../core/logger';
import { onRemote, reportSuspicious } from '../../core/remote';
import { int, obj, oneOf, parseJson, str } from '../../core/validation';
import type { AuthService, Session } from '../auth/auth.service';
import type { InventoryService } from '../inventory/inventory.service';
import {
  DEFAULT_SPAWN,
  FULL_HEALTH,
  type Character,
  type CharacterService,
  type CharacterState,
} from './character.service';

const log = createLogger('character');

const SAVE_INTERVAL_MS = 5 * 60 * 1000;
const MODELS: Record<Gender, string> = { male: 'mp_m_freemode_01', female: 'mp_f_freemode_01' };
// Clothes component 2 is the hair style.
const HAIR_COMPONENT = 2;

const limit = (key: keyof Appearance) => int(APPEARANCE_LIMITS[key].min, APPEARANCE_LIMITS[key].max);
const draftCheck = obj<CharacterDraft>({
  firstName: str(2, 16),
  lastName: str(2, 16),
  gender: oneOf(GENDERS),
  appearance: obj<Appearance>({
    father: limit('father'),
    mother: limit('mother'),
    similarity: limit('similarity'),
    skinTone: limit('skinTone'),
    hair: limit('hair'),
    hairColor: limit('hairColor'),
    eyeColor: limit('eyeColor'),
  }),
});

export function registerCharacterEvents(
  characters: CharacterService,
  auth: AuthService,
  inventory: InventoryService,
  // Runs after a saved character spawns, e.g. to put them back in jail.
  onSpawned: (player: PlayerMp, characterId: number) => Promise<void>,
) {
  // Logged in, but no character yet: the only state in which the creator events are allowed.
  const isInCreator = (player: PlayerMp): boolean =>
    auth.getSession(player.id) !== undefined && characters.get(player.id) === undefined;

  onRemote(
    ClientToServer.CharacterGender,
    { args: [oneOf(GENDERS)], rateLimit: { limit: 10, windowMs: 5000 } },
    (player, gender) => {
      if (!isInCreator(player)) {
        return reportSuspicious(player, ClientToServer.CharacterGender, 'not in creator');
      }
      player.model = mp.joaat(MODELS[gender]);
      player.call(ServerToClient.CharacterModelChanged);
    },
  );

  onRemote(
    ClientToServer.CharacterCreate,
    { args: [str(2, 1000)], rateLimit: { limit: 3, windowMs: 10000 } },
    async (player, rawDraft) => {
      const session = auth.getSession(player.id);
      if (!session || !isInCreator(player)) {
        return reportSuspicious(player, ClientToServer.CharacterCreate, 'not in creator');
      }
      const draft = parseJson(rawDraft, draftCheck);
      if (!draft) return reportSuspicious(player, ClientToServer.CharacterCreate, 'invalid draft');

      const result = await characters.create(player.id, session.accountId, draft);
      if (!mp.players.exists(player)) {
        characters.unload(player.id);
        return;
      }
      if (!result.ok) {
        player.call(ServerToClient.CharacterError, [result.error]);
        return;
      }
      spawn(player, result.character);
      // The kit is a bonus: if granting it fails, the character still exists and can play.
      await inventory.grantStartingKit(result.character.id).catch((err: unknown) => {
        log.error(`Failed to grant starting kit to character ${result.character.id}`, err);
      });
    },
  );

  mp.events.add('playerQuit', (player: PlayerMp) => {
    // The snapshot must be taken now: the player object is gone once this handler returns.
    const state = snapshot(player);
    characters.saveAndUnload(player.id, state).catch((err: unknown) => {
      log.error(`Failed to save character of player #${player.id} on quit`, err);
    });
  });

  // A slow database must not make saves pile up, and shutdown must wait for a save in progress
  // instead of closing the pool under it: a second call joins the running save.
  let running: Promise<void> | null = null;
  function saveAll(): Promise<void> {
    if (!running) {
      running = saveOnlineCharacters().finally(() => {
        running = null;
      });
    }
    return running;
  }

  async function saveOnlineCharacters(): Promise<void> {
    const saves: Array<Promise<void>> = [];
    mp.players.forEach((player) => {
      if (characters.get(player.id)) saves.push(characters.save(player.id, snapshot(player)));
    });
    const results = await Promise.allSettled(saves);
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed > 0) log.error(`Saving characters: ${failed} of ${saves.length} failed`);
  }

  setInterval(() => {
    saveAll().catch((err: unknown) => log.error('Periodic save failed', err));
  }, SAVE_INTERVAL_MS);

  async function onAuthenticated(player: PlayerMp, session: Session): Promise<void> {
    const character = await characters.load(player.id, session.accountId);
    if (!mp.players.exists(player)) {
      characters.unload(player.id);
      return;
    }
    if (!character) {
      showCreator(player);
      return;
    }
    spawn(player, character);
    await onSpawned(player, character.id);
  }

  return { onAuthenticated, saveAll };
}

function showCreator(player: PlayerMp): void {
  // Still in the private dimension: nobody watches the character being made.
  player.model = mp.joaat(MODELS.male);
  player.spawn(new mp.Vector3(DEFAULT_SPAWN.x, DEFAULT_SPAWN.y, DEFAULT_SPAWN.z));
  // Facing south, towards the creator camera.
  player.heading = 180;
  player.call(ServerToClient.CharacterCreatorShow);
}

function spawn(player: PlayerMp, character: Character): void {
  const { position, appearance } = character;
  // Model first: changing it resets the appearance.
  player.model = mp.joaat(MODELS[character.gender]);
  player.spawn(new mp.Vector3(position.x, position.y, position.z));
  player.heading = position.heading;
  player.health = character.health;
  applyAppearance(player, appearance);
  player.name = `${character.firstName} ${character.lastName}`;
  player.dimension = 0;
  player.alpha = 255;

  player.call(ServerToClient.CharacterSpawned);
  player.call(ServerToClient.MoneyChanged, [character.cash, character.bank]);
}

// Server-side setters are synced to every client; the creator's client-side preview is not.
function applyAppearance(player: PlayerMp, a: Appearance): void {
  // Head blend: first = mother, second = father; mix 0..1 leans towards the second.
  player.setHeadBlend(a.mother, a.father, 0, a.mother, a.father, 0, a.similarity / 100, a.skinTone / 100, 0);
  player.setClothes(HAIR_COMPONENT, a.hair, 0, 0);
  player.setHairColor(a.hairColor, a.hairColor);
  player.eyeColor = a.eyeColor;
}

function snapshot(player: PlayerMp): CharacterState {
  const { x, y, z } = player.position;
  // Health is synced from the client, so it is clamped to what the TINYINT UNSIGNED column accepts.
  const health = Math.min(Math.max(Math.round(player.health), 0), FULL_HEALTH);
  return { position: { x, y, z, heading: player.heading }, health };
}
