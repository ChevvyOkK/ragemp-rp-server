<script setup lang="ts">
import { ref } from 'vue';
import { ClientToCef } from '../../shared/events';
import { onClientEvent } from '../bridge';

defineProps<{ visible: boolean }>();

const formatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

// Display only: the balance comes from the server after every change.
const cash = ref<number | null>(null);
const bank = ref(0);

onClientEvent(ClientToCef.Money, (newCash: number, newBank: number) => {
  cash.value = newCash;
  bank.value = newBank;
});
</script>

<template>
  <div v-if="visible && cash !== null" class="money">
    <div class="money__row">
      <span class="money__label">Наличные</span>
      <span class="money__value">{{ formatter.format(cash) }}</span>
    </div>
    <div class="money__row">
      <span class="money__label">Банк</span>
      <span class="money__value money__value--bank">{{ formatter.format(bank) }}</span>
    </div>
  </div>
</template>

<style scoped>
.money {
  position: fixed;
  top: 24px;
  right: 24px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: right;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}

.money__row {
  display: flex;
  gap: 10px;
  align-items: baseline;
  justify-content: flex-end;
}

.money__label {
  color: rgba(255, 255, 255, 0.7);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.money__value {
  color: #6fe39a;
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.money__value--bank {
  color: #8fb6ff;
  font-size: 16px;
}
</style>
