import { match, P } from 'ts-pattern';
import { Failure } from './failure.js';

/**
 * A failure and its causes, flattened top first and ending at the plain
 * `Error` (if any) that started it. The one shape a failure takes in a log
 * line (ADR-0035) and on a span's `failure` event (ADR-0050), so a single
 * redact path covers every link.
 */
export type FailureChain = FailureChain.Link[];

export namespace FailureChain {
  export interface Link {
    readonly name: string;
    readonly message: string;
    readonly metadata: Record<string, unknown>;
    readonly stack?: string;
  }

  export interface Options {
    /** Logs keep stacks; spans leave them out (ADR-0050). */
    readonly stacks: boolean;
  }

  export function from(
    link: Failure<string> | Error,
    options: Options,
  ): FailureChain {
    const stack = match({ stacks: options.stacks, stack: link.stack })
      .with({ stacks: true, stack: P.string }, ({ stack }) => ({ stack }))
      .otherwise(() => ({}));

    return (
      match(link)
        .with(
          P.when((v): v is Failure => v instanceof Failure),
          (f) => [
            {
              name: f.name,
              message: f.message,
              metadata: f.metadata,
              ...stack,
            },
            ...match(f.source)
              .with(P.nullish, () => [])
              .otherwise((source) => from(source, options)),
          ],
        )
        // `Failure` subsumes `Error` structurally, so this arm narrows to `never`; read `link`.
        .otherwise(() => [
          { name: link.name, message: link.message, metadata: {}, ...stack },
        ])
    );
  }
}
