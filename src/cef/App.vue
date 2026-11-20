<script setup lang="ts">
import { ref } from 'vue';
import { ClientToCef, type CefScreen } from '../shared/events';
import type { InventoryView } from '../shared/items';
import { onClientEvent } from './bridge';
import AuthScreen from './components/AuthScreen.vue';
import CharacterCreator from './components/CharacterCreator.vue';
import InventoryScreen from './components/InventoryScreen.vue';
import MoneyHud from './components/MoneyHud.vue';
import ToastList from './components/ToastList.vue';

// Outside the game (`npm run dev:cef`) a screen can be opened for layout work: /?screen=inventory
const devPreview = import.meta.env.DEV && !window.mp;

function initialScreen(): CefScreen {
  if (!devPreview) return 'none';
  return (new URLSearchParams(location.search).get('screen') as CefScreen | null) ?? 'none';
}

const screen = ref<CefScreen>(initialScreen());
// Kept here, not in InventoryScreen: contents may arrive just before the screen is mounted.
const inventory = ref<InventoryView>(
  devPreview
    ? {
        slots: [
          { slot: 0, itemKey: 'phone', quantity: 1 },
          { slot: 1, itemKey: 'water', quantity: 3 },
          { slot: 4, itemKey: 'burger', quantity: 2 },
        ],
        nearby: [{ id: 7, name: 'Jane Doe' }],
      }
    : { slots: [], nearby: [] },
);

onClientEvent(ClientToCef.Screen, (next: CefScreen) => {
  screen.value = next;
});

// The payload comes from our own server via the client, so parsing it without a schema is fine.
onClientEvent(ClientToCef.Inventory, (rawView: string) => {
  inventory.value = JSON.parse(rawView) as InventoryView;
});
</script>

<template>
  <AuthScreen v-if="screen === 'auth'" />
  <CharacterCreator v-else-if="screen === 'creator'" />
  <InventoryScreen v-else-if="screen === 'inventory'" :view="inventory" />
  <!-- Always mounted so it never misses a balance update while hidden. -->
  <MoneyHud :visible="screen === 'none'" />
  <ToastList />
</template>
