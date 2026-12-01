import type { SpanContext } from '@opentelemetry/api';

/**
 * A captured reference to a span, for background work to link back to the
 * request that started it (ADR-0052). Opaque to callers: they get one from
 * `Trace.link()` and hand it to `Trace.span(..., { links })`.
 */
export class TraceLink {
  private constructor(public readonly context: SpanContext) {}

  public static of(context: SpanContext): TraceLink {
    return new TraceLink(context);
  }
}
