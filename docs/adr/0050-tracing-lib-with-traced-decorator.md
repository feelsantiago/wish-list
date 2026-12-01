# Spans come from `@wish-list/common-tracing`: a `@Traced()` decorator and an injectable `Trace`

ADR-0049 runs the OpenTelemetry SDK and exports what it records. The automatic
instrumentations stop at the HTTP layer and outgoing `fetch` calls. Inside, the work that
actually explains a slow or failed request is invisible: services, repositories (libsql and
Drizzle have no instrumentation), the extractor's strategies, the LLM call. Writing raw
`tracer.startActiveSpan` in every method is verbose. It also gets one thing wrong
everywhere: our methods return `Result` / `AsyncResult` rather than throw, so OTel's
default "exception means error" never fires.

**`@wish-list/common-tracing` (`libs/common/tracing`) gives two ways to open a span: the
`@Traced()` method/class decorator for whole methods, and `span(...)` for a block inside
one. Both end the span from the returned `Result`. `note(...)` and `tag(...)` act on
whichever span is active when they're called, from any depth, without passing anything
down. All of these live on `Trace`, a provider of the global `TracingModule`. Like Nest's
own `Logger`, every method on it also exists as a static: providers inject `Trace`, and
code outside DI (plain classes, boot) calls `Trace.note(...)`. The lib
depends on `@opentelemetry/api`, never the SDK, and on `@wish-list/common-logging` for
the log half of a note (ADR-0052). The API registers the SDK
everywhere, local dev included (ADR-0049). The lib is a no-op only where nothing registers
one, which means unit tests that don't ask for it.**

```ts
@Injectable()
@Traced() // every public method gets a span: `ItemService.<method>`
export class ItemService {
  public constructor(
    @Inject(Trace) private readonly trace: Trace,
    @Inject(Extractor) private readonly extractor: Extractor,
  ) {}

  @Traced({
    name: 'item.create',
    params: ['user', 'request'],
    result: true,
  })
  public create(
    user: ActiveUser,
    request: CreateItemRequest,
  ): AsyncResult<Item, ServiceFailure> {
    return Result.safeTry(this, async function* () {
      const url = yield* Url.create(request.url).mapErr(ServiceFailure.invalid);
      this.trace.tag({ 'item.url.host': url.host });
      const extraction = yield* this.extractor
        .extract(url)
        .mapErr(ServiceFailure.unexpected);
      this.trace.note('extraction finished', { strategy: extraction.strategy });
      // ...
    });
  }
}

// outside DI (a plain strategy class): the static form, one span per strategy tried
Trace.span(
  'structured.strategy',
  { attributes: { strategy: strategy.name } },
  () => strategy.parse(document),
);
```

### `@Traced(options?)`

| option       | default                | effect                                                                                                              |
| ------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `name`       | `ClassName.methodName` | span name                                                                                                           |
| `params`     | `[]`                   | records the arguments, labelled by position, as `app.params.<label>`. Arguments past the last label aren't recorded |
| `result`     | `false`                | records the `Ok` value (or plain return value) as `app.result`                                                      |
| `attributes` | `{}`                   | fixed attributes added to every span of this method                                                                 |

- **Fixed attributes on every span**: `code.function.name` (`ClassName.methodName`, the
  OTel semantic convention), whatever `name` is.
- **Recorded values** go to `app.params.<name>` and `app.result`. A primitive is recorded
  as is. Anything else is `JSON.stringify`'d, so a domain value records the same fields
  its serialized form has (ADR-0009). Every value goes through the redaction of ADR-0051
  first, and is cut at 1 KB with a `…[truncated]` marker. An attribute can't be nested, and
  a whole `Wishlist` with its items on every span would blow the attribute budget.
- **A label is the opt-in.** There's no separate switch for arguments: naming one records
  it, so an argument can't be recorded under a meaningless index, and a label can't be
  silently ignored.
- **`result` records the `Ok` value only.** An `Err` is always recorded (see below), so
  it needs no opt-in.
- **On a class**, `@Traced()` wraps every method declared on it, with the defaults. A
  method-level `@Traced()` replaces the class-level one for that method; it doesn't stack.
  Getters, setters and the constructor are left alone. Nest's lifecycle hooks
  (`onModuleInit`, `onApplicationShutdown`, …) are skipped too, by name, so boot work
  doesn't produce traces without a parent.
