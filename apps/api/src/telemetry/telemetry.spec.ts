import type { IncomingMessage } from 'node:http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import {
  BatchSpanProcessor,
  NoopSpanProcessor,
} from '@opentelemetry/sdk-trace';
import { Telemetry } from './telemetry.js';

const ENDPOINT = { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318' };

describe('Telemetry', () => {
  describe('with OTEL_EXPORTER_OTLP_ENDPOINT set', () => {
    const options = Telemetry.fromEnv(ENDPOINT).options();

    it('exports spans in batches', () => {
      expect(options.spanProcessors).toHaveLength(1);
      expect(options.spanProcessors[0]).toBeInstanceOf(BatchSpanProcessor);
    });

    it('exports log records in batches', () => {
      expect(options.logRecordProcessors).toHaveLength(1);
      expect(options.logRecordProcessors[0]).toBeInstanceOf(
        BatchLogRecordProcessor,
      );
    });
  });

  describe('without an endpoint', () => {
    it.each([
      ['unset', {}],
      ['empty', { OTEL_EXPORTER_OTLP_ENDPOINT: '' }],
    ])('keeps tracing but sends nothing when %s', (_, env) => {
      const options = Telemetry.fromEnv(env).options();
      expect(options.spanProcessors).toHaveLength(1);
      expect(options.spanProcessors[0]).toBeInstanceOf(NoopSpanProcessor);
      expect(options.logRecordProcessors).toEqual([]);
    });
  });

  describe('instrumentations', () => {
    const instrumentations = Telemetry.fromEnv({})
      .options()
      .instrumentations.flat();

    it('are constructed disabled, for the SDK to enable', () => {
      expect(instrumentations).toHaveLength(5);
      instrumentations.forEach((instrumentation) =>
        expect(instrumentation.getConfig().enabled).toBe(false),
      );
    });

    it('ignore the health check, with or without a query string', () => {
      const http = instrumentations.find(
        (instrumentation) => instrumentation instanceof HttpInstrumentation,
      ) as HttpInstrumentation;
      const ignored = (url: string): boolean | undefined =>
        http
          .getConfig()
          .ignoreIncomingRequestHook?.({ url } as IncomingMessage);

      expect(ignored('/api/health')).toBe(true);
      expect(ignored('/api/health?probe=1')).toBe(true);
      expect(ignored('/api/wishlists')).toBe(false);
    });
  });

  describe('shutdown', () => {
    const HANDLE = Symbol.for('wish-list.telemetry.shutdown');
    const registry = globalThis as unknown as Record<symbol, unknown>;

    afterEach(() => {
      delete registry[HANDLE];
    });

    it('resolves when the SDK was never started', async () => {
      await expect(Telemetry.shutdown()).resolves.toBeUndefined();
    });

    it('calls the started SDK’s shutdown', async () => {
      const shutdown = vi.fn(() => Promise.resolve());
      registry[HANDLE] = shutdown;
      await Telemetry.shutdown();
      expect(shutdown).toHaveBeenCalledOnce();
    });

    it('resolves even when the final export fails', async () => {
      registry[HANDLE] = () => Promise.reject(new Error('ECONNREFUSED'));
      await expect(Telemetry.shutdown()).resolves.toBeUndefined();
    });
  });
});
