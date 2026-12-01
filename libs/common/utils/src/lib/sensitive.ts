import { RedactionPolicy } from './redaction-policy.js';

/**
 * A value that must never reach a log line, a span or an error message
 * (ADR-0051). Every serialized form is `[redacted]`; `reveal()` is the one
 * greppable way out.
 *
 * The value is a TypeScript `private` field defined non-enumerable, so
 * `Object.keys`, spread and structured clone skip it as well.
 */
export class Sensitive<T> {
  declare private readonly value: T;

  private constructor(value: T) {
    Object.defineProperty(this, 'value', { value, enumerable: false });
  }

  public static of<T>(value: T): Sensitive<T> {
    return new Sensitive(value);
  }

  public reveal(): T {
    return this.value;
  }

  public map<U>(fn: (value: T) => U): Sensitive<U> {
    return new Sensitive(fn(this.value));
  }

  public equals(other: Sensitive<T>): boolean {
    return this.value === other.value;
  }

  public toJSON(): string {
    return RedactionPolicy.censor;
  }

  public toString(): string {
    return RedactionPolicy.censor;
  }

  public [Symbol.for('nodejs.util.inspect.custom')](): string {
    return RedactionPolicy.censor;
  }
}
