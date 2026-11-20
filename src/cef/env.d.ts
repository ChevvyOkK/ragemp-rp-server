/// <reference types="vite/client" />

// RAGE MP injects `mp` into CEF pages (wiki: Browser::call, mp.trigger); @ragempcommunity types do not cover it.
// Optional because the page also runs in a regular browser during `npm run dev:cef`.
interface CefMp {
  trigger(eventName: string, ...args: unknown[]): void;
  events: {
    add(eventName: string, handler: (...args: never[]) => void): void;
  };
}

interface Window {
  mp?: CefMp;
}
