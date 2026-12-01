import 'reflect-metadata';
import { match, P } from 'ts-pattern';
import { Trace } from './trace.js';
import type { TracedOptions } from './trace-options.js';

type Method = (this: unknown, ...args: unknown[]) => unknown;

/** What a class decorator receives: a constructor with a prototype. */
export type TracedClass = abstract new (...args: never[]) => object;

/**
 * Builds the wrapper `@Traced()` puts in place of a method (ADR-0050). The
 * wrapper keeps the original's Nest metadata (routes, guards, custom
 * `SetMetadata`), `name` and `length`, so decorator order doesn't matter.
 */
export class TracedMethod {
  /** Marks a wrapper, so a class-level `@Traced()` skips methods already traced. */
  private static readonly MARK = Symbol.for('wish-list.traced');

  /** Set by `@Untraced()`: a class-level `@Traced()` leaves the method alone. */
  private static readonly OPT_OUT = Symbol.for('wish-list.untraced');

  /** Nest lifecycle hooks: boot work shouldn't start traces without a parent. */
  private static readonly LIFECYCLE = new Set([
    'constructor',
    'onModuleInit',
    'onApplicationBootstrap',
    'onModuleDestroy',
    'beforeApplicationShutdown',
    'onApplicationShutdown',
  ]);

  private constructor(
    private readonly className: string,
    private readonly methodName: string,
    private readonly options: TracedOptions,
  ) {}

  public static decorateMethod(
    target: object,
    key: string | symbol,
    descriptor: PropertyDescriptor,
    options: TracedOptions,
  ): void {
    const className = target.constructor.name;
    descriptor.value = new TracedMethod(className, String(key), options).wrap(
      descriptor.value as Method,
    );
  }

  /** Marks a method so a class-level `@Traced()` skips it. */
  public static optOut(descriptor: PropertyDescriptor): void {
    Reflect.defineMetadata(TracedMethod.OPT_OUT, true, descriptor.value);
  }

  /**
   * Wraps every plain method on the prototype. Getters and setters have no
   * `value` and are skipped; a custom `name` only makes sense per method.
   * TypeScript's `private` is erased at runtime, so private helpers are
   * wrapped too unless marked `@Untraced()`.
   */
  public static decorateClass(
    target: TracedClass,
    options: TracedOptions,
  ): void {
    const { name: _perMethodOnly, ...shared } = options;
    const prototype: object = target.prototype;
    Object.getOwnPropertyNames(prototype)
      .filter((name) => !TracedMethod.LIFECYCLE.has(name))
      .forEach((name) => {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
        match(descriptor?.value)
          .with(P.when(TracedMethod.isUntracedMethod), (method) =>
            Object.defineProperty(prototype, name, {
              ...descriptor,
              value: new TracedMethod(target.name, name, shared).wrap(method),
            }),
          )
          .otherwise(() => undefined);
      });
  }

  private static isUntracedMethod(value: unknown): value is Method {
    return (
      typeof value === 'function' &&
      Reflect.getMetadata(TracedMethod.MARK, value) !== true &&
      Reflect.getMetadata(TracedMethod.OPT_OUT, value) !== true
    );
  }

  private wrap(original: Method): Method {
    const name = this.spanName();
    const record = this.recordedResult();
    const root = this.options.root;
    const attributes = (args: readonly unknown[]): Record<string, unknown> =>
      this.attributes(args);
    const wrapper: Method = function (this: unknown, ...args: unknown[]) {
      return Trace.span(
        name,
        { attributes: attributes(args), record, root },
        () => original.apply(this, args),
      );
    };
    Reflect.getMetadataKeys(original).forEach((key: unknown) =>
      Reflect.defineMetadata(key, Reflect.getMetadata(key, original), wrapper),
    );
    Reflect.defineMetadata(TracedMethod.MARK, true, wrapper);
    Object.defineProperty(wrapper, 'name', { value: original.name });
    Object.defineProperty(wrapper, 'length', { value: original.length });
    return wrapper;
  }

  private qualifiedName(): string {
    return `${this.className}.${this.methodName}`;
  }

  private spanName(): string {
    return this.options.name ?? this.qualifiedName();
  }

  private records(what: 'params' | 'result'): boolean {
    return (this.options.record ?? ['params']).includes(what);
  }

  private recordedResult(): readonly 'result'[] {
    return match(this.records('result'))
      .with(true, () => ['result'] as const)
      .with(false, () => [] as const)
      .exhaustive();
  }

  private attributes(args: readonly unknown[]): Record<string, unknown> {
    return {
      ...this.options.attributes,
      ...this.params(args),
      'code.function.name': this.qualifiedName(),
    };
  }

  private params(args: readonly unknown[]): Record<string, unknown> {
    return match(this.records('params'))
      .with(true, () =>
        Object.fromEntries(
          args.map((arg, i) => [
            `app.params.${this.options.params?.[i] ?? i}`,
            arg,
          ]),
        ),
      )
      .with(false, () => ({}))
      .exhaustive();
  }
}
