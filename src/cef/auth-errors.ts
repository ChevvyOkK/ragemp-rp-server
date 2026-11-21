import { LOGIN_MAX_LENGTH, LOGIN_MIN_LENGTH, PASSWORD_MIN_LENGTH, type AuthErrorCode } from '../shared/auth';

// Server error codes plus the ones the form detects before sending anything.
export type AuthFormError = AuthErrorCode | 'empty_fields' | 'password_mismatch' | 'no_response';

export interface AuthErrorDetails {
  retryAfterSec?: number;
  banReason?: string;
  /** ISO date; empty for a permanent ban. */
  banUntil?: string;
}

export function authErrorText(error: AuthFormError, details: AuthErrorDetails = {}): string {
  switch (error) {
    case 'invalid_login':
      return `Логин: ${LOGIN_MIN_LENGTH}–${LOGIN_MAX_LENGTH} символов, латиница, цифры и _`;
    case 'invalid_password':
      return `Пароль: от ${PASSWORD_MIN_LENGTH} символов, не длиннее 72 байт`;
    case 'login_taken':
      return 'Этот логин уже занят';
    case 'wrong_credentials':
      return 'Неверный логин или пароль';
    case 'too_many_attempts': {
      const minutes = Math.max(1, Math.ceil((details.retryAfterSec ?? 0) / 60));
      return `Слишком много попыток. Попробуйте через ${minutes} мин.`;
    }
    case 'already_online':
      return 'Этот аккаунт уже в игре';
    case 'already_authenticated':
      return 'Вы уже вошли';
    case 'busy':
      return 'Запрос уже обрабатывается';
    case 'banned': {
      const until = details.banUntil
        ? `до ${new Date(details.banUntil).toLocaleString('ru-RU')}`
        : 'навсегда';
      return `Аккаунт заблокирован ${until}. Причина: ${details.banReason ?? '—'}`;
    }
    case 'empty_fields':
      return 'Заполните все поля';
    case 'password_mismatch':
      return 'Пароли не совпадают';
    case 'no_response':
      return 'Сервер не ответил, попробуйте ещё раз';
  }
}
