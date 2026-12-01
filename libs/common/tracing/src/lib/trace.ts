import { Injectable } from '@nestjs/common';
import { isSpanContextValid, trace } from '@opentelemetry/api';
import { SpanEnding } from './span-ending.js';
import { TraceAttributes } from './trace-attributes.js';
import type { SpanOptions } from './trace-options.js';
import type { NoteLevel } from '@wish-list/common-logging';
import { Option } from '@wish-list/common-result';
import { TraceLink } from './trace-link.js';
import { TraceSpan } from './trace-span.js';

/**
 * The handle on whichever span is active when a method is called (ADR-0050).
 * Like Nest's `Logger`, every method exists twice: providers inject `Trace`,
 * code outside DI calls the static. Both resolve the active span per call, so
 * the singleton never holds a span.
 */
@Injectable()
export class Trace {
  private static readonly TRACER = '@wish-list/common-tracing';

  /**
   * Opens a child span (or, with `root`, a new trace) around `fn`, active
   * while it runs, and ends it from what `fn` returns (ADR-0050).
   */
  public static span<T>(name: string, options: SpanOptions, fn: () => T): T {
    return trace.getTracer(Trace.TRACER).startActiveSpan(
      name,
      {
        attributes: TraceAttributes.from(options.attributes ?? {}),
        links: (options.links ?? []).map((link) => ({ context: link.context })),
        root: options.root ?? false,
      },
      (span) =>
        SpanEnding.run(span, (options.record ?? []).includes('result'), fn),
    );
  }

  /** Span event plus log line; logged only when no span is recording (ADR-0052). */
  public static note(
    message: string,
    attributes?: Readonly<Record<string, unknown>>,
    level?: NoteLevel,
  ): void {
    Trace.current()
      .unwrapOrElse(() => TraceSpan.detached())
      .note(message, attributes, level);
  }

  /** Attributes on the active span, redacted; nothing without one. */
  public static tag(attributes: Readonly<Record<string, unknown>>): void {
    Trace.current().inspect((span) => span.tag(attributes));
  }

  /** Captures the active span, to tag later from outside its context. */
  public static current(): Option<TraceSpan> {
    return Option.from(trace.getActiveSpan()).map((span) => TraceSpan.of(span));
  }

  /** The active span's context, for a background root span to link to. */
  public static link(): Option<TraceLink> {
    return Option.from(trace.getActiveSpan())
      .map((span) => span.spanContext())
      .filter((context) => isSpanContextValid(context))
      .map((context) => TraceLink.of(context));
  }

  public span<T>(name: string, options: SpanOptions, fn: () => T): T {
    return Trace.span(name, options, fn);
  }

  public note(
    message: string,
    attributes?: Readonly<Record<string, unknown>>,
    level?: NoteLevel,
  ): void {
    Trace.note(message, attributes, level);
  }

  public tag(attributes: Readonly<Record<string, unknown>>): void {
    Trace.tag(attributes);
  }

  public current(): Option<TraceSpan> {
    return Trace.current();
  }

  public link(): Option<TraceLink> {
    return Trace.link();
  }
}
