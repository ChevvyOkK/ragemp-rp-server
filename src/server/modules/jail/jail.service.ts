export interface Sentence {
  id: number;
  characterId: number;
  remainingSeconds: number;
  reason: string;
}

// Implemented by JailRepository.
export interface JailStore {
  findActive(characterId: number): Promise<Sentence | undefined>;
  /** Ignored for a sentence that has already been released. */
  saveRemaining(sentenceId: number, remainingSeconds: number): Promise<void>;
  release(sentenceId: number): Promise<void>;
}

interface Tracked extends Sentence {
  lastTickAt: number;
}

// Time is served only while the player is online, like "demorgan" on RP servers: quitting pauses
// the sentence instead of letting it run out offline.
export class JailService {
  // Keyed by player id: the sentences of players currently on the server.
  private readonly tracked = new Map<number, Tracked>();

  constructor(
    private readonly store: JailStore,
    private readonly now: () => number = Date.now,
  ) {}

  async load(playerId: number, characterId: number): Promise<Sentence | undefined> {
    const sentence = await this.store.findActive(characterId);
    if (sentence) this.track(playerId, sentence);
    return sentence;
  }

  track(playerId: number, sentence: Sentence): void {
    this.tracked.set(playerId, { ...sentence, lastTickAt: this.now() });
  }

  untrack(playerId: number): void {
    this.tracked.delete(playerId);
  }

  isJailed(playerId: number): boolean {
    return this.tracked.has(playerId);
  }

  remainingSeconds(playerId: number): number {
    return Math.ceil(this.tracked.get(playerId)?.remainingSeconds ?? 0);
  }

  /**
   * Counts down by the real time elapsed since the previous tick, not by the number of ticks:
   * a delayed or skipped timer can't make a sentence longer or shorter.
   * Returns the players whose time is up; they still have to be released.
   */
  tick(): number[] {
    const now = this.now();
    const done: number[] = [];
    for (const [playerId, sentence] of this.tracked) {
      sentence.remainingSeconds = Math.max(sentence.remainingSeconds - (now - sentence.lastTickAt) / 1000, 0);
      sentence.lastTickAt = now;
      if (sentence.remainingSeconds === 0) done.push(playerId);
    }
    return done;
  }

  // Removed from tracking before the await, so the next tick can't release the same sentence twice.
  async release(playerId: number): Promise<void> {
    const sentence = this.tracked.get(playerId);
    if (!sentence) return;
    this.tracked.delete(playerId);
    await this.store.release(sentence.id);
  }

  async saveAndUntrack(playerId: number): Promise<void> {
    this.tick();
    const sentence = this.tracked.get(playerId);
    if (!sentence) return;
    this.tracked.delete(playerId);
    await this.store.saveRemaining(sentence.id, Math.ceil(sentence.remainingSeconds));
  }

  async saveAll(): Promise<void> {
    this.tick();
    await Promise.all(
      [...this.tracked.values()].map((sentence) =>
        this.store.saveRemaining(sentence.id, Math.ceil(sentence.remainingSeconds)),
      ),
    );
  }
}
