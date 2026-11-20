import { onUnmounted, ref } from 'vue';

const RESPONSE_TIMEOUT_MS = 10000;

// The server silently drops malformed or rate-limited requests, so a form must not wait forever:
// after a timeout it unlocks itself and reports that the server did not answer.
export function usePendingRequest(onTimeout: () => void) {
  const pending = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function start(): void {
    pending.value = true;
    timer = setTimeout(() => {
      pending.value = false;
      onTimeout();
    }, RESPONSE_TIMEOUT_MS);
  }

  function finish(): void {
    clearTimeout(timer);
    pending.value = false;
  }

  onUnmounted(() => clearTimeout(timer));

  return { pending, start, finish };
}
