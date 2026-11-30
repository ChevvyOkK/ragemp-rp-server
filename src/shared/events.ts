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
  Inventory: 'client:inventory',
  JobPoint: 'client:job:point',
  JobFinished: 'client:job:finished',
  Bank: 'client:bank',
} as const;

// Untrusted input: the server validates every argument of these (see core/remote.ts).
export const ClientToServer = {
  AuthLogin: 'server:auth:login',
  AuthRegister: 'server:auth:register',
  CharacterGender: 'server:character:gender',
  CharacterCreate: 'server:character:create',
  InventoryOpen: 'server:inventory:open',
  InventoryUse: 'server:inventory:use',
  InventoryDrop: 'server:inventory:drop',
  InventoryGive: 'server:inventory:give',
  InventoryMove: 'server:inventory:move',
  JobTake: 'server:job:take',
  JobArrived: 'server:job:arrived',
  JobCancel: 'server:job:cancel',
  BankOpen: 'server:bank:open',
  BankDeposit: 'server:bank:deposit',
  BankWithdraw: 'server:bank:withdraw',
  BankTransfer: 'server:bank:transfer',
} as const;

export const ClientToCef = {
  Notify: 'cef:notify',
  Screen: 'cef:screen',
  AuthError: 'cef:auth:error',
  CharacterError: 'cef:character:error',
  Money: 'cef:money',
  Inventory: 'cef:inventory',
  Bank: 'cef:bank',
} as const;

export const CefToClient = {
  AuthLogin: 'client:ui:auth:login',
  AuthRegister: 'client:ui:auth:register',
  CharacterPreview: 'client:ui:character:preview',
  CharacterGender: 'client:ui:character:gender',
  CharacterCreate: 'client:ui:character:create',
  InventoryUse: 'client:ui:inventory:use',
  InventoryDrop: 'client:ui:inventory:drop',
  InventoryGive: 'client:ui:inventory:give',
  InventoryMove: 'client:ui:inventory:move',
  InventoryClose: 'client:ui:inventory:close',
  BankDeposit: 'client:ui:bank:deposit',
  BankWithdraw: 'client:ui:bank:withdraw',
  BankTransfer: 'client:ui:bank:transfer',
  BankClose: 'client:ui:bank:close',
} as const;

export type CefScreen = 'none' | 'auth' | 'creator' | 'inventory' | 'bank';

export type NotificationKind = 'info' | 'success' | 'error';

export interface Notification {
  kind: NotificationKind;
  text: string;
}
