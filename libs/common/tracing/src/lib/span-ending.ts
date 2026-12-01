import { SpanStatusCode, type Span } from '@opentelemetry/api';
import { Failure, FailureChain } from '@wish-list/common-error';
import { AsyncResult, Err, Ok, Result } from '@wish-list/common-result';
import { match, P } from 'ts-pattern';
import { TraceAttributes } from './trace-attributes.js';

/**
 * Runs a function inside a span and ends the span from what it returns
 * (ADR-0050): an `Err` marks it `ERROR` with the failure chain, an
 * `AsyncResult` or `Promise` ends it when it settles, a throw records the
 * exception and rethrows unchanged.
 */
export class SpanEnding {
  private constructor(
    private readonly span: Span,
    private readonly recordResult: boolean,
  ) {}

  public static run<T>(span: Span, recordResult: boolean, fn: () => T): T {
    const ending = new SpanEnding(span, recordResult);
    return Result.fromThrowable(fn).match({
      ok: (value) => ending.settle(value),
      err: (error) => ending.thrown(error),
    });
  }

  private settle<T>(value: T): T {
    return match<unknown, unknown>(value)
      .with(
        P.instanceOf(AsyncResult),
        (async) =>
          new AsyncResult(
            async.toPromise().then(
              (result) => this.settleNow(result),
              (error: unknown) => this.thrown(error),
            ),
          ),
      )
      .with(P.instanceOf(Promise), (promise) =>
        promise.then(
          (resolved) => this.settleNow(resolved),
          (error: unknown) => this.thrown(error),
        ),
      )
      .otherwise((now) => this.settleNow(now)) as T;
  }

  /** A value that is already there: a `Result` or anything else. */
  private settleNow<T>(value: T): T {
    match<unknown>(value)
      .with(P.instanceOf(Ok), (ok) => this.succeeded(ok.value))
      .with(P.instanceOf(Err), (err) => this.failed(err.error))
      .otherwise((plain) => this.succeeded(plain));
    this.span.end();
    return value;
  }

  private succeeded(value: unknown): void {
    match(this.recordResult)
      .with(true, () =>
        this.span.setAttributes(TraceAttributes.from({ 'app.result': value })),
      )
      .with(false, () => undefined)
      .exhaustive();
  }

  private failed(error: unknown): void {
    const failure = this.failure(error);
    this.span.setStatus({
      code: SpanStatusCode.ERROR,
      message: failure.message,
    });
    this.span.setAttributes({ 'failure.name': failure.name });
    this.span.addEvent(
      'failure',
      TraceAttributes.from({
        'failure.chain': FailureChain.from(failure, { stacks: false }),
      }),
    );
  }

  private thrown(error: unknown): never {
    const exception = this.failure(error);
    this.span.recordException(exception);
    this.span.setStatus({
      code: SpanStatusCode.ERROR,
      message: exception.message,
    });
    this.span.end();
    throw error;
  }

  private failure(error: unknown): Failure<string> | Error {
    return match(error)
      .with(P.instanceOf(Error), (e) => e)
      .otherwise((other) => Failure.from(other));
  }
}
