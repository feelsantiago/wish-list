# Sensitive values redact themselves: `Sensitive<T>`

ADR-0035 redacts by **path**: a fixed list of places in a log line where a secret might
sit. ADR-0050 makes that list unworkable. `@Traced()` records parameters and results,
`note` and `tag` take arbitrary attributes, and none of them has a path a redact list
could know in advance. Paths describe where a value happens to sit. What we actually know
is which values are secret.

**`Sensitive<T>` wraps a credential: a value that grants access on its own and must never
reach a log line, a span or an error message. It is a runtime wrapper whose every
serialized form is `[redacted]`. Code that needs the value calls `.reveal()`, and that call
is the one greppable place where a secret leaves its wrapper. Credential fields in
`libs/domain` hold `Sensitive<…>`, so a domain object can be logged or recorded whole.
Emails are not wrapped: they are what an operator searches logs and traces by. The path
list stays, shrunk to transport credentials no domain type owns, and is shared by pino and
the tracing lib.**

```ts
const token = Sensitive.of(Uuid.generate());

JSON.stringify({ token }); // {"token":"[redacted]"}   pino, span attributes, failure metadata
`${token}`; // "[redacted]"             template literals, Failure messages
util.inspect(token); // [redacted]               console.log, pino-pretty, vitest diffs
token.reveal(); // '7f3c…'                  the only way out
token.equals(other); // compares revealed values; `===` compares wrappers
token.map(hash); // Sensitive<string>         derived values stay wrapped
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

Anything that grants access on its own:

| field                          | why                                                            |
| ------------------------------ | -------------------------------------------------------------- |
| `Reservation.token` (ADR-0015) | a bearer credential: whoever has it can cancel the Reservation |

- **Emails are not wrapped** (`User.email`, `Identity.email`, `Email.create`'s rejected
  input). An email is how a user identifies themselves to support. It is the key an
  operator searches logs, traces and failures by, and it doesn't grant access on its own.
  Wrapping it would hide the one field that ties an incident to a person.
- **Names are not wrapped** (`User.name`, a Reservation's viewer name). Names are display
  values: a Reservation's name exists precisely to be shown to other viewers (CONTEXT.md).
- **Credentials that never enter the domain** (the Firebase ID token, the `Authorization`
  header, cookies) stay covered by the key list below. No domain type holds them.
- **New credential fields** (an API key, a password reset token) are `Sensitive` from the
  first commit. This is a review rule.

### Effects on the domain

- **`Plain<T>` unwraps.** `Plain<Sensitive<X>>` is `Plain<X>`, checked before the generic
  object branch (ADR-0009's ordering note). `Entity.plain` calls `.reveal()`, and
  `Entity.from` calls `Sensitive.of`. The wire format and the database rows don't change.
- **Equality**: two wrappers are compared with `.equals`, never `===`, which is always
  false.
- **Zod schemas** validate the plain shape and stay as they are.
- **Tests**: vitest's `toEqual` sees no enumerable field on a `Sensitive`, so any two
  wrappers compare equal. Specs that round-trip a wrapped field assert `.equals` as well.

### The key list, shared

`RedactionPolicy`, also in `@wish-list/common-utils`, holds the **keys** that are secret
regardless of type: `authorization`, `cookie`, `set-cookie`, `token`, `password`.

- `HttpLoggingRedact` (ADR-0035) derives its pino paths from these keys. It no longer
  keeps its own list, and it stops censoring `email`.
- The tracing lib (ADR-0050) uses the same keys as a `JSON.stringify` replacer when it
  records a parameter, a result or an attribute.
- **`token` stays in the list after the domain wraps `Reservation.token`.** It's a
  backstop. A raw `token` key showing up means someone revealed a value and passed it on,
  and the backstop still censors it.

## Considered options

- **Path / key list only** (rejected). Nothing to change in the domain, but a list is only
  as complete as its author's imagination, and ADR-0050's recorded parameters are
  arbitrary shapes.
- **A branded `Sensitive` type** (rejected). Zero runtime cost and consistent with
  ADR-0006, but the brand is erased, so no logger or span could tell a sensitive string
  from any other.
- **Wrapping at the logging call site** (`note('x', { token: Sensitive.of(t) })`)
  (rejected). No domain change, but it relies on every caller remembering, and
  `@Traced({ params: ['request'] })` has no call site to remember at.
- **Wrapping emails as PII** (rejected). It was the first draft of this ADR. It keeps
  emails out of Grafana Cloud, but an operator could no longer find a user's requests or
  failures by the address the user reports, and every display site would need `.reveal()`.
- **Redacting in an OTel Collector** (rejected in ADR-0049). It would need an extra
  service, and wouldn't cover stdout.
- **Runtime wrapper on domain credentials, plus a shared key list for transport data**
  (chosen).

## Consequences

- `reveal()` is greppable. A review of where secrets leave their wrapper is
  `grep -rn "\.reveal()"`.
- The domain change touches only `Reservation` and `Plain<T>`. It is its own
  implementation step, ahead of the tracing lib.
- A test asserts the serialization routes (`JSON.stringify`, template literal,
  `util.inspect`, pino) all print `[redacted]`.
- Emails appear in logs, spans and failure metadata, and so in Grafana Cloud. Retention
  there (ADR-0049) is the control, and a deletion request has to account for it.
- Calling `.reveal()` and passing the result into a log is still possible. The key
  backstop catches it under known keys only. This is the residual risk, and review is the
  control.
