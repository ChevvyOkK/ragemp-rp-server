import { ClientToCef, ServerToClient, type Notification } from '../shared/events';
import { callCef } from './cef';

mp.events.add(ServerToClient.Notify, (notification: Notification) => {
  callCef(ClientToCef.Notify, notification);
});
