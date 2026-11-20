<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import {
  APPEARANCE_LIMITS,
  NAME_PATTERN,
  type Appearance,
  type CharacterDraft,
  type CharacterErrorCode,
  type Gender,
} from '../../shared/character';
import { CefToClient, ClientToCef } from '../../shared/events';
import { callClient, onClientEvent } from '../bridge';
import { characterErrorText } from '../character-errors';
import { usePendingRequest } from '../use-pending-request';

const SLIDERS: Array<{ key: keyof Appearance; label: string }> = [
  { key: 'father', label: 'Отец' },
  { key: 'mother', label: 'Мать' },
  { key: 'similarity', label: 'Сходство с отцом' },
  { key: 'skinTone', label: 'Тон кожи' },
  { key: 'hair', label: 'Причёска' },
  { key: 'hairColor', label: 'Цвет волос' },
  { key: 'eyeColor', label: 'Цвет глаз' },
];

const firstName = ref('');
const lastName = ref('');
const gender = ref<Gender>('male');
const appearance = reactive<Appearance>({
  father: 0,
  mother: 21,
  similarity: 50,
  skinTone: 50,
  hair: 0,
  hairColor: 0,
  eyeColor: 0,
});
const error = ref('');
const { pending, start, finish } = usePendingRequest(() => {
  error.value = characterErrorText('no_response');
});

// Preview runs on the client only; nothing reaches the server until "Create".
watch(appearance, () => callClient(CefToClient.CharacterPreview, JSON.stringify(appearance)), {
  immediate: true,
});
watch(gender, () => callClient(CefToClient.CharacterGender, gender.value));

function submit(): void {
  if (pending.value) return;
  if (!NAME_PATTERN.test(firstName.value) || !NAME_PATTERN.test(lastName.value)) {
    error.value = characterErrorText('invalid_name');
    return;
  }

  error.value = '';
  start();
  const draft: CharacterDraft = {
    firstName: firstName.value,
    lastName: lastName.value,
    gender: gender.value,
    appearance: { ...appearance },
  };
  callClient(CefToClient.CharacterCreate, JSON.stringify(draft));
}

onClientEvent(ClientToCef.CharacterError, (code: CharacterErrorCode) => {
  finish();
  error.value = characterErrorText(code);
});
</script>

<template>
  <form class="panel" @submit.prevent="submit">
    <h1 class="title">Новый персонаж</h1>

    <div class="row">
      <label class="field">
        <span>Имя</span>
        <input v-model.trim="firstName" maxlength="16" placeholder="John" />
      </label>
      <label class="field">
        <span>Фамилия</span>
        <input v-model.trim="lastName" maxlength="16" placeholder="Smith" />
      </label>
    </div>

    <div class="tabs">
      <button
        type="button"
        class="tab"
        :class="{ 'tab--active': gender === 'male' }"
        @click="gender = 'male'"
      >
        Мужчина
      </button>
      <button
        type="button"
        class="tab"
        :class="{ 'tab--active': gender === 'female' }"
        @click="gender = 'female'"
      >
        Женщина
      </button>
    </div>

    <label v-for="slider in SLIDERS" :key="slider.key" class="slider">
      <span class="slider__label">
        {{ slider.label }} <b>{{ appearance[slider.key] }}</b>
      </span>
      <input
        v-model.number="appearance[slider.key]"
        type="range"
        :min="APPEARANCE_LIMITS[slider.key].min"
        :max="APPEARANCE_LIMITS[slider.key].max"
      />
    </label>

    <p class="error" role="alert">{{ error }}</p>

    <button type="submit" class="submit" :disabled="pending">
      {{ pending ? 'Подождите…' : 'Создать персонажа' }}
    </button>
  </form>
</template>

<style scoped>
.panel {
  position: fixed;
  top: 50%;
  left: 48px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 340px;
  padding: 24px;
  border-radius: 12px;
  background: rgba(18, 20, 26, 0.92);
  color: #f2f3f5;
  transform: translateY(-50%);
}

.title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}

.row {
  display: flex;
  gap: 10px;
}

.field {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  color: #a9adb8;
}

.field input {
  padding: 9px 11px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  color: #f2f3f5;
  font: inherit;
  outline: none;
}

.field input:focus {
  border-color: #4c8dff;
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

.slider {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: #a9adb8;
}

.slider__label {
  display: flex;
  justify-content: space-between;
}

.slider__label b {
  color: #f2f3f5;
  font-weight: 600;
}

.slider input {
  width: 100%;
  accent-color: #4c8dff;
}

.error {
  min-height: 18px;
  margin: 0;
  color: #ff6b6b;
  font-size: 13px;
}

.submit {
  padding: 12px;
  border: 0;
  border-radius: 6px;
  background: #4c8dff;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.submit:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
