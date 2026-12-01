import { describe, expect, it, vi } from 'vitest';
import {
  createPooledHasher,
  type HashRequest,
  type HashResponse,
  type HashWorker,
  type PasswordHasher,
} from '../../../../src/server/modules/auth/auth.password';

/** A worker that answers only when the test says so. */
function fakeWorker() {
  const listeners: { message?: (m: HashResponse) => void; error?: (e: Error) => void } = {};
  const received: HashRequest[] = [];
  const worker: HashWorker = {
    postMessage: (m) => received.push(m),
    on: ((event: 'message' | 'error', listener: never) => {
      listeners[event] = listener;
    }) as HashWorker['on'],
  };
  return {
    worker,
    received,
    reply: (m: HashResponse) => listeners.message?.(m),
    crash: (e: Error) => listeners.error?.(e),
  };
}

const fallback = (): PasswordHasher => ({
  hash: vi.fn(async (p: string) => `inline:${p}`),
  verify: vi.fn(async () => true),
});

describe('createPooledHasher', () => {
  it('sends work to a worker and resolves with its answer', async () => {
    const w = fakeWorker();
    const hasher = createPooledHasher(() => w.worker, 1, 10, fallback());
    const pending = hasher.hash('secret');
    expect(w.received).toEqual([{ id: 0, op: 'hash', password: 'secret', rounds: 10 }]);
    w.reply({ id: 0, result: '$2a$hash' });
    await expect(pending).resolves.toBe('$2a$hash');
  });

  it('gives the next job to the least busy worker', () => {
    const a = fakeWorker();
    const b = fakeWorker();
    const queue = [a.worker, b.worker];
    const hasher = createPooledHasher(() => queue.shift()!, 2, 10, fallback());
    void hasher.verify('one', 'h');
    void hasher.verify('two', 'h');
    expect(a.received).toHaveLength(1);
    expect(b.received).toHaveLength(1);
  });

  it('rejects jobs of a crashed worker and routes later ones to the survivors', async () => {
    const a = fakeWorker();
    const b = fakeWorker();
    const queue = [a.worker, b.worker];
    const hasher = createPooledHasher(() => queue.shift()!, 2, 10, fallback());
    const lost = hasher.hash('x');
    a.crash(new Error('boom'));
    await expect(lost).rejects.toThrow('boom');
    void hasher.hash('y');
    expect(b.received.map((r) => r.password)).toEqual(['y']);
  });

  it('falls back to the inline hasher when no worker can start', async () => {
    const inline = fallback();
    const hasher = createPooledHasher(
      () => {
        throw new Error('threads disabled');
      },
      2,
      10,
      inline,
    );
    await expect(hasher.hash('pw')).resolves.toBe('inline:pw');
    expect(inline.hash).toHaveBeenCalledWith('pw');
  });

  it('passes worker errors through as rejections', async () => {
    const w = fakeWorker();
    const hasher = createPooledHasher(() => w.worker, 1, 10, fallback());
    const pending = hasher.verify('pw', 'bad');
    w.reply({ id: 0, error: 'Invalid salt' });
    await expect(pending).rejects.toThrow('Invalid salt');
  });
});
