import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import { pino } from 'pino';
import { Sensitive } from '@wish-list/common-utils';
import { HttpLoggingRedact } from './http-logging-redact.js';

function logged(entry: object): Record<string, unknown> {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done): void {
      lines.push(String(chunk));
      done();
    },
  });
  pino({ ...new HttpLoggingRedact().options() }, stream).info(entry);
  return JSON.parse(lines[0] ?? '{}');
}

describe('HttpLoggingRedact', () => {
  it('censors credential headers', () => {
    const line = logged({
      req: {
        headers: {
          authorization: 'Bearer secret',
          cookie: 'sid=abc',
          host: 'x',
        },
      },
      res: { headers: { 'set-cookie': 'sid=abc' } },
    });
    expect(line['req']).toEqual({
      headers: { authorization: '[redacted]', cookie: '[redacted]', host: 'x' },
    });
    expect(line['res']).toEqual({ headers: { 'set-cookie': '[redacted]' } });
  });

  it('censors policy keys at the top level and one level down', () => {
    const line = logged({ token: 't', reservation: { token: 't' } });
    expect(line['token']).toBe('[redacted]');
    expect(line['reservation']).toEqual({ token: '[redacted]' });
  });

  it('censors policy keys in every failure chain link, including rejected input', () => {
    const line = logged({
      failure: {
        chain: [
          { metadata: { password: 'p' } },
          { metadata: { input: { password: 'p' }, field: 'password' } },
        ],
      },
    });
    expect(line['failure']).toEqual({
      chain: [
        { metadata: { password: '[redacted]' } },
        { metadata: { input: { password: '[redacted]' }, field: 'password' } },
      ],
    });
  });

  it('leaves emails readable', () => {
    const line = logged({ email: 'a@b.test', user: { email: 'a@b.test' } });
    expect(line['email']).toBe('a@b.test');
    expect(line['user']).toEqual({ email: 'a@b.test' });
  });

  it('prints a Sensitive value as [redacted] under any key, at any depth', () => {
    const line = logged({ a: { b: { c: { secret: Sensitive.of('s') } } } });
    expect(line['a']).toEqual({ b: { c: { secret: '[redacted]' } } });
  });
});
