import { ServerToClient, type Notification, type NotificationKind } from '../../shared/events';

export function notify(player: PlayerMp, kind: NotificationKind, text: string): void {
  const notification: Notification = { kind, text };
  player.call(ServerToClient.Notify, [notification]);
}
