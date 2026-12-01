import { describe, expect, it } from 'vitest';
import { Sensitive } from '@wish-list/common-utils';
import { TraceAttributes } from './trace-attributes.js';

describe('TraceAttributes.from', () => {
  it('keeps primitives as they are', () => {
    expect(
      TraceAttributes.from({ count: 3, ok: true, host: 'shop.test' }),
    ).toEqual({ count: 3, ok: true, host: 'shop.test' });
  });

  it('records objects as their JSON form, Dates included', () => {
    expect(
      TraceAttributes.from({
        item: { id: 'i1', price: { amount: 10 } },
        at: new Date('2026-12-01T00:00:00.000Z'),
      }),
    ).toEqual({
      item: '{"id":"i1","price":{"amount":10}}',
      at: '2026-12-01T00:00:00.000Z',
    });
  });

  it('censors a policy key at the top level, whatever its value', () => {
    expect(
      TraceAttributes.from({ token: { nested: 'x' }, Authorization: 'Bearer' }),
    ).toEqual({ token: '[redacted]', Authorization: '[redacted]' });
  });

  it('censors policy keys at any depth inside a recorded object', () => {
    expect(
      TraceAttributes.from({
        request: {
          headers: { cookie: 'sid=1' },
          deep: { a: { password: 'p' } },
        },
      }),
    ).toEqual({
      request:
        '{"headers":{"cookie":"[redacted]"},"deep":{"a":{"password":"[redacted]"}}}',
    });
  });

  it('prints Sensitive values as [redacted], alone or nested', () => {
    expect(
      TraceAttributes.from({
        secret: Sensitive.of('s'),
        reservation: { id: 'r1', code: Sensitive.of('c') },
      }),
    ).toEqual({
      secret: '[redacted]',
      reservation: '{"id":"r1","code":"[redacted]"}',
    });
  });

  it('keeps emails readable', () => {
    expect(TraceAttributes.from({ email: 'a@b.test' })).toEqual({
      email: 'a@b.test',
    });
  });

  it('cuts long values at 1 KB with a marker', () => {
    const recorded = TraceAttributes.from({
      long: 'x'.repeat(TraceAttributes.LIMIT + 10),
      big: { list: 'y'.repeat(TraceAttributes.LIMIT) },
    });
    expect(recorded['long']).toBe(
      'x'.repeat(TraceAttributes.LIMIT) + TraceAttributes.TRUNCATED,
    );
    expect(String(recorded['big'])).toHaveLength(
      TraceAttributes.LIMIT + TraceAttributes.TRUNCATED.length,
    );
  });

  it('leaves out values with no JSON form, and null', () => {
    expect(
      TraceAttributes.from({ gone: undefined, fn: () => 1, none: null }),
    ).toEqual({});
  });

  it('records bigints as strings', () => {
    expect(TraceAttributes.from({ big: { n: 10n } })).toEqual({
      big: '{"n":"10"}',
    });
  });
});
