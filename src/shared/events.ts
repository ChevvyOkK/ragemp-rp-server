// Event names for every hop. The prefix names the receiver: server, client or cef.
// CEF -> client events use `client:ui:` so they can't be confused with server -> client ones.

export const ServerToClient = {
  Notify: 'client:notify',
  AuthShow: 'client:auth:show',
  AuthError: 'client:auth:error',
  CharacterCreatorShow: 'client:character:creator',
  CharacterModelChanged: 'client:character:model-changed',
  CharacterError: 'client:character:error',
  CharacterSpawned: 'client:character:spawned',
  MoneyChanged: 'client:money',
} as const;

// Untrusted input: the server validates every argument of these (see core/remote.ts).
export const ClientToServer = {
  AuthLogin: 'server:auth:login',
  AuthRegister: 'server:auth:register',
  CharacterGender: 'server:character:gender',
  CharacterCreate: 'server:character:create',
} as const;

export const ClientToCef = {
  Notify: 'cef:notify',
  Screen: 'cef:screen',
  AuthError: 'cef:auth:error',
  CharacterError: 'cef:character:error',
  Money: 'cef:money',
} as const;

export const CefToClient = {
  AuthLogin: 'client:ui:auth:login',
  AuthRegister: 'client:ui:auth:register',
  CharacterPreview: 'client:ui:character:preview',
  CharacterGender: 'client:ui:character:gender',
  CharacterCreate: 'client:ui:character:create',
} as const;

export type CefScreen = 'none' | 'auth' | 'creator';

export type NotificationKind = 'info' | 'success' | 'error';

export interface Notification {
  kind: NotificationKind;
  text: string;
}
