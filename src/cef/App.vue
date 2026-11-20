<script setup lang="ts">
import { ref } from 'vue';
import { ClientToCef, type CefScreen } from '../shared/events';
import { onClientEvent } from './bridge';
import AuthScreen from './components/AuthScreen.vue';
import ToastList from './components/ToastList.vue';

// Outside the game (`npm run dev:cef`) a screen can be opened for layout work: /?screen=auth
function initialScreen(): CefScreen {
  if (!import.meta.env.DEV) return 'none';
  return (new URLSearchParams(location.search).get('screen') as CefScreen | null) ?? 'none';
}

const screen = ref<CefScreen>(initialScreen());

onClientEvent(ClientToCef.Screen, (next: CefScreen) => {
  screen.value = next;
});
</script>

<template>
  <AuthScreen v-if="screen === 'auth'" />
  <ToastList />
</template>
