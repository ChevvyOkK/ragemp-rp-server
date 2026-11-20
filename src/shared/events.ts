// Event names for every hop: server -> client (player.call), client -> CEF (browser.call).
// Client -> server events will live in their own map: each of them is untrusted input.

export const ServerToClient = {
  Notify: 'client:notify',
} as const;

export const ClientToCef = {
  Notify: 'cef:notify',
} as const;

export type NotificationKind = 'info' | 'success' | 'error';

export interface Notification {
  kind: NotificationKind;
  text: string;
}