- **`@Untraced()` opts a method out of the class-level decorator.** TypeScript's `private`
  is erased at runtime, so the decorator can't tell a private helper from a public
  method. Without the marker, every private helper becomes a nested span. Mark the helpers
  that only add noise. A helper that does real work (a query, a fetch) can stay traced.
- **Options are value lists, not callbacks.** There is no `params: (args) => …`. A value
  that mustn't be recorded is marked `Sensitive` (ADR-0051) at its source, not filtered at
  each call site.

### Ending the span from the return value

The decorator, and `span` (injected or static), look at what the wrapped function returns:

| returns                    | span ends                | status                                                                     |
| -------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| `Ok`                       | immediately              | unset                                                                      |
| `Err`                      | immediately              | `ERROR`, with `failure.name`, and a `failure` event carrying the chain     |
| `AsyncResult`              | when its promise settles | as `Ok` / `Err`. The caller gets a new `AsyncResult` over the same outcome |
| `Promise` of anything else | when it settles          | unset, or `ERROR` with `recordException` if it rejects                     |
| anything else              | immediately              | unset                                                                      |
| throws                     | immediately              | `ERROR`, `recordException`, then rethrows unchanged                        |

- **The failure chain is the one `PinoFailureRenderer` builds** (ADR-0035): the same
  `[{ name, message, metadata }]`, top first, as one JSON string attribute on the
  `failure` event. A failure looks the same in Loki and Tempo. The flattening moves out of
  the renderer into a function both share. Stacks are left out of spans: the log line
  already has them, and they're the biggest part of a chain.
- **Every `Err` marks its own span `ERROR`**, a `not-found` included. The step did fail. The
  HTTP server span follows the OTel HTTP convention instead (only 5xx is an error), so
  error-rate queries over server spans don't count a 404. To find failing steps, query
  for `failure.name`.
