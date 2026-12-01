import type { Span } from '@opentelemetry/api';
import { NoteSink, type NoteLevel } from '@wish-list/common-logging';
import { Option } from '@wish-list/common-result';
import { TraceAttributes } from './trace-attributes.js';

/**
 * A span `note` and `tag` can act on, without exposing OTel's `Span`: callers
 * can't end a span the decorator owns or set a status the returned `Result`
 * would contradict (ADR-0050).
 *
 * A note is a span event and a log line (ADR-0052). The event needs a span
 * that is still recording: an ended span, or no span at all, gets the line
 * only.
 */
export class TraceSpan {
  private constructor(private readonly span: Option<Span>) {}

  public static of(span: Span): TraceSpan {
    return new TraceSpan(Option.some(span));
  }

  /** No span: notes are logged only, tags do nothing. */
  public static detached(): TraceSpan {
    return new TraceSpan(Option.none());
  }

  public note(
    message: string,
    attributes: Readonly<Record<string, unknown>> = {},
    level: NoteLevel = 'info',
  ): void {
    if (!NoteSink.isLevelEnabled(level)) return;
    const recorded = TraceAttributes.from(attributes);
    this.recording().inspect((span) =>
      span.addEvent(message, { ...recorded, 'log.level': level }),
    );
    NoteSink.write(level, message, recorded);
  }

  public tag(attributes: Readonly<Record<string, unknown>>): void {
    this.recording().inspect((span) =>
      span.setAttributes(TraceAttributes.from(attributes)),
    );
  }

  private recording(): Option<Span> {
    return this.span.filter((span) => span.isRecording());
  }
}
