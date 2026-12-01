import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Span } from '@opentelemetry/api';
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

  describe('service.version', () => {
    it('comes from SERVICE_VERSION, baked into the image', () => {
      expect(
        Telemetry.fromEnv({ SERVICE_VERSION: 'sha-abc1234' }).options()
          .resourceAttributes,
      ).toEqual({ 'service.version': 'sha-abc1234' });
    });

    it('is left out outside an image', () => {
      expect(Telemetry.fromEnv({}).options().resourceAttributes).toEqual({});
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

  describe('edge attributes on the server span', () => {
    const http = Telemetry.fromEnv({})
      .options()
      .instrumentations.flat()
      .find(
        (instrumentation) => instrumentation instanceof HttpInstrumentation,
      ) as HttpInstrumentation;

    function tagged(request: object): unknown {
      const setAttributes = vi.fn();
      http
        .getConfig()
        .applyCustomAttributesOnSpan?.(
          { setAttributes } as unknown as Span,
          request as IncomingMessage,
          {} as ServerResponse,
        );
      return setAttributes.mock.calls[0]?.[0];
    }

    it('tags the request id and the authenticated user', () => {
      expect(
        tagged({ id: 'req-1', user: { id: 'u-1', email: 'a@b.test' } }),
      ).toEqual({ 'app.request.id': 'req-1', 'enduser.id': 'u-1' });
    });

    it('tags only the request id on a public route', () => {
      expect(tagged({ id: 'req-1' })).toEqual({ 'app.request.id': 'req-1' });
    });

    it('tags nothing on an outgoing request', () => {
      expect(tagged({ method: 'GET' })).toEqual({});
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
