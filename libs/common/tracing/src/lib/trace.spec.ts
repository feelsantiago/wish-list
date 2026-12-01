import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { context, trace as otel, type Span } from '@opentelemetry/api';
import { Test } from '@nestjs/testing';
import { NoteSink } from '@wish-list/common-logging';
import type { PinoLogger } from 'nestjs-pino';
import type { Logger } from 'pino';
import { TraceTesting } from './trace-testing.js';
import { Trace } from './trace.js';
import { TracingModule } from './tracing.module.js';

const LEVELS = ['debug', 'info', 'warn', 'error'];

/** Installs NoteSink over a fake pino logger at `level`, as LoggingModule would. */
function sink(level = 'info'): { logger: Logger; sink: NoteSink } {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    isLevelEnabled: (l: string) => LEVELS.indexOf(l) >= LEVELS.indexOf(level),
  } as unknown as Logger;
  const installed = new NoteSink({ logger } as unknown as PinoLogger);
  installed.onModuleInit();
  return { logger, sink: installed };
}

function inSpan<T>(fn: (span: Span) => T): T {
  return otel.getTracer('spec').startActiveSpan('work', (span) => {
    const result = fn(span);
    span.end();
    return result;
  });
}

describe('Trace', () => {
  const tracing = TraceTesting.start();
  let installed: ReturnType<typeof sink>;

  beforeEach(() => {
    installed = sink();
  });

  afterEach(() => {
    installed.sink.onModuleDestroy();
    tracing.reset();
  });

  afterAll(() => tracing.stop());

  describe('note', () => {
    it('adds an event to the active span and writes the same attributes to the log', () => {
      inSpan(() =>
        Trace.note(
          'vendor resolved',
          { 'vendor.id': 'v1', token: 't' },
          'warn',
        ),
      );

      const [span] = tracing.spans();
      expect(span?.events).toHaveLength(1);
      expect(span?.events[0]?.name).toBe('vendor resolved');
      expect(span?.events[0]?.attributes).toEqual({
        'vendor.id': 'v1',
        token: '[redacted]',
        'log.level': 'warn',
      });
      expect(installed.logger.warn).toHaveBeenCalledWith(
        { 'vendor.id': 'v1', token: '[redacted]' },
        'vendor resolved',
      );
    });

    it('defaults to info', () => {
      inSpan(() => Trace.note('hello'));
      expect(tracing.spans()[0]?.events[0]?.attributes).toEqual({
        'log.level': 'info',
      });
      expect(installed.logger.info).toHaveBeenCalledWith({}, 'hello');
    });

    it('only logs when no span is active', () => {
      Trace.note('booting', { phase: 'init' });
      expect(tracing.spans()).toEqual([]);
      expect(installed.logger.info).toHaveBeenCalledWith(
        { phase: 'init' },
        'booting',
      );
    });

    it('only logs when the active span has already ended', () => {
      const span = otel.getTracer('spec').startSpan('request');
      span.end();

      context.with(otel.setSpan(context.active(), span), () =>
        Trace.note('after response'),
      );

      expect(tracing.spans()[0]?.events).toEqual([]);
      expect(installed.logger.info).toHaveBeenCalledWith({}, 'after response');
    });

    it('produces neither output below the log level', () => {
      installed.sink.onModuleDestroy();
      installed = sink('warn');

      inSpan(() => Trace.note('detail', {}, 'debug'));

      expect(tracing.spans()[0]?.events).toEqual([]);
      expect(installed.logger.debug).not.toHaveBeenCalled();
    });
  });

  describe('tag', () => {
    it('sets redacted attributes on the active span', () => {
      inSpan(() => Trace.tag({ 'item.url.host': 'shop.test', cookie: 'sid' }));
      expect(tracing.spans()[0]?.attributes).toEqual({
        'item.url.host': 'shop.test',
        cookie: '[redacted]',
      });
    });

    it('does nothing without an active span', () => {
      expect(() => Trace.tag({ a: 1 })).not.toThrow();
      expect(tracing.spans()).toEqual([]);
    });
  });

  describe('current', () => {
    it('is None outside any span', () => {
      expect(Trace.current().isNone()).toBe(true);
    });

    it('captures the span so it can be tagged from outside its context', () => {
      const span = otel.getTracer('spec').startSpan('captured');
      const captured = context.with(otel.setSpan(context.active(), span), () =>
        Trace.current(),
      );

      captured.inspect((s) => s.tag({ late: true }));
      span.end();

      expect(tracing.spans()[0]?.attributes).toEqual({ late: true });
    });
  });

  describe('link', () => {
    it('is None outside any span', () => {
      expect(Trace.link().isNone()).toBe(true);
    });

    it("captures the active span's context", () => {
      const link = inSpan((span) =>
        Trace.link().map((l) => l.context.spanId === span.spanContext().spanId),
      );
      expect(link.unwrapOr(false)).toBe(true);
    });
  });

  describe('injected through TracingModule', () => {
    it('delegates to the same implementation as the statics', async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [TracingModule],
      }).compile();
      const injected = moduleRef.get(Trace);

      inSpan(() => {
        injected.tag({ via: 'injection' });
        injected.note('injected note');
      });

      const [span] = tracing.spans();
      expect(span?.attributes).toEqual({ via: 'injection' });
      expect(span?.events[0]?.name).toBe('injected note');
      expect(injected.current().isNone()).toBe(true);
      expect(injected.link().isNone()).toBe(true);
    });
  });
});
