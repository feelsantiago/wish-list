# Sensitive values redact themselves: `Sensitive<T>`

ADR-0035 redacts by **path**. pino censors `email` at the top level, one level down, and
inside failure metadata, and its consequences admit the gap: an `email` nested deeper than
the listed paths is printed. ADR-0050 makes the gap wider. `@Traced()` records parameters
and results, `note` and `tag` take arbitrary attributes, and none of them has a path a
redact list could know in advance. Paths describe where a value happens to sit. What we
actually know is which values are secret.

**`Sensitive<T>` wraps a value that must never reach a log line, a span or an error
message. It is a runtime wrapper whose every serialized form is `[redacted]`. Code that
needs the value calls `.reveal()`, and that call is the one greppable place where a secret
leaves its wrapper. PII and credential fields in `libs/domain` hold `Sensitive<…>`, so a
domain object can be logged or recorded whole. The path list stays, shrunk to transport
data no domain type owns (headers), and is shared by pino and the tracing lib.**

```ts
const email = Sensitive.of(Email.from('jane@x.com'));

JSON.stringify({ email });       // {"email":"[redacted]"}   pino, span attributes, failure metadata
`${email}`;                      // "[redacted]"             template literals, Failure messages
util.inspect(email);             // [redacted]               console.log, pino-pretty, vitest diffs
email.reveal();                  // 'jane@x.com'             the only way out
email.equals(other);             // compares revealed values; `===` compares wrappers
email.map(Email.localPart);      // Sensitive<string>         derived values stay wrapped
```

### Shape

- **A class, like `Option`.** A brand (ADR-0006) costs nothing at runtime, so nothing at
  runtime could see it, and redaction is a runtime concern. That is the one difference that
  matters here.
- **The value sits in a TypeScript `private` field, defined non-enumerable.** The
  project doesn't use JS `#private` fields, so the language stays uniform. Defining the
  field with `enumerable: false` keeps it absent from `Object.keys`, spread and structured
  clone, so even a serializer that ignores `toJSON` can't reach it.
- **`toJSON`, `toString` and `Symbol.for('nodejs.util.inspect.custom')`** all return
  `'[redacted]'`. `Symbol.for` needs no `node:` import, so the class stays isomorphic
  (ADR-0043).
- **Members**: `Sensitive.of(value)`, `reveal()`, `map(fn)` (returns `Sensitive`),
  `equals(other)`. There's no `unwrapOr` or `match`: absence is `Option<Sensitive<T>>`, not
  something `Sensitive` itself models.
- **Home**: `@wish-list/common-utils`, which `libs/domain` already depends on and which
  has no `node:` imports.

### What is wrapped

Anything that identifies a person privately, or grants access on its own:

| field                           | why                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------- |
| `User.email`, `Identity.email`  | PII, and the reason ADR-0035's paths exist                                         |
| `Reservation.token` (ADR-0015)  | a bearer credential: whoever has it can cancel the Reservation                     |
| rejected input in `DomainFailure.validation` from `Email.create` | the raw string that failed validation, before it ever became an `Email` |

- **Names are not wrapped** (`User.name`, a Reservation's viewer name). Names are display
  values: a Reservation's name exists precisely to be shown to other viewers (CONTEXT.md).
  They identify a person far less than an email does, and wrapping them would cost a
  `.reveal()` at every display site. Revisit if a name ever becomes a login key.
- **Credentials that never enter the domain** (the Firebase ID token, the `Authorization`
  header) stay covered by the path list below. No domain type holds them.
- **New fields** of the same kind (a Reservation guest's email in Pro, an API key) are
  `Sensitive` from the first commit. This is a review rule.

### Effects on the domain

- **`Plain<T>` unwraps.** `Plain<Sensitive<X>>` is `Plain<X>`, checked before the generic
  object branch (ADR-0009's ordering note). `Entity.plain` calls `.reveal()`, and
  `Entity.from` calls `Sensitive.of`. The wire format and the database rows don't change.
  `GET /me` still returns the caller's own email, because `plain` is the deliberate way
  out.
- **Equality**: `User.sync`'s email drift check (`identity.email !== user.email`) becomes
  `!identity.email.equals(user.email)`. `===` on two wrappers is always false, so a missed
  site re-syncs every sign-in rather than leaking. That is visible and harmless.
- **`Email.localPart`** keeps taking an `Email`. Callers go through `email.map(...)` or
  `reveal()` first. The fallback name (ADR-0040) is shown to the user, so its caller
  reveals it.
- **Zod schemas** (`User.$`, `Email.$`) validate the plain shape and stay as they are.

### The path list, shared

`RedactionPolicy`, also in `@wish-list/common-utils`, holds the **keys** that are secret
regardless of type: `authorization`, `cookie`, `set-cookie`, `email`, `token`, `password`.

- `HttpLoggingRedact` (ADR-0035) derives its pino paths from these keys. It no longer
  keeps its own list.
- The tracing lib (ADR-0050) uses the same keys as a `JSON.stringify` replacer when it
  records a parameter, a result or an attribute.
- **`email` and `token` stay in the list after the domain wraps them.** They're a
  backstop. A raw `email` key showing up means someone revealed a value and passed it on,
  and the backstop still censors it.

## Considered options

- **Path / key list only** (rejected). Nothing to change in the domain, but a list is only
  as complete as its author's imagination, and ADR-0050's recorded parameters are
  arbitrary shapes.
- **A branded `Sensitive` type** (rejected). Zero runtime cost and consistent with
  ADR-0006, but the brand is erased, so no logger or span could tell a sensitive string
  from any other.
- **Wrapping at the logging call site** (`note('x', { email: Sensitive.of(e) })`)
  (rejected). No domain change, but it relies on every caller remembering, and
  `@Traced({ record: ['params'] })` has no call site to remember at.
- **Redacting in an OTel Collector** (rejected in ADR-0049). It would need an extra
  service, and wouldn't cover stdout.
- **Runtime wrapper on domain fields, plus a shared key list for transport data**
  (chosen).

## Consequences

- `reveal()` is greppable. A review of where secrets leave their wrapper is
  `grep -rn "\.reveal()"`.
- The domain change touches `User`, `Identity`, `Email.create`'s failure metadata, and
  `Reservation`, along with their `plain`/`from` and specs. It is its own implementation
  step, ahead of the tracing lib, so the tracing lib never sees an unwrapped email.
- A test asserts the four serialization routes (`JSON.stringify`, template literal,
  `util.inspect`, pino with an OTel log record) all print `[redacted]`.
- Calling `.reveal()` and passing the result into a log is still possible. The key
  backstop catches it under known keys only. This is the residual risk, and review is the
  control.
- ADR-0035's consequence about deeply nested emails is resolved for domain values. It
  still applies to raw strings under unknown keys.
