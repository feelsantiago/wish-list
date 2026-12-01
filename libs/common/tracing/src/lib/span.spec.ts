import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { Failure } from '@wish-list/common-error';
import { AsyncResult, Result } from '@wish-list/common-result';
import { TraceTesting } from './trace-testing.js';
import { Trace } from './trace.js';

function only(tracing: TraceTesting): ReadableSpan {
  const spans = tracing.spans();
  expect(spans).toHaveLength(1);
  return spans[0] as ReadableSpan;
}

function chainOf(span: ReadableSpan): unknown {
  const event = span.events.find((e) => e.name === 'failure');
  return JSON.parse(String(event?.attributes?.['failure.chain']));
}

describe('Trace.span', () => {
  const tracing = TraceTesting.start();
  afterEach(() => tracing.reset());
  afterAll(() => tracing.stop());

  describe('Ok', () => {
    it('ends the span with no status and returns the same result', () => {
      const result = Result.ok(42);
      expect(Trace.span('work', {}, () => result)).toBe(result);
      const span = only(tracing);
      expect(span.ended).toBe(true);
      expect(span.status.code).toBe(SpanStatusCode.UNSET);
      expect(span.attributes).toEqual({});
    });

    it('records the Ok value as app.result only when asked', () => {
      Trace.span('work', { record: ['result'] }, () =>
        Result.ok({ id: 'i1', token: 't' }),
      );
      expect(only(tracing).attributes).toEqual({
        'app.result': '{"id":"i1","token":"[redacted]"}',
      });
    });
  });

  describe('Err', () => {
    const failure = Failure.from(
      Failure.create('not-found', 'Wishlist not found', { id: 'w1' }),
      { password: 'p' },
      'lookup-failed',
    );

    it('marks the span ERROR with failure.name and the chain as an event', () => {
      const result = Trace.span('work', { record: ['result'] }, () =>
        Result.err(failure),
      );

      expect(result.isErr()).toBe(true);
      const span = only(tracing);
      expect(span.status).toEqual({
        code: SpanStatusCode.ERROR,
        message: 'Wishlist not found',
      });
      expect(span.attributes).toEqual({ 'failure.name': 'lookup-failed' });
      expect(chainOf(span)).toEqual([
        {
          name: 'lookup-failed',
          message: 'Wishlist not found',
          metadata: { id: 'w1', password: '[redacted]' },
        },
        {
          name: 'not-found',
          message: 'Wishlist not found',
          metadata: { id: 'w1' },
        },
      ]);
    });

    it('describes an Err that holds no Error at all', () => {
      Trace.span('work', {}, () => Result.err('nope'));
      const span = only(tracing);
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.attributes['failure.name']).toBe('Failure');
    });
  });

  describe('AsyncResult', () => {
    it('ends the span only when the promise settles, with the same outcome', async () => {
      let resolve: (r: Result<number, never>) => void = () => undefined;
      const pending = new AsyncResult(
        new Promise<Result<number, never>>((r) => (resolve = r)),
      );

      const traced = Trace.span('work', {}, () => pending);
      expect(traced).toBeInstanceOf(AsyncResult);
      expect(tracing.spans()).toEqual([]);

      resolve(Result.ok(7));
      expect(await traced.unwrapOr(0)).toBe(7);
      expect(only(tracing).status.code).toBe(SpanStatusCode.UNSET);
    });

    it('marks an async Err as ERROR', async () => {
      const traced = Trace.span('work', {}, () =>
        AsyncResult.fromResult(Result.err(Failure.create('conflict', 'taken'))),
      );
      expect((await traced.toPromise()).isErr()).toBe(true);
      expect(only(tracing).attributes['failure.name']).toBe('conflict');
    });
  });

  describe('Promise', () => {
    it('ends the span when it resolves', async () => {
      expect(await Trace.span('work', {}, () => Promise.resolve('done'))).toBe(
        'done',
      );
      expect(only(tracing).status.code).toBe(SpanStatusCode.UNSET);
    });

    it('applies the Result rules to what it resolves to', async () => {
      await Trace.span('work', {}, () =>
        Promise.resolve(Result.err(Failure.create('boom', 'it broke'))),
      );
      expect(only(tracing).attributes['failure.name']).toBe('boom');
    });

    it('records the exception and rejects with the same error', async () => {
      const error = new Error('socket hang up');
      await expect(
        Trace.span('work', {}, () => Promise.reject(error)),
      ).rejects.toBe(error);
      const span = only(tracing);
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.events.map((e) => e.name)).toEqual(['exception']);
    });
  });

  describe('anything else', () => {
    it('ends the span immediately and records the value when asked', () => {
      expect(Trace.span('work', { record: ['result'] }, () => 'plain')).toBe(
        'plain',
      );
      expect(only(tracing).attributes).toEqual({ 'app.result': 'plain' });
    });
  });

  describe('throw', () => {
    it('records the exception, ends the span and rethrows unchanged', () => {
      const error = new TypeError('bad');
      expect(() =>
        Trace.span('work', {}, () => {
          throw error;
        }),
      ).toThrow(error);
      const span = only(tracing);
      expect(span.ended).toBe(true);
      expect(span.status).toEqual({
        code: SpanStatusCode.ERROR,
        message: 'bad',
      });
      expect(span.events[0]?.name).toBe('exception');
    });
  });

  describe('context', () => {
    it('makes the span active, so inner spans are its children, across awaits', async () => {
      await Trace.span('outer', {}, async () => {
        await Promise.resolve();
        Trace.span('inner', {}, () => Result.ok(1));
      });

      const [inner, outer] = tracing.spans();
      expect(inner?.name).toBe('inner');
      expect(inner?.parentSpanContext?.spanId).toBe(
        outer?.spanContext().spanId,
      );
      expect(inner?.spanContext().traceId).toBe(outer?.spanContext().traceId);
    });

    it('starts a new trace with root, linked back through links', () => {
      Trace.span('request', {}, () => {
        const links = Trace.link()
          .map((link) => [link])
          .unwrapOr([]);
        Trace.span('background', { root: true, links }, () => 1);
      });

      const [background, request] = tracing.spans();
      expect(background?.parentSpanContext).toBeUndefined();
      expect(background?.spanContext().traceId).not.toBe(
        request?.spanContext().traceId,
      );
      expect(background?.links[0]?.context.spanId).toBe(
        request?.spanContext().spanId,
      );
    });

    it('sets fixed attributes, redacted', () => {
      Trace.span(
        'work',
        { attributes: { strategy: 'json-ld', cookie: 'sid' } },
        () => 1,
      );
      expect(only(tracing).attributes).toEqual({
        strategy: 'json-ld',
        cookie: '[redacted]',
      });
    });
  });
});
