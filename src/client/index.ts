import { ClientToCef, ServerToClient, type Notification } from '../shared/events';
import './auth';
import './character';
import './inventory';
import './job';
import './bank';
import { callCef } from './cef';

mp.events.add(ServerToClient.Notify, (notification: Notification) => {
  callCef(ClientToCef.Notify, notification);
});
