# Libs log through `Trace.note`; a note is a span event and a log line

> **Replaces ADR-0035's "log at the edge only" rule.** The rest of ADR-0035 stands:
> `LoggingModule`, the request id, `PinoFailureRenderer` and the output options.

ADR-0035 kept logging at the edge, with `libs/extraction` the one exception. The rule
existed because a log line deep in a service had no context, only a request id. ADR-0050
gives every layer that context: an active span, a trace id, and a `Trace` that reaches the
span from anywhere. A service that wants to record "vendor resolved as provisional" now has
two half-places to put it: a log line that Tempo never sees, or a span event that stdout
never shows. Neither is enough alone.

**A lib records what happened with `trace.note(message, attributes?, level?)`. One call
writes both: an event on the active span (when one is recording) and a pino log line
carrying the span's `trace_id` / `span_id`. Any lib allowed to import
`@wish-list/common-tracing` may note. Feature libs stop using Nest's `Logger`. Background
work, which has no request, opens its own root span and links it to the span that started
it.**

```ts
this.trace.note('vendor resolved', {
  'vendor.id': vendor.id,
  provisional: true,
});
this.trace.note(
  'structured data missing, falling back to llm',
  { strategy },
  'warn',
);
```

```
note('vendor resolved', {…})
 ├─ span recording? ── yes ──► span event 'vendor resolved' {…, 'log.level': 'info'} ──► Tempo
 └─ always ─────────────────► pino line {msg, …, trace_id, span_id, req.id}
                                 ├─► stdout (Railway viewer; pino-pretty locally)
                                 └─► instrumentation-pino ──► Loki (ADR-0049)
```

### `note`

- **Signature**: `note(message: string, attributes?: Attributes, level?: NoteLevel)`.
  `NoteLevel` is `'debug' | 'info' | 'warn' | 'error'`, default `'info'`. It's the same
  on the injected `Trace` and the static (ADR-0050).
- **One threshold.** `LOG_LEVEL` (ADR-0035) applies to both outputs. A note below it
  produces neither a log line nor a span event, so `debug` notes cost nothing in
  production and never use up trace quota.
- **The span event** is named by `message` and carries the attributes plus `log.level`.
- **The log line** is written at the note's level through the request-bound pino logger
  nestjs-pino already keeps (its `AsyncLocalStorage` store, falling back to the root
  logger outside a request). The line gets `req.id` like every other request log, and
  `trace_id` / `span_id` from `instrumentation-pino`. `@wish-list/common-logging` exposes
  this as `NoteSink`, a small static sink, so the tracing lib needs no DI to write.
  nestjs-pino doesn't export its store, so `NoteSink` is a `LoggingModule` provider that
  receives `PinoLogger` and keeps it in a static field on `onModuleInit`. Every write reads
  `PinoLogger.logger`, the public getter that resolves the request-bound logger or the
  root one. Before the module initialises (and in unit tests without it), `write` does
  nothing and every level counts as enabled, so span events aren't dropped there.
- **Redaction**: attributes go through `RedactionPolicy` and `Sensitive` (ADR-0051) once,
  before either output, so the event and the line can't differ. pino's own `redact` still
  runs on the line as the backstop.
- **A level isn't a status.** `note(..., 'error')` doesn't mark the span `ERROR`. Only the
  returned `Result` does (ADR-0050). An `error` note is for something that went wrong but
  was handled, such as a strategy failing before the next one succeeds.

### With no span

The note is **logged and nothing else**. This covers three cases:

- **Boot** (module factories, `onModuleInit`): no span exists. Legitimate.
- **A unit test with no SDK**: no span exists. Legitimate.
- **After the request ended** (fire-and-forget work, M2's in-process extraction): context
  still holds the request span, but it has ended, and OTel silently drops events on an
  ended span. The note checks `span.isRecording()` and treats an ended span as no span.
  The line is still written, so nothing is lost. But this case means a missing root
  span, see below.

The line has the same shape either way. A missing `trace_id` already says there was no
span.

### Background work gets its own root span, linked

Work that runs outside a request opens a root span at its entry point. That means the M2
sweeper, periodic tasks, and the after-response half of async extraction.

- **New options on `Trace.span` and `@Traced()`**: `root: true` starts a new trace instead
  of a child of whatever context is active. `links: TraceLink[]` adds OTel span links.
  `links` is on `span` only, because a decorator can't see runtime values.
- **`trace.link(): Option<TraceLink>`** captures the active span's context while the
  request is still running. The background half then opens
  `Trace.span('item.extract', { root: true, links: link.map((l) => [l]).unwrapOr([]) }, …)`.
- In Grafana, the background trace shows a link back to the request that queued it, and
  the request trace isn't stretched by work it doesn't wait for.
- **A sweeper re-dispatch has no request to link to.** It opens a plain root span. Its
  notes say which `Item` it picked up, and the `Item`'s `extraction_status` history
  (ADR-0023) supplies the rest.

### What stays as it is

- **pino-http's request line** (one per completed request, ADR-0035) and Nest's own
  framework logs.
- **The `FailureFilter`** still prints a failed request's chain through
  `PinoFailureRenderer`. That's the canonical "this request failed" line, at the edge
  where the HTTP status is known. The span's `failure` event (ADR-0050) is the same chain
  seen from the trace.
- **`libs/domain`** neither notes nor logs (ADR-0043).

### Migration

- `AccountService` and `IdentityVerifier` (`libs/authentication`) were the two Nest
  `Logger`s in libs. Both inject `Trace` now. The verifier's refusal is one note,
  `Authentication refused`, with the reason as `auth.refusal`.
- **Lint**: `@nestjs/common`'s `Logger` and `ConsoleLogger` are banned with
  `no-restricted-imports`, so the rule doesn't rely on review. The rule sits in the root
  ESLint config, because each project's flat config spreads it and a `libs/**` glob would
  resolve against the project's own directory. `apps/api` turns it off in its config:
  `main.ts` hands Nest's `Logger` to pino.
- **Module boundaries**: `common-tracing` carries `capability:tracing`, which
  `type:domain`, `type:data` and `type:ui` may not depend on (ADR-0050).

## Considered options

- **Keep edge-only logging, spans for everything inside** (rejected). Stdout and Railway's
  viewer would show nothing between "request in" and "request out", and the local
  pino-pretty console would stop being useful.
- **Logs and spans as separate calls** (rejected). Two calls per fact, and they drift: the
  log gets the detail, the span doesn't, or the other way round.
- **Notes through the OTel Logs API instead of pino** (rejected). One less hop to Loki, but
  no stdout and no pino-pretty, so the Railway viewer and local dev go dark.
- **Nest's `Logger` as the note's sink** (rejected). No new code in the logging lib, but
  structured attributes don't reliably survive Nest's `Logger` forwarding into
  nestjs-pino, and its `context` string duplicates what the span already names.
- **One `note`, span event plus pino line, root spans with links for background work**
  (chosen).

## Consequences

- ADR-0035 gets a header pointing here. Its edge-only rule and the `libs/extraction`
  exception no longer apply. Every lib allowed to import the tracing lib may note.
- Log volume grows with notes. `info` is for facts that explain a request ("fell back to
  llm"), `debug` for detail. Loki's free-tier ingest is the budget, and `LOG_LEVEL` is the
  dial.
- `@wish-list/common-tracing` depends on `@wish-list/common-logging` for the sink. The
  logging lib never depends on tracing, so there's no cycle.
- A note inside a `@Traced` method shows up three times in Grafana: as an event on the span,
  as a Loki line, and linked between the two by `trace_id`. That redundancy is the point.
