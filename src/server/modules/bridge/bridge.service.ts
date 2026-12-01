import type { Publisher } from './bridge.connection';
import type { ToGameMessage } from './bridge.messages';

export interface BridgeStore {
  /** Idempotent: writing the same tag twice leaves the same row. */
  setDiscordTag(accountId: number, discordTag: string): Promise<void>;
}

/** The online players, as far as the bridge needs them. All return false when nobody matched. */
export interface PlayerDirectory {
  notifyCharacter(characterId: number, text: string): boolean;
  notifyAccount(accountId: number, text: string): boolean;
  kickAccount(accountId: number, reason: string): boolean;
  jailCharacter(characterId: number, minutes: number, reason: string): boolean;
  unjailCharacter(characterId: number): boolean;
}

// How many message ids to remember for redelivery detection. A redelivery follows a crash or a
// reconnect within seconds, so a few hundred recent ids are plenty.
const REMEMBERED_IDS = 500;

// Handles what the Discord bot sent to the game. Delivery is at-least-once, so every case is safe to
// run twice: the database write is an overwrite, and the player-facing text is shown once per message id.
export class BridgeService {
  private readonly seen = new Set<string>();

  constructor(
    private readonly store: BridgeStore,
    private readonly players: PlayerDirectory,
    private readonly publisher: Publisher,
  ) {}

  async handle(message: ToGameMessage): Promise<void> {
    switch (message.type) {
      case 'report.reply': {
        const { reportId, characterId, adminName, text } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        const shown = this.players.notifyCharacter(
          characterId,
          `[Репорт #${reportId}] ${adminName}: ${text}`,
        );
        if (!shown) await this.reportUndelivered(message.id, reportId);
        return;
      }
      case 'report.closed': {
        const { reportId, characterId, adminName } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        this.players.notifyCharacter(characterId, `Репорт #${reportId} закрыт: ${adminName}`);
        return;
      }
      case 'link.confirmed': {
        const { accountId, discordTag } = message.payload;
        await this.store.setDiscordTag(accountId, discordTag);
        if (this.alreadyHandled(message.id)) return;
        this.players.notifyAccount(accountId, `Аккаунт привязан к Discord: ${discordTag}`);
        return;
      }
      case 'admin.kick': {
        const { accountId, adminLogin, reason } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        this.players.kickAccount(accountId, `Кик (${adminLogin}): ${reason}`);
        return;
      }
      case 'admin.ban': {
        const { accountId, adminLogin, reason } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        this.players.kickAccount(accountId, `Бан (${adminLogin}): ${reason}`);
        return;
      }
      case 'admin.jail': {
        const { characterId, minutes, reason } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        this.players.jailCharacter(characterId, minutes, reason);
        return;
      }
      case 'admin.unjail': {
        const { characterId } = message.payload;
        if (this.alreadyHandled(message.id)) return;
        this.players.unjailCharacter(characterId);
        return;
      }
    }
  }

  // Throws when the broker refuses, so the inbox message is retried instead of the reply being lost.
  // The id is forgotten first: the retry must run the whole handler again.
  private async reportUndelivered(messageId: string, reportId: number): Promise<void> {
    const sent = await this.publisher.publish('report.reply_undelivered', { reportId });
    if (sent) return;
    this.seen.delete(messageId);
    throw new Error(`Could not publish report.reply_undelivered for report ${reportId}`);
  }

  private alreadyHandled(messageId: string): boolean {
    if (this.seen.has(messageId)) return true;
    this.seen.add(messageId);
    if (this.seen.size > REMEMBERED_IDS) {
      this.seen.delete(this.seen.values().next().value as string);
    }
    return false;
  }
}
