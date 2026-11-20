<script setup lang="ts">
import { ref } from 'vue';
import { ClientToCef, type Notification } from '../../shared/events';
import { onClientEvent } from '../bridge';

interface Toast extends Notification {
  id: number;
}

const TOAST_LIFETIME_MS = 5000;

const toasts = ref<Toast[]>([]);
let nextId = 1;

onClientEvent(ClientToCef.Notify, (notification: Notification) => {
  const id = nextId++;
  toasts.value.push({ ...notification, id });
  setTimeout(() => {
    toasts.value = toasts.value.filter((toast) => toast.id !== id);
  }, TOAST_LIFETIME_MS);
});
</script>

<template>
  <TransitionGroup name="toast" tag="ul" class="toasts">
    <li v-for="toast in toasts" :key="toast.id" class="toast" :class="`toast--${toast.kind}`">
      {{ toast.text }}
    </li>
  </TransitionGroup>
</template>

<style scoped>
.toasts {
  position: fixed;
  /* Below the money HUD. */
  top: 96px;
  right: 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 320px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.toast {
  padding: 12px 16px;
  border-left: 4px solid var(--accent);
  border-radius: 6px;
  background: rgba(18, 20, 26, 0.92);
  color: #f2f3f5;
  font-size: 14px;
  line-height: 1.4;
}

.toast--info {
  --accent: #4c8dff;
}
.toast--success {
  --accent: #3ccf7a;
}
.toast--error {
  --accent: #ff5c5c;
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 0.2s,
    transform 0.2s;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(16px);
}
</style>
