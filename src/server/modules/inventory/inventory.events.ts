import { ClientToServer, ServerToClient } from '../../../shared/events';
import {
  GIVE_DISTANCE,
  INVENTORY_SLOTS,
  ITEMS,
  type InventoryErrorCode,
  type InventoryView,
  type NearbyPlayer,
} from '../../../shared/items';
import { notify } from '../../core/notify';
import { onRemote, reportSuspicious } from '../../core/remote';
import { int } from '../../core/validation';
import { FULL_HEALTH, type CharacterService } from '../character/character.service';
import type { InventoryService } from './inventory.service';

const ERROR_TEXT: Record<InventoryErrorCode, string> = {
  empty_slot: 'Слот пуст',
  not_enough: 'Недостаточно предметов',
  not_usable: 'Этот предмет нельзя использовать',
  target_full: 'У получателя нет места',
  invalid_target: 'Рядом нет такого игрока',
};

const RATE_LIMIT = { limit: 10, windowMs: 5000 };
// Dragging items around is quicker than using them; still far below what a script would send.
const MOVE_RATE_LIMIT = { limit: 20, windowMs: 5000 };
const slotCheck = int(0, INVENTORY_SLOTS - 1);
const quantityCheck = int(1, 1000);
// Remote ids of players; the real check is mp.players.exists below.
const playerIdCheck = int(0, 65535);

export function registerInventoryEvents(inventory: InventoryService, characters: CharacterService): void {
  async function sendInventory(player: PlayerMp): Promise<void> {
    const character = characters.get(player.id);
    if (!character) return;
    const view: InventoryView = { slots: await inventory.list(character.id), nearby: nearbyPlayers(player) };
    if (mp.players.exists(player)) player.call(ServerToClient.Inventory, [JSON.stringify(view)]);
  }

  function nearbyPlayers(player: PlayerMp): NearbyPlayer[] {
    const nearby: NearbyPlayer[] = [];
    mp.players.forEachInRange(player.position, GIVE_DISTANCE, player.dimension, (other) => {
      if (other !== player && characters.get(other.id)) nearby.push({ id: other.id, name: other.name });
    });
    return nearby;
  }

  // The character id always comes from the server-side session, never from the client.
  function requireCharacterId(player: PlayerMp, event: string): number | undefined {
    const character = characters.get(player.id);
    if (!character) reportSuspicious(player, event, 'no character');
    return character?.id;
  }

  onRemote(ClientToServer.InventoryOpen, { args: [], rateLimit: RATE_LIMIT }, async (player) => {
    if (requireCharacterId(player, ClientToServer.InventoryOpen) === undefined) return;
    await sendInventory(player);
  });

  onRemote(
    ClientToServer.InventoryUse,
    { args: [slotCheck], rateLimit: RATE_LIMIT },
    async (player, slot) => {
      const characterId = requireCharacterId(player, ClientToServer.InventoryUse);
      if (characterId === undefined) return;

      const result = await inventory.use(characterId, slot);
      if (!mp.players.exists(player)) return;
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

      player.health = Math.min(player.health + result.heal, FULL_HEALTH);
      notify(player, 'success', `Использовано: ${ITEMS[result.itemKey].name}`);
      await sendInventory(player);
    },
  );

  onRemote(
    ClientToServer.InventoryMove,
    { args: [slotCheck, slotCheck], rateLimit: MOVE_RATE_LIMIT },
    async (player, fromSlot, toSlot) => {
      const characterId = requireCharacterId(player, ClientToServer.InventoryMove);
      if (characterId === undefined) return;

      const result = await inventory.move(characterId, fromSlot, toSlot);
      if (!mp.players.exists(player)) return;
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
      await sendInventory(player);
    },
  );

  onRemote(
    ClientToServer.InventoryDrop,
    { args: [slotCheck, quantityCheck], rateLimit: RATE_LIMIT },
    async (player, slot, quantity) => {
      const characterId = requireCharacterId(player, ClientToServer.InventoryDrop);
      if (characterId === undefined) return;

      const result = await inventory.drop(characterId, slot, quantity);
      if (!mp.players.exists(player)) return;
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

      notify(player, 'info', `Выброшено: ${ITEMS[result.itemKey].name} × ${result.quantity}`);
      await sendInventory(player);
    },
  );

  onRemote(
    ClientToServer.InventoryGive,
    { args: [playerIdCheck, slotCheck, quantityCheck], rateLimit: RATE_LIMIT },
    async (player, targetId, slot, quantity) => {
      const characterId = requireCharacterId(player, ClientToServer.InventoryGive);
      if (characterId === undefined) return;

      // Who is "nearby" is decided here from server-side positions, not taken from the UI's list.
      const target = mp.players.exists(targetId) ? mp.players.at(targetId) : undefined;
      const targetCharacter = target && characters.get(target.id);
      const near =
        target !== undefined &&
        target !== player &&
        target.dimension === player.dimension &&
        player.dist(target.position) <= GIVE_DISTANCE;
      if (!target || !targetCharacter || !near) return notify(player, 'error', ERROR_TEXT.invalid_target);

      const result = await inventory.give(characterId, targetCharacter.id, slot, quantity);
      if (!mp.players.exists(player)) return;
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);

      const what = `${ITEMS[result.itemKey].name} × ${result.quantity}`;
      notify(player, 'success', `Вы передали ${target.name}: ${what}`);
      await sendInventory(player);
      if (mp.players.exists(target)) {
        notify(target, 'info', `${player.name} передал вам: ${what}`);
        await sendInventory(target);
      }
    },
  );
}
