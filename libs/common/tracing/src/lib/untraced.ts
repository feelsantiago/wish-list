import { TracedMethod } from './traced-method.js';

/**
 * Keeps a method out of its class-level `@Traced()` (ADR-0050). For private
 * helpers: TypeScript's `private` is erased at runtime, so the class
 * decorator can't tell them from public methods on its own.
 */
export function Untraced(): MethodDecorator {
  return (_target, _key, descriptor): void => TracedMethod.optOut(descriptor);
}
