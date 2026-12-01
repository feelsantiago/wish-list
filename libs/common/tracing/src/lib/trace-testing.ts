import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

/**
 * Registers a real tracer provider for a spec, the way the SDK does in the app
 * (ADR-0049), and collects finished spans in memory (ADR-0050).
 *
 * ```ts
 * const tracing = TraceTesting.start();
 * afterEach(() => tracing.reset());
 * afterAll(() => tracing.stop());
 * ```
 */
export class TraceTesting {
  private constructor(
    private readonly exporter: InMemorySpanExporter,
    private readonly provider: TracerProvider,
    private readonly manager: AsyncLocalStorageContextManager,
  ) {}

  public static start(): TraceTesting {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const manager = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(manager);
    trace.setGlobalTracerProvider(provider);
    return new TraceTesting(exporter, provider, manager);
  }

  /** Spans ended so far, in the order they ended. */
  public spans(): ReadableSpan[] {
    return this.exporter.getFinishedSpans();
  }

  public reset(): void {
    this.exporter.reset();
  }

  /** Unregisters everything, so the next spec starts with no SDK. */
  public async stop(): Promise<void> {
    await this.provider.shutdown();
    this.manager.disable();
    trace.disable();
    context.disable();
  }
}
