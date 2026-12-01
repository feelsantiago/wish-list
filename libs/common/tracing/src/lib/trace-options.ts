import type { TraceLink } from './trace-link.js';

/** Options for `Trace.span` (ADR-0050, ADR-0052). */
export interface SpanOptions {
  /** Fixed attributes, redacted and capped like any recorded value. */
  readonly attributes?: Readonly<Record<string, unknown>>;
  /** Records the `Ok` value (or plain return value) as `app.result`. */
  readonly result?: boolean;
  /** Start a new trace instead of a child of the active span. */
  readonly root?: boolean;
  /** Spans this one follows from, e.g. the request that queued background work. */
  readonly links?: readonly TraceLink[];
}

/**
 * Options for `@Traced()`. Value lists only, never callbacks (ADR-0050).
 * Nothing is recorded unless asked for.
 */
export interface TracedOptions {
  /** Span name. Defaults to `ClassName.methodName`. */
  readonly name?: string;
  /**
   * Records the arguments, labelled by position: `['user', 'url']` records
   * the first two as `app.params.user` and `app.params.url`. Arguments past
   * the last label are not recorded.
   */
  readonly params?: readonly string[];
  /** Records the `Ok` value (or plain return value) as `app.result`. */
  readonly result?: boolean;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly root?: boolean;
}
