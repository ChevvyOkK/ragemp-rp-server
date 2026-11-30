<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { BankView, LedgerEntry, MoneyReason } from '../../shared/bank';
import { CefToClient } from '../../shared/events';
import { callClient } from '../bridge';

defineProps<{ view: BankView }>();

type Tab = 'deposit' | 'withdraw' | 'transfer';

const REASON_TEXT: Record<MoneyReason, string> = {
  starting: 'Стартовый капитал',
  job_courier: 'Зарплата курьера',
  admin_give: 'Выдано администрацией',
  bank_deposit: 'Пополнение счёта',
  bank_withdraw: 'Снятие наличных',
  transfer_out: 'Перевод',
  transfer_in: 'Входящий перевод',
};

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

const tab = ref<Tab>('deposit');
const amount = ref<number | null>(null);
const firstName = ref('');
const lastName = ref('');

function describe(entry: LedgerEntry): string {
  const text = REASON_TEXT[entry.reason];
  return entry.counterpartyName ? `${text}: ${entry.counterpartyName}` : text;
}

function submit(): void {
  // Only a sanity check for the form; the server validates the amount and the recipient again.
  if (!amount.value || amount.value < 1 || !Number.isInteger(amount.value)) return;

  if (tab.value === 'deposit') callClient(CefToClient.BankDeposit, amount.value);
  else if (tab.value === 'withdraw') callClient(CefToClient.BankWithdraw, amount.value);
  else callClient(CefToClient.BankTransfer, firstName.value.trim(), lastName.value.trim(), amount.value);
  amount.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') callClient(CefToClient.BankClose);
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="backdrop">
    <section class="bank">
      <header class="header">
        <h1 class="title">Банк</h1>
        <button type="button" class="close" @click="callClient(CefToClient.BankClose)">✕</button>
      </header>

      <div class="balances">
        <div class="balance">
          <span class="balance__label">Наличные</span>
          <span class="balance__value">{{ money.format(view.cash) }}</span>
        </div>
        <div class="balance">
          <span class="balance__label">На счёте</span>
          <span class="balance__value balance__value--bank">{{ money.format(view.bank) }}</span>
        </div>
      </div>

      <div class="tabs">
        <button
          type="button"
          class="tab"
          :class="{ 'tab--active': tab === 'deposit' }"
          @click="tab = 'deposit'"
        >
          Пополнить
        </button>
        <button
          type="button"
          class="tab"
          :class="{ 'tab--active': tab === 'withdraw' }"
          @click="tab = 'withdraw'"
        >
          Снять
        </button>
        <button
          type="button"
          class="tab"
          :class="{ 'tab--active': tab === 'transfer' }"
          @click="tab = 'transfer'"
        >
          Перевести
        </button>
      </div>

      <form class="form" @submit.prevent="submit">
        <div v-if="tab === 'transfer'" class="row">
          <input v-model="firstName" class="input" maxlength="16" placeholder="Имя получателя" />
          <input v-model="lastName" class="input" maxlength="16" placeholder="Фамилия" />
        </div>
        <div class="row">
          <input v-model.number="amount" class="input" type="number" min="1" placeholder="Сумма, $" />
          <button type="submit" class="submit">OK</button>
        </div>
      </form>

      <h2 class="subtitle">История операций</h2>
      <ul class="history">
        <li v-for="entry in view.history" :key="entry.id" class="entry">
          <div class="entry__text">
            <span>{{ describe(entry) }}</span>
            <span class="entry__date"
              >{{ date.format(new Date(entry.createdAt)) }} ·
              {{ entry.kind === 'cash' ? 'наличные' : 'счёт' }}</span
            >
          </div>
          <span class="entry__amount" :class="entry.amount > 0 ? 'entry__amount--in' : 'entry__amount--out'">
            {{ entry.amount > 0 ? '+' : '−' }}{{ money.format(Math.abs(entry.amount)) }}
          </span>
        </li>
        <li v-if="view.history.length === 0" class="empty">Операций пока нет</li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}

.bank {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 480px;
  max-height: 90vh;
  padding: 24px;
  border-radius: 12px;
  background: rgba(18, 20, 26, 0.95);
  color: #f2f3f5;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title {
  margin: 0;
  font-size: 22px;
}

.close {
  border: 0;
  background: transparent;
  color: #a9adb8;
  font-size: 18px;
  cursor: pointer;
}

.balances {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.balance {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
}

.balance__label {
  color: #a9adb8;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.balance__value {
  color: #6fe39a;
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.balance__value--bank {
  color: #8fb6ff;
}

.tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
}

.tab {
  flex: 1;
  padding: 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #a9adb8;
  font: inherit;
  cursor: pointer;
}

.tab--active {
  background: #4c8dff;
  color: #fff;
}

.form,
.row {
  display: flex;
  gap: 8px;
}

.form {
  flex-direction: column;
}

.input {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  color: #f2f3f5;
  font: inherit;
  outline: none;
}

.input:focus {
  border-color: #4c8dff;
}

.submit {
  padding: 10px 18px;
  border: 0;
  border-radius: 6px;
  background: #4c8dff;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.subtitle {
  margin: 4px 0 0;
  color: #a9adb8;
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.history {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.03);
  font-size: 14px;
}

.entry__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.entry__date {
  color: #a9adb8;
  font-size: 12px;
}

.entry__amount {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.entry__amount--in {
  color: #6fe39a;
}

.entry__amount--out {
  color: #ff7b7b;
}

.empty {
  color: #a9adb8;
  font-size: 13px;
}
</style>
