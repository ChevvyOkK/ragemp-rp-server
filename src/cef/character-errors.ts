import type { CharacterErrorCode } from '../shared/character';

export type CharacterFormError = CharacterErrorCode | 'no_response';

export function characterErrorText(error: CharacterFormError): string {
  switch (error) {
    case 'invalid_name':
      return 'Имя и фамилия: латиница, 2–16 букв, первая заглавная';
    case 'name_taken':
      return 'Персонаж с таким именем уже есть';
    case 'already_has_character':
      return 'У вас уже есть персонаж';
    case 'busy':
      return 'Запрос уже обрабатывается';
    case 'no_response':
      return 'Сервер не ответил, попробуйте ещё раз';
  }
}
