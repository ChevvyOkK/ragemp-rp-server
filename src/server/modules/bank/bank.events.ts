import { ATM_RADIUS, ATMS, type BankErrorCode, type BankView } from '../../../shared/bank';
import { ClientToServer, ServerToClient } from '../../../shared/events';
import { distance2d } from '../../../shared/jobs';
import { notify } from '../../core/notify';
import { onRemote, reportSuspicious } from '../../core/remote';
import { int, str } from '../../core/validation';
import { MAX_SINGLE_PAYMENT, type CharacterService } from '../character/character.service';
import type { BankService } from './bank.service';

const ERROR_TEXT: Record<BankErrorCode, string> = {
  not_at_atm: 'Подойдите к банкомату',
  invalid_amount: 'Сумма должна быть от $1 до $1 000 000',
  insufficient_funds: 'Недостаточно средств',
  recipient_not_found: 'Получатель не найден: укажите имя и фамилию персонажа',
  self_transfer: 'Нельзя перевести деньги самому себе',
};

const RATE_LIMIT = { limit: 5, windowMs: 5000 };
const amountCheck = int(1, MAX_SINGLE_PAYMENT);
const nameCheck = str(2, 16);

export function registerBankEvents(bank: BankService, characters: CharacterService): void {
  // The character id comes from the server-side session and the position from the server's view
  // of the player: the client can't pick whose account it uses or claim to stand at an ATM.
  function atmCharacterId(player: PlayerMp, event: string): number | undefined {
    const character = characters.get(player.id);
    if (!character) {
      reportSuspicious(player, event, 'no character');
      return undefined;
    }
    const atAtm =
      player.dimension === 0 && ATMS.some((atm) => distance2d(player.position, atm) <= ATM_RADIUS);
    if (!atAtm) {
      notify(player, 'error', ERROR_TEXT.not_at_atm);
      return undefined;
    }
    return character.id;
  }

  async function sendView(player: PlayerMp, characterId: number): Promise<void> {
    const history = await bank.history(characterId);
    const character = characters.get(player.id);
    if (!character || !mp.players.exists(player)) return;

    const view: BankView = { cash: character.cash, bank: character.bank, history };
    player.call(ServerToClient.Bank, [JSON.stringify(view)]);
    player.call(ServerToClient.MoneyChanged, [character.cash, character.bank]);
  }

  onRemote(ClientToServer.BankOpen, { args: [], rateLimit: RATE_LIMIT }, async (player) => {
    const characterId = atmCharacterId(player, ClientToServer.BankOpen);
    if (characterId !== undefined) await sendView(player, characterId);
  });

  onRemote(
    ClientToServer.BankDeposit,
    { args: [amountCheck], rateLimit: RATE_LIMIT },
    async (player, amount) => {
      const characterId = atmCharacterId(player, ClientToServer.BankDeposit);
      if (characterId === undefined) return;

      const result = await bank.deposit(characterId, amount);
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
      notify(player, 'success', `Внесено на счёт: $${amount}`);
      await sendView(player, characterId);
    },
  );

  onRemote(
    ClientToServer.BankWithdraw,
    { args: [amountCheck], rateLimit: RATE_LIMIT },
    async (player, amount) => {
      const characterId = atmCharacterId(player, ClientToServer.BankWithdraw);
      if (characterId === undefined) return;

      const result = await bank.withdraw(characterId, amount);
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
      notify(player, 'success', `Снято наличными: $${amount}`);
      await sendView(player, characterId);
    },
  );

  onRemote(
    ClientToServer.BankTransfer,
    { args: [nameCheck, nameCheck, amountCheck], rateLimit: RATE_LIMIT },
    async (player, firstName, lastName, amount) => {
      const characterId = atmCharacterId(player, ClientToServer.BankTransfer);
      if (characterId === undefined) return;

      const result = await bank.transfer(characterId, firstName, lastName, amount);
      if (!result.ok) return notify(player, 'error', ERROR_TEXT[result.error]);
      notify(player, 'success', `Переведено ${firstName} ${lastName}: $${amount}`);
      await sendView(player, characterId);

      // The recipient may be offline; if not, their HUD updates right away.
      mp.players.forEach((other) => {
        if (characters.get(other.id)?.id !== result.recipientId) return;
        other.call(ServerToClient.MoneyChanged, [result.recipientBalance.cash, result.recipientBalance.bank]);
        notify(other, 'info', `Перевод от ${player.name}: $${amount}`);
      });
    },
  );
}
