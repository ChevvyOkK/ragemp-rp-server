// `never[]` accepts a handler with any parameter types; payload shapes are defined in shared/events.ts.
export function onClientEvent(event: string, handler: (...args: never[]) => void): void {
  window.mp?.events.add(event, handler);
}

export function callClient(event: string, ...args: unknown[]): void {
  window.mp?.trigger(event, ...args);
}
