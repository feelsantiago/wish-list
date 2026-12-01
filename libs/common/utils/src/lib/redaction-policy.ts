/**
 * Keys whose value is secret whatever its type (ADR-0051): transport
 * credentials no domain type owns, plus `token` as a backstop for a revealed
 * `Sensitive`. Shared by pino's redact paths and the tracing lib.
 */
export namespace RedactionPolicy {
  export const censor = '[redacted]';

  export const keys: readonly string[] = [
    'authorization',
    'cookie',
    'set-cookie',
    'token',
    'password',
  ];
}
