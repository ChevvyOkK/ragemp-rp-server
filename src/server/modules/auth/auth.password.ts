import bcrypt from 'bcryptjs';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

// bcryptjs is pure JS: native bcrypt/argon2 would need a compiled addon matching RAGE MP's embedded Node.
// Its async API yields between chunks, but the CPU time still lands on the main thread that serves every
// player: under load it inflated tail latency of all gameplay calls (see rp-loadtest), hence the pool below.
export function createBcryptHasher(rounds: number): PasswordHasher {
  return {
    hash: (password) => bcrypt.hash(password, rounds),
    verify: (password, hash) => bcrypt.compare(password, hash),
  };
}

export type HashRequest =
  | { id: number; op: 'hash'; password: string; rounds: number }
  | { id: number; op: 'verify'; password: string; hash: string };

// Distributes over the union: a plain Omit would merge both variants into their common keys.
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

export type HashResponse = { id: number; result?: string | boolean; error?: string };

/** The part of worker_threads.Worker the pool uses, so tests can swap in a fake. */
export interface HashWorker {
  postMessage(message: HashRequest): void;
  on(event: 'message', listener: (message: HashResponse) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
}

interface Slot {
  worker: HashWorker;
  pending: Map<number, { resolve: (value: string | boolean) => void; reject: (error: Error) => void }>;
  alive: boolean;
}

/**
 * bcrypt on a pool of worker threads. The chunked async API above still spends its CPU on the one
 * thread that serves every player: rp-loadtest measured p95 of all gameplay calls at 190 ms with
 * rounds=10 inline versus under 5 ms with hashing moved off the main thread.
 *
 * Workers that fail to start or crash are dropped; with none left the pool degrades to `fallback`,
 * so a login keeps working even if the host restricts threads.
 */
export function createPooledHasher(
  spawn: () => HashWorker,
  threads: number,
  rounds: number,
  fallback: PasswordHasher,
): PasswordHasher {
  const slots: Slot[] = [];
  for (let i = 0; i < threads; i++) {
    let worker: HashWorker;
    try {
      worker = spawn();
    } catch {
      continue;
    }
    const slot: Slot = { worker, pending: new Map(), alive: true };
    worker.on('message', ({ id, result, error }) => {
      const task = slot.pending.get(id);
      if (!task) return;
      slot.pending.delete(id);
      if (error !== undefined) task.reject(new Error(error));
      else task.resolve(result as string | boolean);
    });
    worker.on('error', (error) => {
      slot.alive = false;
      for (const task of slot.pending.values()) task.reject(error);
      slot.pending.clear();
    });
    slots.push(slot);
  }

  let nextId = 0;
  const call = (request: WithoutId<HashRequest>): Promise<string | boolean> | null => {
    const alive = slots.filter((s) => s.alive);
    if (alive.length === 0) return null;
    // Least busy first, so one slow compare does not queue the next login behind it.
    const target = alive.reduce((best, s) => (s.pending.size < best.pending.size ? s : best));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      target.pending.set(id, { resolve, reject });
      target.worker.postMessage({ id, ...request } as HashRequest);
    });
  };

  return {
    hash: async (password) => {
      const job = call({ op: 'hash', password, rounds });
      return job ? ((await job) as string) : fallback.hash(password);
    },
    verify: async (password, hash) => {
      const job = call({ op: 'verify', password, hash });
      return job ? ((await job) as boolean) : fallback.verify(password, hash);
    },
  };
}
