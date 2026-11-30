import { beforeEach, describe, expect, it } from 'vitest';
import { JailService, type JailStore, type Sentence } from '../../../../src/server/modules/jail/jail.service';

class FakeJailStore implements JailStore {
  readonly sentences = new Map<number, Sentence & { released: boolean }>();
  readonly saved: Array<{ id: number; remainingSeconds: number }> = [];

  async findActive(characterId: number) {
    return [...this.sentences.values()].find(
      (sentence) => sentence.characterId === characterId && !sentence.released,
    );
  }
  async saveRemaining(id: number, remainingSeconds: number) {
    this.saved.push({ id, remainingSeconds });
    const sentence = this.sentences.get(id);
    if (sentence && !sentence.released) sentence.remainingSeconds = remainingSeconds;
  }
  async release(id: number) {
    const sentence = this.sentences.get(id);
    if (sentence) sentence.released = true;
  }
}

const PLAYER = 1;
const CHARACTER = 10;

describe('JailService', () => {
  let now: number;
  let store: FakeJailStore;
  let jail: JailService;

  beforeEach(() => {
    now = 0;
    store = new FakeJailStore();
    store.sentences.set(1, {
      id: 1,
      characterId: CHARACTER,
      remainingSeconds: 120,
      reason: 'DM',
      released: false,
    });
    jail = new JailService(store, () => now);
  });

  it('loads an active sentence on spawn', async () => {
    expect(await jail.load(PLAYER, CHARACTER)).toMatchObject({ id: 1, remainingSeconds: 120 });
    expect(jail.isJailed(PLAYER)).toBe(true);
  });

  it('leaves a character without a sentence free', async () => {
    expect(await jail.load(PLAYER, 99)).toBeUndefined();
    expect(jail.isJailed(PLAYER)).toBe(false);
  });

  it('counts real elapsed time, however often the timer fires', async () => {
    await jail.load(PLAYER, CHARACTER);
    now += 30000;
    jail.tick();
    now += 15000;
    jail.tick();

    expect(jail.remainingSeconds(PLAYER)).toBe(75);
  });

  it('reports a finished sentence and releases it once', async () => {
    await jail.load(PLAYER, CHARACTER);
    now += 121000;

    expect(jail.tick()).toEqual([PLAYER]);
    await jail.release(PLAYER);
    expect(jail.tick()).toEqual([]);
    expect(store.sentences.get(1)?.released).toBe(true);
  });

  it('keeps the remaining time across a reconnect', async () => {
    await jail.load(PLAYER, CHARACTER);
    now += 50000;
    await jail.saveAndUntrack(PLAYER);

    // Offline time doesn't count.
    now += 3600000;
    await jail.load(2, CHARACTER);
    expect(jail.remainingSeconds(2)).toBe(70);
  });

  it('saves every online sentence', async () => {
    await jail.load(PLAYER, CHARACTER);
    now += 10000;
    await jail.saveAll();

    expect(store.saved).toEqual([{ id: 1, remainingSeconds: 110 }]);
  });
});
