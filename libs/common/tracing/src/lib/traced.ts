import { match, P } from 'ts-pattern';
import { TracedMethod, type TracedClass } from './traced-method.js';
import type { TracedOptions } from './trace-options.js';

/**
 * Opens a span around a method, or around every method of a class
 * (ADR-0050). A method-level `@Traced()` replaces the class-level one for
 * that method; it doesn't stack.
 */
export function Traced(
  options: TracedOptions = {},
): ClassDecorator & MethodDecorator {
  return ((
    target: object,
    key?: string | symbol,
    descriptor?: PropertyDescriptor,
  ): void => {
    match({ key, descriptor })
      .with({ key: P.nonNullable, descriptor: P.nonNullable }, (method) =>
        TracedMethod.decorateMethod(
          target,
          method.key,
          method.descriptor,
          options,
        ),
      )
      .otherwise(() =>
        TracedMethod.decorateClass(target as TracedClass, options),
      );
  }) as ClassDecorator & MethodDecorator;
}
