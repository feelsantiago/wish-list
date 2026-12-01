import type { ClientRequest, IncomingMessage } from 'node:http';
import type { Attributes } from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import {
  BatchLogRecordProcessor,
  type LogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { startNodeSdk } from '@opentelemetry/sdk-node';
import {
  BatchSpanProcessor,
  NoopSpanProcessor,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { match, P } from 'ts-pattern';

type Instrumentations = NonNullable<
  NonNullable<Parameters<typeof startNodeSdk>[0]>['instrumentations']
>;

/** The `startNodeSdk` options this class sets: all from-env, none from a file. */
interface SdkOptions {
  readonly resourceAttributes: Attributes;
  readonly spanProcessors: SpanProcessor[];
  readonly logRecordProcessors: LogRecordProcessor[];
  readonly instrumentations: Instrumentations;
}

type Shutdown = () => Promise<void>;

/**
 * The OpenTelemetry Node SDK (ADR-0049), started by `instrumentation.ts`
 * before Nest loads. Imports nothing from the workspace: a workspace lib could
 * pull in pino or Express before the instrumentations patch them.
 *
 * Service name and resource attributes come from the standard `OTEL_*`
 * variables. Exporters exist only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set;
 * without it spans still get ids and context still flows, but nothing is sent.
 */
export class Telemetry {
  /** Where `start` leaves the SDK's shutdown for Nest's shutdown hook. */
  private static readonly HANDLE = Symbol.for('wish-list.telemetry.shutdown');

  private static readonly HEALTH_PATH = '/api/health';

  private constructor(
    /** Empty when unset: no exporters. */
    private readonly endpoint: string,
    /** The image's `sha-<short>`, baked in at build time; empty outside an image. */
    private readonly version: string,
  ) {}

  public static fromEnv(env: NodeJS.ProcessEnv): Telemetry {
    return new Telemetry(
      env['OTEL_EXPORTER_OTLP_ENDPOINT'] ?? '',
      env['SERVICE_VERSION'] ?? '',
    );
  }

  /**
   * Flushes and stops the SDK. A no-op when it was never started, as in tests
   * and in `migrate.js`.
   *
   * Always resolves. A failed final export (Grafana unreachable) is already
   * reported by the SDK's diagnostic logger; rejecting here would make Nest's
   * shutdown hook exit with code 1 on an otherwise clean redeploy.
   */
  public static shutdown(): Promise<void> {
    return match(Telemetry.registry()[Telemetry.HANDLE])
      .with(P.nullish, () => Promise.resolve())
      .otherwise((shutdown) => shutdown().then(Telemetry.done, Telemetry.done));
  }

  private static done(): void {
    return;
  }

  private static registry(): Record<symbol, Shutdown | undefined> {
    return globalThis as unknown as Record<symbol, Shutdown | undefined>;
  }

  public start(): void {
    const sdk = startNodeSdk(this.options());
    Telemetry.registry()[Telemetry.HANDLE] = () => sdk.shutdown();
  }

  public options(): SdkOptions {
    return {
      resourceAttributes: this.resourceAttributes(),
      spanProcessors: this.spanProcessors(),
      logRecordProcessors: this.logRecordProcessors(),
      instrumentations: [
        // Constructed disabled: `startNodeSdk` enables them once its
        // providers are registered.
        new HttpInstrumentation({
          enabled: false,
          ignoreIncomingRequestHook: (request) => this.isHealthCheck(request),
          applyCustomAttributesOnSpan: (span, request) =>
            span.setAttributes(this.edgeAttributes(request)),
        }),
        new ExpressInstrumentation({ enabled: false }),
        new NestInstrumentation({ enabled: false }),
        new UndiciInstrumentation({ enabled: false }),
        new PinoInstrumentation({ enabled: false }),
      ],
    };
  }

  /** `service.version` names the exact build behind a trace (ADR-0049). */
  private resourceAttributes(): Attributes {
    return match(this.version)
      .with(P.string.minLength(1), (version) => ({
        'service.version': version,
      }))
      .otherwise(() => ({}));
  }

  private spanProcessors(): SpanProcessor[] {
    return match(this.endpoint)
      .with(P.string.minLength(1), () => [
        new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
      ])
      .otherwise(() => [new NoopSpanProcessor()]);
  }

  private logRecordProcessors(): LogRecordProcessor[] {
    return match(this.endpoint)
      .with(P.string.minLength(1), () => [
        new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() }),
      ])
      .otherwise(() => []);
  }

  /**
   * Tags the HTTP server span as it ends (ADR-0050): by then pino-http has set
   * `req.id` (ADR-0035) and the `AuthGuard` has set `req.user`. A trace can be
   * found from a log line's request id or from a user. Outgoing requests carry
   * neither, so they get nothing.
   */
  private edgeAttributes(request: ClientRequest | IncomingMessage): Attributes {
    return {
      ...match<unknown, Attributes>(request)
        .with({ id: P.string }, ({ id }) => ({ 'app.request.id': id }))
        .otherwise(() => ({})),
      ...match<unknown, Attributes>(request)
        .with({ user: { id: P.string } }, ({ user }) => ({
          'enduser.id': user.id,
        }))
        .otherwise(() => ({})),
    };
  }

  /** Railway polls it constantly; its spans would only burn quota. */
  private isHealthCheck(request: IncomingMessage): boolean {
    return (request.url ?? '').split('?')[0] === Telemetry.HEALTH_PATH;
  }
}
