<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import {
  LOGIN_MAX_LENGTH,
  LOGIN_MIN_LENGTH,
  LOGIN_PATTERN,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  type AuthErrorCode,
} from '../../shared/auth';
import { CefToClient, ClientToCef } from '../../shared/events';
import { authErrorText, type AuthFormError } from '../auth-errors';
import { callClient, onClientEvent } from '../bridge';

type Mode = 'login' | 'register';

const RESPONSE_TIMEOUT_MS = 10000;

const mode = ref<Mode>('login');
const login = ref('');
const password = ref('');
const passwordRepeat = ref('');
const error = ref('');
const pending = ref(false);
let responseTimer: ReturnType<typeof setTimeout> | undefined;

// Same rules as the server, checked here only to save a round trip. The server enforces them.
function findFormError(): AuthFormError | null {
  if (!login.value || !password.value) return 'empty_fields';
  if (mode.value === 'login') return null;

  const loginOk =
    login.value.length >= LOGIN_MIN_LENGTH &&
    login.value.length <= LOGIN_MAX_LENGTH &&
    LOGIN_PATTERN.test(login.value);
  if (!loginOk) return 'invalid_login';

  const passwordBytes = new TextEncoder().encode(password.value).length;
  if (password.value.length < PASSWORD_MIN_LENGTH || passwordBytes > PASSWORD_MAX_BYTES) {
    return 'invalid_password';
  }
  if (password.value !== passwordRepeat.value) return 'password_mismatch';
  return null;
}

function submit(): void {
  if (pending.value) return;

  const formError = findFormError();
  if (formError) {
    error.value = authErrorText(formError);
    return;
  }

  error.value = '';
  pending.value = true;
  // The server silently drops malformed or rate-limited requests, so the form must not wait forever.
  responseTimer = setTimeout(() => showError('no_response'), RESPONSE_TIMEOUT_MS);
  callClient(
    mode.value === 'login' ? CefToClient.AuthLogin : CefToClient.AuthRegister,
    login.value,
    password.value,
  );
}

function showError(code: AuthFormError, retryAfterSec = 0): void {
  clearTimeout(responseTimer);
  pending.value = false;
  error.value = authErrorText(code, retryAfterSec);
}

function switchMode(next: Mode): void {
  mode.value = next;
  error.value = '';
  password.value = '';
  passwordRepeat.value = '';
}

onClientEvent(ClientToCef.AuthError, (code: AuthErrorCode, retryAfterSec: number) => {
  showError(code, retryAfterSec);
});

onUnmounted(() => clearTimeout(responseTimer));
</script>

<template>
  <div class="backdrop">
    <form class="card" @submit.prevent="submit">
      <h1 class="title">GTA RP</h1>

      <div class="tabs">
        <button
          type="button"
          class="tab"
          :class="{ 'tab--active': mode === 'login' }"
          @click="switchMode('login')"
        >
          Вход
        </button>
        <button
          type="button"
          class="tab"
          :class="{ 'tab--active': mode === 'register' }"
          @click="switchMode('register')"
        >
          Регистрация
        </button>
      </div>

      <label class="field">
        <span>Логин</span>
        <input v-model.trim="login" :maxlength="LOGIN_MAX_LENGTH" autocomplete="username" autofocus />
      </label>

      <label class="field">
        <span>Пароль</span>
        <input
          v-model="password"
          type="password"
          :maxlength="PASSWORD_MAX_BYTES"
          :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
        />
      </label>

      <label v-if="mode === 'register'" class="field">
        <span>Повторите пароль</span>
        <input
          v-model="passwordRepeat"
          type="password"
          :maxlength="PASSWORD_MAX_BYTES"
          autocomplete="new-password"
        />
      </label>

      <p class="error" role="alert">{{ error }}</p>

      <button type="submit" class="submit" :disabled="pending">
        {{ pending ? 'Подождите…' : mode === 'login' ? 'Войти' : 'Создать аккаунт' }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, rgba(0, 0, 0, 0.25), rgba(0, 0, 0, 0.7));
}

.card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 360px;
  padding: 28px;
  border-radius: 12px;
  background: rgba(18, 20, 26, 0.94);
  color: #f2f3f5;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}

.title {
  margin: 0 0 4px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-align: center;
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

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: #a9adb8;
}

.field input {
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  color: #f2f3f5;
  font: inherit;
  font-size: 15px;
  outline: none;
}

.field input:focus {
  border-color: #4c8dff;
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