- **The span is active while the method runs.** The decorator opens it with
  `startActiveSpan`, and the method is called inside that callback. Everything the method
  starts, including the async steps of a `Result.safeTry` body, runs in the span's
  context (via OTel's `AsyncLocalStorage` context manager), so nested `@Traced` methods
  become child spans.
- **Not supported**: `Observable` and generator return values are treated as "anything
  else" and end immediately. No traced method returns either today. Nest interceptors
  return `Observable`s, but they are covered by the `@nestjs/core` instrumentation.

### Nest metadata survives the wrapper

Replacing `descriptor.value` would drop the metadata Nest stores on the original function:
route paths, guards, `@AllowDeactivated()`. The decorator copies every
`Reflect.getMetadataKeys` entry from the original to the wrapper, and keeps `name` and
`length`. This means `@Traced()` is safe on controllers and works in any decorator order.
A spec in the lib asserts it with a real `@Get()` route.

### `Trace` and `TracingModule`

`TracingModule` is `@Global()`, provides `Trace`, and is imported once by `apps/api`,
next to `LoggingModule`. It has no options yet. The tracer is OTel's process-global one,
and nothing in the lib is configurable per app so far. When something is, it gets a
`ConfigurableModuleBuilder` like `LoggingModule` (ADR-0035).

`Trace` follows Nest's `Logger`: each method exists twice, with the same signature and
behaviour.

- **Instance, injected**: `@Inject(Trace) private readonly trace: Trace`, then
  `this.trace.note(...)`. This is the default inside Nest providers. It reads like the rest
  of the codebase, and a spec can replace it with a fake through `overrideProvider(Trace)`
  instead of registering an exporter.
- **Static, global**: `Trace.note(...)`. For code DI doesn't reach: the extractor's plain
  strategy classes, boot code, the decorator itself.
- Both delegate to the same static implementation, so there is no state an instance could
  drift on. The instance is a seam for DI and tests, not a second implementation.
- `@Traced()` stays a decorator, not an injection: decorators run when the class is
  defined, before any container exists.
- **`Trace` is a live handle, not a captured span.** Being a singleton, it can't hold "the
  current span": that changes on every call, and within one request as nested `@Traced`
  methods open child spans. Each method looks up the active span when it's called. An
  injected span value would be frozen at boot, and a `Scope.REQUEST` provider would be
  per request rather than per span, and would make every service that injects it
  request-scoped too.

Its methods:

- `note(message, attributes?)` adds an event to the active span. ADR-0052 decides how a
  note also becomes a log line, including when no span is active.
- `tag(attributes)` sets attributes on the active span, after redaction (ADR-0051). With
  no active span it does nothing.
- `span(name, options, fn)` opens a child span around `fn`. It takes the same options as
  `@Traced()` (minus `params`) and follows the same return-value rules.
- `current(): Option<TraceSpan>` is the escape hatch, rarely needed: it captures the
  active span to tag later, from a callback that runs outside the span's context. It is
  `None` outside any span (boot, or a unit test with no SDK). `TraceSpan` has the same
  `note` and `tag`.
- No method exposes OTel's `Span`. Callers can't end a span the decorator owns, or set a
  status the return value would contradict.

### Who uses it

- **May import it**: `service` libs, `libs/database`, `libs/extraction`,
  `libs/authorization`, `libs/authentication`, `libs/common/http`, `apps/api`. This is
  enforced with module-boundary tags.
- **Must not**: `libs/domain` (ADR-0043 keeps it free of runtime dependencies), `data`
  and `ui` libs.
- **Spans recorded by the edge**: the HTTP server span carries `enduser.id` (the `User`
  id, never the Firebase uid) and `app.request.id` (the id chosen by
  `HttpLoggingRequest`, ADR-0035). A trace can then be found from a Railway log line or
  a user report. Both are set by the http instrumentation's `applyCustomAttributesOnSpan`
  hook in `apps/api`'s `Telemetry`, which runs as the server span ends and reads
  `req.id` (set by pino-http) and `req.user` (set by the `AuthGuard`). A `Trace.tag`
  inside the guard would land on whichever Nest span is active, not the server span.
- **Repositories** are `@Traced()` at the class level. That gives database timing that no
  instrumentation provides. Rows are never recorded: repositories set neither `params`
  nor `result`, so neither the rows they take nor the rows they return land on a span.
- **Testing**: the lib's `/testing` entry exports a helper that registers an
  `InMemorySpanExporter` for a spec and returns the finished spans.

## Considered options

- **Raw `@opentelemetry/api` in each lib** (rejected). No new lib, but every method repeats
  the start / try / end / status dance, and each one has to know that an `Err` is a
  failure.
- **Injectable only** (rejected). It reads like Nest, but decorators can't inject, and
  plain classes (the extractor's strategies) aren't always Nest providers.
- **Static namespace only** (rejected). Works everywhere, but services would reach for a
  global instead of a declared dependency, and specs couldn't swap it through the
  container.
- **Recording arguments by default** (rejected). It's "powerful" for free, but a
  `request` body, an `ActiveUser` or a whole row would land on every span, and every
  class-level `@Traced()` so far had to turn it off. Recording is opt-in per method
  (`params: [...]`, `result: true`); what is recorded is redacted (ADR-0051) and capped.
- **A predicate option to pick what is recorded** (rejected). Options here are value lists.
  Secrecy is a property of the value (`Sensitive`), not of each call site.
- **Decorator plus `Trace`, injected or static like Nest's `Logger`, Result-aware**
  (chosen).

## Consequences

- ADR-0035's "log at the edge only" rule no longer describes the code. ADR-0052 replaces
  it.
- `Failure` flattening moves out of `PinoFailureRenderer` into a shared function used by
  the renderer and the tracing lib. The renderer's output doesn't change.
- A parameter rename isn't caught by the compiler: `params` names positions, not
  identifiers. A wrong label is cosmetic, not a leak. Redaction depends on the value, not
  the label.
- Span attributes are counted against Grafana's trace quota. If a class-level `@Traced()`
  on hot, cheap methods costs more than it shows, the fix is to move the decorator to the
  methods that matter.
- The decorator relies on `experimentalDecorators` (what Nest uses). If the workspace ever
  moves to standard decorators, the decorator is rewritten. `Trace` isn't affected.
- Two ways to reach the same thing invite mixing. The rule: a Nest provider injects
  `Trace`; only code without a container uses the statics. Review enforces it, not lint.
