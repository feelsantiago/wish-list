# Traces and logs leave the API over OTLP to Grafana Cloud

ADR-0035 gives us structured pino logs with a request id. Logs reach Railway's log viewer
and stay there. Nothing shows one request as a tree of timed steps (guard, service,
repository, page fetch, LLM call), and no log line can be joined to a trace. Before M1 adds
six feature areas, the API needs traces, and its logs need to land where the traces are.
This ADR settles the backend and the export pipeline. The tracing API we write against
(ADR-0050), redaction (ADR-0051) and how logging relates to spans (ADR-0052) are decided
separately.

**The API runs the OpenTelemetry Node SDK, started before Nest by a preloaded
`instrumentation.js`. It exports traces and logs over OTLP (`http/protobuf`) to one
Grafana Cloud stack, shared by staging and production and told apart by the
`deployment.environment.name` resource attribute. stdout JSON stays as it is.**

```
apps/api process
  node --require ./instrumentation.js main.js
  ├─ instrumentation.js   NodeSDK: resource, auto-instrumentations, OTLP exporters
  └─ main.js              Nest app; pino writes JSON to stdout ──► Railway log viewer
        │
        ├─ spans ─────────────► OTLP /v1/traces ─┐
        └─ pino records ──────► OTLP /v1/logs  ──┴─► Grafana Cloud (Tempo + Loki)
           (via instrumentation-pino,                 one stack, filtered by
            trace_id/span_id on every line)           deployment.environment.name
```

### The SDK

- **Packages**: `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-proto`,
  `@opentelemetry/exporter-logs-otlp-proto`, and the instrumentations listed below. The
  libs only ever import `@opentelemetry/api`, which is a no-op until an SDK registers.
- **Instrumentations**: `http`, `express`, `@nestjs/core`, `undici` (the page fetcher and
  the LLM client both use `fetch`) and `pino`. Not `@opentelemetry/auto-instrumentations-node`:
  it loads ~40 instrumentations we don't use, which costs startup time and memory on Hobby.
- **No database instrumentation exists** for libsql or Drizzle. Repository spans come from
  our own API (ADR-0050).
- **Health checks are not traced.** The `http` instrumentation ignores `GET /api/health`.
  Railway calls it constantly, and its spans would use up quota for nothing.
- **Sampling**: parent-based, always on. Traffic is low, so every trace is kept. Revisit
  when the free tier's trace volume becomes the limit.

### Loaded before Nest

