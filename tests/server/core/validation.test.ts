import { describe, expect, it } from 'vitest';
import { checkArgs, int, obj, oneOf, parseJson, str, type Checks } from '../../../src/server/core/validation';

describe('str', () => {
  const check = str(1, 5);

  it('accepts strings within length bounds', () => {
    expect(check('a')).toBe(true);
    expect(check('abcde')).toBe(true);
  });

  it.each<{ value: unknown; reason: string }>([
    { value: '', reason: 'too short' },
    { value: 'abcdef', reason: 'too long' },
    { value: 12, reason: 'number' },
    { value: null, reason: 'null' },
    { value: {}, reason: 'object' },
    { value: ['a'], reason: 'array' },
  ])('rejects $reason', ({ value }) => {
    expect(check(value)).toBe(false);
  });
});

describe('checkArgs', () => {
  const checks: Checks<[string, string]> = [str(1, 10), str(1, 10)];

  it('accepts exactly matching arguments', () => {
    expect(checkArgs(['login', 'password'], checks)).toBe(true);
  });

  it('rejects missing and extra arguments', () => {
    expect(checkArgs(['login'], checks)).toBe(false);
    expect(checkArgs(['login', 'password', 'extra'], checks)).toBe(false);
  });

  it('rejects when any argument fails its check', () => {
    expect(checkArgs(['login', 42], checks)).toBe(false);
  });
});

describe('int', () => {
  const check = int(0, 45);

  it('accepts integers within bounds', () => {
    expect(check(0)).toBe(true);
    expect(check(45)).toBe(true);
  });

  it.each<{ value: unknown; reason: string }>([
    { value: -1, reason: 'below min' },
    { value: 46, reason: 'above max' },
    { value: 1.5, reason: 'fraction' },
    { value: NaN, reason: 'NaN' },
    { value: Infinity, reason: 'Infinity' },
    { value: '5', reason: 'numeric string' },
  ])('rejects $reason', ({ value }) => {
    expect(check(value)).toBe(false);
  });
});

describe('oneOf', () => {
  const check = oneOf(['male', 'female'] as const);

  it('accepts only listed values', () => {
    expect(check('male')).toBe(true);
    expect(check('other')).toBe(false);
    expect(check('toString')).toBe(false);
  });
});

describe('obj', () => {
  const check = obj<{ name: string; age: number }>({ name: str(1, 10), age: int(0, 120) });

  it('accepts an object with exactly the described keys', () => {
    expect(check({ name: 'John', age: 30 })).toBe(true);
  });

  it.each<{ value: unknown; reason: string }>([
    { value: { name: 'John' }, reason: 'missing key' },
    { value: { name: 'John', age: 30, admin: true }, reason: 'extra key' },
    { value: { name: 'John', age: -1 }, reason: 'invalid field' },
    { value: null, reason: 'null' },
    { value: ['John', 30], reason: 'array' },
  ])('rejects $reason', ({ value }) => {
    expect(check(value)).toBe(false);
  });
});

describe('parseJson', () => {
  const check = obj<{ age: number }>({ age: int(0, 120) });

  it('returns the parsed value when it passes the check', () => {
    expect(parseJson('{"age":30}', check)).toEqual({ age: 30 });
  });

  it('returns undefined for broken JSON and for values failing the check', () => {
    expect(parseJson('{"age":', check)).toBeUndefined();
    expect(parseJson('{"age":"30"}', check)).toBeUndefined();
  });

  it('does not let "__proto__" slip through as an extra key', () => {
    expect(parseJson('{"age":30,"__proto__":{"admin":true}}', check)).toBeUndefined();
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });
});
