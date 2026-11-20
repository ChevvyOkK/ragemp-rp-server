import { ClientToCef, type CefScreen } from '../shared/events';

// One fullscreen transparent browser hosts every UI screen; package:// maps to client_packages/.
const browser = mp.browsers.new('package://cef/index.html');

let domReady = false;
const pending: Array<{ event: string; args: unknown[] }> = [];

// Calls made before the page has loaded would be lost, so they wait in a queue.
mp.events.add('browserDomReady', (loaded: BrowserMp) => {
  if (loaded !== browser) return;
  domReady = true;
  for (const call of pending) browser.call(call.event, ...call.args);
  pending.length = 0;
});

export function callCef(event: string, ...args: unknown[]): void {
  if (domReady) browser.call(event, ...args);
  else pending.push({ event, args });
}

let currentScreen: CefScreen = 'none';

export function getScreen(): CefScreen {
  return currentScreen;
}

// A screen that takes input needs the cursor and must not leak keystrokes into chat or the game.
export function showScreen(screen: CefScreen): void {
  currentScreen = screen;
  const focused = screen !== 'none';
  mp.gui.cursor.show(focused, focused);
  mp.gui.chat.show(!focused);
  mp.game.ui.displayRadar(!focused);
  callCef(ClientToCef.Screen, screen);
}
