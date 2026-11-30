<script setup lang="ts">
import { ref } from 'vue';
import type { BankView } from '../shared/bank';
import { ClientToCef, type CefScreen } from '../shared/events';
import type { InventoryView } from '../shared/items';
import { onClientEvent } from './bridge';
import AuthScreen from './components/AuthScreen.vue';
import BankScreen from './components/BankScreen.vue';
import CharacterCreator from './components/CharacterCreator.vue';
import InventoryScreen from './components/InventoryScreen.vue';
import MoneyHud from './components/MoneyHud.vue';
import ToastList from './components/ToastList.vue';

// Outside the game (`npm run dev:cef`) a screen can be opened for layout work: /?screen=bank
const devPreview = import.meta.env.DEV && !window.mp;

function initialScreen(): CefScreen {
  if (!devPreview) return 'none';
  return (new URLSearchParams(location.search).get('screen') as CefScreen | null) ?? 'none';
}

const screen = ref<CefScreen>(initialScreen());

// Screen data is kept here, not in the screens: it may arrive just before the screen is mounted.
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
const bank = ref<BankView>(
  devPreview
    ? {
        cash: 1240,
        bank: 18350,
        history: [
          {
            id: 3,
            kind: 'bank',
            amount: -2500,
            balanceAfter: 18350,
            reason: 'transfer_out',
            counterpartyName: 'Jane Doe',
            createdAt: '2026-11-30T18:10:00Z',
          },
          {
            id: 2,
            kind: 'cash',
            amount: 3450,
            balanceAfter: 1240,
            reason: 'job_courier',
            counterpartyName: null,
            createdAt: '2026-11-30T17:42:00Z',
          },
          {
            id: 1,
            kind: 'bank',
            amount: 5000,
            balanceAfter: 5000,
            reason: 'starting',
            counterpartyName: null,
            createdAt: '2026-11-29T12:00:00Z',
          },
        ],
      }
    : { cash: 0, bank: 0, history: [] },
);

onClientEvent(ClientToCef.Screen, (next: CefScreen) => {
  screen.value = next;
});

// Payloads come from our own server via the client, so parsing them without a schema is fine.
onClientEvent(ClientToCef.Inventory, (rawView: string) => {
  inventory.value = JSON.parse(rawView) as InventoryView;
});

onClientEvent(ClientToCef.Bank, (rawView: string) => {
  bank.value = JSON.parse(rawView) as BankView;
});
</script>

<template>
  <AuthScreen v-if="screen === 'auth'" />
  <CharacterCreator v-else-if="screen === 'creator'" />
  <InventoryScreen v-else-if="screen === 'inventory'" :view="inventory" />
  <BankScreen v-else-if="screen === 'bank'" :view="bank" />
  <!-- Always mounted so it never misses a balance update while hidden. -->
  <MoneyHud :visible="screen === 'none'" />
  <ToastList />
</template>
