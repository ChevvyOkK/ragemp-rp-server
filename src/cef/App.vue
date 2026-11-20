<script setup lang="ts">
import { ref } from 'vue';
import { ClientToCef, type CefScreen } from '../shared/events';
import { onClientEvent } from './bridge';
import AuthScreen from './components/AuthScreen.vue';
import CharacterCreator from './components/CharacterCreator.vue';
import MoneyHud from './components/MoneyHud.vue';
import ToastList from './components/ToastList.vue';

// Outside the game (`npm run dev:cef`) a screen can be opened for layout work: /?screen=creator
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
  <CharacterCreator v-else-if="screen === 'creator'" />
  <!-- Always mounted so it never misses a balance update while hidden. -->
  <MoneyHud :visible="screen === 'none'" />
  <ToastList />
</template>
