import bcrypt from 'bcryptjs';
import { parentPort } from 'worker_threads';
import type { HashRequest, HashResponse } from './auth.password';

// Runs off the main thread, so the blocking sync API is the cheapest choice here.
parentPort?.on('message', (request: HashRequest) => {
  let response: HashResponse;
  try {
    response =
      request.op === 'hash'
        ? { id: request.id, result: bcrypt.hashSync(request.password, request.rounds) }
        : { id: request.id, result: bcrypt.compareSync(request.password, request.hash) };
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
  parentPort?.postMessage(response);
});