Instrumentations patch modules when they are `require`d, so the SDK must start before
`main.js` loads Express, Nest or pino. The app is a webpack bundle, but npm dependencies
stay external (the Nx node target's default; the image runs `npm ci`), so they are still
loaded through `require` and can be patched.

- `apps/api/src/instrumentation.ts` becomes a third webpack entry, next to `main` and
  `migrate` (ADR-0046).
- The Dockerfile's `CMD` becomes `node --require ./instrumentation.js main.js`.
- `nx serve api` preloads it the same way: the serve target's `runtimeArgs` is
  `["--require", "./apps/api/dist/instrumentation.js"]`. Local dev runs the same SDK as
  production.
- `migrate.js` is not instrumented.
- `instrumentation.ts` stays tiny. It starts the SDK, exposes its shutdown, and imports
  nothing from the workspace. The exporters are flushed during Nest's shutdown
  (`enableShutdownHooks`), after the app stops taking requests, so the spans of the last
  requests aren't lost on a redeploy. A separate `SIGTERM` listener could be cut off
  mid-flush, because Nest re-raises the signal once its hooks finish. So
  `instrumentation.ts` leaves the SDK's shutdown on `globalThis` under
  `Symbol.for('wish-list.telemetry.shutdown')`, and a `TelemetryShutdown` provider in
  `apps/api` calls it from `onApplicationShutdown`. The two are separate webpack bundles,
  so a global symbol is the only handle they share. The call always resolves: a failed
  final export is already reported by the SDK's diagnostic logger, and a rejected hook
  would make Nest exit with code 1.

### Configuration

The SDK reads the standard `OTEL_*` variables itself. Nothing is hardcoded.

| variable                      | value                                                                      | source                       |
| ----------------------------- | -------------------------------------------------------------------------- | ---------------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | the stack's OTLP gateway, `https://otlp-gateway-<region>.grafana.net/otlp` | Infisical → Railway          |
| `OTEL_EXPORTER_OTLP_HEADERS`  | `Authorization=Basic <base64(instanceId:token)>`                           | Infisical → Railway (secret) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`                                                            | Infisical → Railway          |
| `OTEL_SERVICE_NAME`           | `wishlist-api`                                                             | Infisical → Railway          |
| `OTEL_RESOURCE_ATTRIBUTES`    | `deployment.environment.name=staging` or `production`                      | Infisical → Railway          |

- **These variables are not part of the app's zod `Env` (ADR-0033).** They are read
  before Nest exists, by code we don't own.
- **The SDK always starts. Only the exporters depend on the endpoint.** With
  `OTEL_EXPORTER_OTLP_ENDPOINT` unset, `instrumentation.ts` registers no exporters, so
  spans are created and context flows, but nothing is sent. Left to its defaults, the SDK
  would export to `localhost:4318` and log connection errors. This is what `npm start`
  does, so local dev exercises the same tracing code paths as production.
- **The token is a Grafana Cloud access-policy token with write scopes only**
  (`traces:write`, `logs:write`, `metrics:write`). If it leaks, it can push data but
  can't read any. Staging and production use separate tokens, so one can be revoked
  without touching the other.
- **`service.version`** is the same `sha-<short>` the image is tagged with (ADR-0047), so
  a trace names the exact build that served it. It is baked into the image, not set at
  deploy: `image.yml` passes it as the `VERSION` build arg, the Dockerfile turns it into
  `SERVICE_VERSION`, and `Telemetry` adds it as a resource attribute. The image is
  immutable and named by that sha, so promotion, `restore-staging` and rollbacks report
  the right version with no deploy-time step. A deploy-time variable would have to merge
  with the Infisical-synced `OTEL_RESOURCE_ATTRIBUTES`, and changing a Railway variable
  redeploys the service.
- **Railway's own tracing stays off.** It would inject its own `OTEL_*` variables on
  deploy, pointing at Railway's receiver instead of Grafana.

### Logs

`@opentelemetry/instrumentation-pino` does two things:

1. It adds `trace_id`, `span_id` and `trace_flags` to every pino line. This includes
   stdout, so Railway's viewer shows them too.
2. It sends each record to the OTel Logs SDK, which exports it to Loki.

The record it sends is the serialized pino line, after `redact` has run (ADR-0035). A
redacted field is censored in Loki exactly as it is on stdout. The implementation step
adds a test asserting this.

stdout JSON keeps flowing. It costs nothing, and Railway's viewer still works when Grafana
can't be reached.

## Considered options

- **Railway Tracing for staging, Grafana for production** (rejected). Railway Tracing
  is free and needs no setup, but it's a preview feature, traces only. It would give
  the two environments different tools, so a bug seen on staging couldn't be
  investigated the way it would be in production.
- **Honeycomb** (rejected). Best trace querying, but logs and metrics are second-class,
  and we want logs and traces joined in one place.
- **Axiom** (rejected). Generous log ingest, but a weaker trace UI.
- **An OTel Collector on Railway between the API and Grafana** (rejected). It would allow
  tail sampling and collector-side redaction, but it's one more always-on service on
  Hobby. Redaction happens in the API instead (ADR-0051).
- **`pino-opentelemetry-transport` for logs** (rejected). It's a separate worker-thread
  transport, and it doesn't add `trace_id` to stdout lines. `instrumentation-pino` does
  both.
- **One Grafana stack, both environments, OTel SDK preloaded** (chosen).

## Consequences

- Staging and production share one free-tier quota. A noisy pull request on staging can
  use up production's trace budget for the month. The fix, if that happens, is sampling
  staging down through `OTEL_TRACES_SAMPLER_ARG`, with no code change.
- Grafana Cloud's free-tier limits (ingest volume, 14-day retention as of writing) are
  outside our control. The pipeline is plain OTLP, so moving to another backend means
  changing the endpoint and headers, nothing else.
- Five new variables in each Infisical environment (`staging`, `prod`), synced to Railway
  like the rest (ADR-0045). `service.version` comes from the image, not Infisical.
- To look at traces locally, a `compose.yml` at the repository root runs
  `grafana/otel-lgtm`: Grafana, Tempo, Loki and an OTLP receiver in one container. Grafana
  is mapped to host port `3001`, because the API already uses `3000`. The receiver is on
  `4318`. `npm run start:traced` starts the container (`docker compose up -d --wait`),
  then runs `npm start` with `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` and
  `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=local`. There is no cloud `dev`
  environment and no `dev` Grafana token. Local traces never leave the laptop.
- The SDK adds startup time and memory. Measure both on staging before production.
- Metrics are not in scope. `sdk-node` can export them later through the same endpoint
  and token.
