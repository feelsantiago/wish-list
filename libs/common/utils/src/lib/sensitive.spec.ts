import { describe, expect, it } from 'vitest';
import { inspect } from 'node:util';
import { Sensitive } from './sensitive.js';

describe('Sensitive', () => {
  const secret = Sensitive.of('jane@x.com');

  describe('serialization', () => {
    it('redacts under JSON.stringify, nested or not', () => {
      expect(JSON.stringify(secret)).toBe('"[redacted]"');
      expect(JSON.stringify({ user: { email: secret } })).toBe(
        '{"user":{"email":"[redacted]"}}',
      );
    });

    it('redacts in template literals and string concatenation', () => {
      expect(`${secret}`).toBe('[redacted]');
      expect('email: ' + secret).toBe('email: [redacted]');
    });

    it('redacts under util.inspect, nested or not', () => {
      expect(inspect(secret)).toBe('[redacted]');
      expect(inspect({ email: secret })).toBe('{ email: [redacted] }');
    });

    it('exposes nothing through Object.keys, spread or structuredClone', () => {
      expect(Object.keys(secret)).toEqual([]);
      expect({ ...secret }).toEqual({});
      expect(JSON.stringify(structuredClone(secret))).toBe('{}');
    });
  });

  describe('reveal', () => {
    it('returns the wrapped value', () => {
      expect(secret.reveal()).toBe('jane@x.com');
    });
  });

  describe('map', () => {
    it('keeps the derived value wrapped', () => {
      const local = secret.map((email) => email.split('@')[0]);
      expect(local).toBeInstanceOf(Sensitive);
      expect(`${local}`).toBe('[redacted]');
      expect(local.reveal()).toBe('jane');
    });
  });

  describe('equals', () => {
    it('compares revealed values', () => {
      expect(secret.equals(Sensitive.of('jane@x.com'))).toBe(true);
      expect(secret.equals(Sensitive.of('john@x.com'))).toBe(false);
    });

    it('differs from ===, which compares wrappers', () => {
      expect(secret === Sensitive.of('jane@x.com')).toBe(false);
    });
  });
});
