import type { TraceLink } from './trace-link.js';

/** What a span records besides its fixed attributes (ADR-0050). */
export type Recorded = 'params' | 'result';

/** Options for `Trace.span` (ADR-0050, ADR-0052). */
export interface SpanOptions {
  /** Fixed attributes, redacted and capped like any recorded value. */
  readonly attributes?: Readonly<Record<string, unknown>>;
  /** `'result'` records the `Ok` value (or plain return value) as `app.result`. */
  readonly record?: readonly 'result'[];
  /** Start a new trace instead of a child of the active span. */
  readonly root?: boolean;
  /** Spans this one follows from, e.g. the request that queued background work. */
  readonly links?: readonly TraceLink[];
}

/** Options for `@Traced()`. Value lists only, never callbacks (ADR-0050). */
export interface TracedOptions {
  /** Span name. Defaults to `ClassName.methodName`. */
  readonly name?: string;
  /** Labels for the arguments, by position; unlabelled ones record as `app.params.<i>`. */
  readonly params?: readonly string[];
  /** Nothing by default: recording is opted into per method. */
  readonly record?: readonly Recorded[];
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly root?: boolean;
}
