// Type guards for arguments of remote events. Everything a client sends is `unknown` until checked here.

export type Check<T> = (value: unknown) => value is T;

export function str(minLength: number, maxLength: number): Check<string> {
  return (value): value is string =>
    typeof value === 'string' && value.length >= minLength && value.length <= maxLength;
}

export type Checks<T extends unknown[]> = { [K in keyof T]: Check<T[K]> };

// Exact length: extra arguments are as suspicious as missing ones.
export function checkArgs<T extends unknown[]>(args: unknown[], checks: Checks<T>): args is T {
  return args.length === checks.length && checks.every((check, i) => check(args[i]));
}
