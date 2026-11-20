import { describe, expect, it } from 'vitest';
import { checkArgs, str, type Checks } from '../../../src/server/core/validation';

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
