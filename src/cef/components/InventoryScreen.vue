<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { CefToClient } from '../../shared/events';
import { INVENTORY_SLOTS, ITEMS, type InventorySlot, type InventoryView } from '../../shared/items';
import { callClient } from '../bridge';

const props = defineProps<{ view: InventoryView }>();

const selectedSlot = ref<number | null>(null);
const quantity = ref(1);
const targetId = ref<number | null>(null);

const cells = computed(() => {
  const bySlot = new Map(props.view.slots.map((stack) => [stack.slot, stack]));
  return Array.from({ length: INVENTORY_SLOTS }, (_, slot) => ({ slot, stack: bySlot.get(slot) }));
});

const selected = computed<InventorySlot | undefined>(() =>
  props.view.slots.find((stack) => stack.slot === selectedSlot.value),
);

// Fresh contents from the server: drop a selection that no longer exists, keep the amount in range.
watch(
  () => props.view,
  () => {
    if (!selected.value) selectedSlot.value = null;
    else quantity.value = Math.min(Math.max(quantity.value, 1), selected.value.quantity);
    if (!props.view.nearby.some((player) => player.id === targetId.value)) targetId.value = null;
  },
);

function select(slot: number): void {
  selectedSlot.value = slot;
  quantity.value = 1;
}

function use(): void {
  if (selected.value) callClient(CefToClient.InventoryUse, selected.value.slot);
}

function drop(): void {
  if (selected.value) callClient(CefToClient.InventoryDrop, selected.value.slot, quantity.value);
}

function give(): void {
  if (selected.value && targetId.value !== null) {
    callClient(CefToClient.InventoryGive, targetId.value, selected.value.slot, quantity.value);
  }
}

// Drag & drop only says "from slot A to slot B"; the server decides whether that means a move,
// a merge or a swap, and the grid redraws from the contents it sends back.
const draggedSlot = ref<number | null>(null);
const hoveredSlot = ref<number | null>(null);

function onDragStart(slot: number): void {
  draggedSlot.value = slot;
}

function onDrop(toSlot: number): void {
  const fromSlot = draggedSlot.value;
  draggedSlot.value = null;
  hoveredSlot.value = null;
  if (fromSlot === null || fromSlot === toSlot) return;
  callClient(CefToClient.InventoryMove, fromSlot, toSlot);
  if (selectedSlot.value === fromSlot) selectedSlot.value = toSlot;
}

function onDragEnd(): void {
  draggedSlot.value = null;
  hoveredSlot.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') callClient(CefToClient.InventoryClose);
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="backdrop">
    <section class="inventory">
      <header class="header">
        <h1 class="title">Инвентарь</h1>
        <button type="button" class="close" @click="callClient(CefToClient.InventoryClose)">✕</button>
      </header>

      <ul class="grid">
        <li
          v-for="cell in cells"
          :key="cell.slot"
          class="cell"
          :class="{
            'cell--selected': cell.slot === selectedSlot,
            'cell--empty': !cell.stack,
            'cell--dragging': cell.slot === draggedSlot,
            'cell--drop-target': cell.slot === hoveredSlot && cell.slot !== draggedSlot,
          }"
          :draggable="Boolean(cell.stack)"
          @click="cell.stack && select(cell.slot)"
          @dragstart="onDragStart(cell.slot)"
          @dragenter.prevent="hoveredSlot = cell.slot"
          @dragover.prevent
          @drop.prevent="onDrop(cell.slot)"
          @dragend="onDragEnd"
        >
          <template v-if="cell.stack">
            <span class="cell__name">{{ ITEMS[cell.stack.itemKey].name }}</span>
            <span class="cell__quantity">×{{ cell.stack.quantity }}</span>
          </template>
        </li>
      </ul>

      <div v-if="selected" class="actions">
        <div class="actions__row">
          <strong>{{ ITEMS[selected.itemKey].name }}</strong>
          <label class="amount">
            Кол-во
            <input v-model.number="quantity" type="number" min="1" :max="selected.quantity" />
          </label>
        </div>

        <div class="actions__row">
          <button v-if="ITEMS[selected.itemKey].heal" type="button" class="button" @click="use">
            Использовать
          </button>
          <button type="button" class="button button--danger" @click="drop">Выбросить</button>
        </div>

        <div class="actions__row">
          <select v-model="targetId" class="target" :disabled="view.nearby.length === 0">
            <option :value="null" disabled>
              {{ view.nearby.length ? 'Кому передать' : 'Рядом никого нет' }}
            </option>
            <option v-for="player in view.nearby" :key="player.id" :value="player.id">
              {{ player.name }}
            </option>
          </select>
          <button type="button" class="button" :disabled="targetId === null" @click="give">Передать</button>
        </div>
      </div>
      <p v-else class="hint">Выберите предмет</p>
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

.inventory {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 520px;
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

.grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cell {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 76px;
  padding: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  cursor: pointer;
}

.cell--empty {
  cursor: default;
  background: rgba(255, 255, 255, 0.02);
}

.cell--dragging {
  opacity: 0.4;
}

.cell--drop-target {
  border-style: dashed;
  border-color: #6fe39a;
}

.cell--selected {
  border-color: #4c8dff;
  background: rgba(76, 141, 255, 0.15);
}

.cell__name {
  font-size: 13px;
  font-weight: 600;
}

.cell__quantity {
  align-self: flex-end;
  color: #a9adb8;
  font-size: 12px;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.actions__row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.amount {
  display: flex;
  gap: 8px;
  align-items: center;
  color: #a9adb8;
  font-size: 13px;
}

.amount input,
.target {
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  color: #f2f3f5;
  font: inherit;
}

.amount input {
  width: 72px;
}

.target {
  flex: 1;
}

.button {
  flex: 1;
  padding: 10px;
  border: 0;
  border-radius: 6px;
  background: #4c8dff;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.button:disabled {
  opacity: 0.5;
  cursor: default;
}

.button--danger {
  background: #d9534f;
}

.hint {
  margin: 0;
  color: #a9adb8;
  font-size: 13px;
}
</style>
