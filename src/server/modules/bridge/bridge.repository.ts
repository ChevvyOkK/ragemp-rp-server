import type { Db } from '../../core/db';
import type { BridgeStore } from './bridge.service';

export class BridgeRepository implements BridgeStore {
  constructor(private readonly db: Db) {}

  async setDiscordTag(accountId: number, discordTag: string): Promise<void> {
    await this.db
      .updateTable('accounts')
      .set({ discord_tag: discordTag })
      .where('id', '=', accountId)
      .execute();
  }
}
