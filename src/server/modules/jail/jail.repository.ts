import type { Db } from '../../core/db';
import type { JailStore, Sentence } from './jail.service';

export class JailRepository implements JailStore {
  constructor(private readonly db: Db) {}

  async findActive(characterId: number): Promise<Sentence | undefined> {
    const row = await this.db
      .selectFrom('jail_sentences')
      .select(['id', 'character_id', 'remaining_seconds', 'reason'])
      .where('character_id', '=', characterId)
      .where('released_at', 'is', null)
      .orderBy('id', 'desc')
      .executeTakeFirst();

    return (
      row && {
        id: row.id,
        characterId: row.character_id,
        remainingSeconds: row.remaining_seconds,
        reason: row.reason,
      }
    );
  }

  // `released_at IS NULL`: a late save from the timer must not bring a sentence that an admin has
  // just ended (/unjail) back to life.
  async saveRemaining(sentenceId: number, remainingSeconds: number): Promise<void> {
    await this.db
      .updateTable('jail_sentences')
      .set({ remaining_seconds: remainingSeconds })
      .where('id', '=', sentenceId)
      .where('released_at', 'is', null)
      .execute();
  }

  async release(sentenceId: number): Promise<void> {
    await this.db
      .updateTable('jail_sentences')
      .set({ remaining_seconds: 0, released_at: new Date() })
      .where('id', '=', sentenceId)
      .where('released_at', 'is', null)
      .execute();
  }
}
