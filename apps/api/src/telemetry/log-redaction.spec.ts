import { createRequire } from 'node:module';
import { Writable } from 'node:stream';
import { logs } from '@opentelemetry/api';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { HttpLoggingRedact } from '@wish-list/common-logging';
import { Sensitive } from '@wish-list/common-utils';
import type { pino as Pino } from 'pino';

/**
 * ADR-0049 / ADR-0051: the record instrumentation-pino sends to the Logs SDK
 * is the line after `redact` has run, so Loki sees what stdout sees.
 */
describe('pino records sent to OpenTelemetry', () => {
  const exporter = new InMemoryLogRecordExporter();
  // instrumentation-pino emits through the global logger provider, as it
  // does once `startNodeSdk` has registered one.
  logs.setGlobalLoggerProvider(
    new LoggerProvider({
      processors: [new SimpleLogRecordProcessor({ exporter })],
    }),
  );
  const instrumentation = new PinoInstrumentation();

  // Required, not imported: instrumentation-pino patches through the CJS
  // `require` hook, which only sees modules required after `enable()`.
  const { pino } = createRequire(__filename)('pino') as { pino: typeof Pino };
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const logger = pino(new HttpLoggingRedact().options(), silent);

  afterAll(() => {
    instrumentation.disable();
    logs.disable();
  });

  it('carry redacted keys and Sensitive values as [redacted]', () => {
    logger.info(
      {
        req: { headers: { authorization: 'Bearer secret' } },
        reservation: { token: 'raw-token' },
        guest: { pass: Sensitive.of('hunter2') },
        email: 'a@b.test',
      },
      'reserved',
    );

    const [record] = exporter.getFinishedLogRecords();
    const serialized = JSON.stringify(record?.attributes);
    expect(record?.body).toBe('reserved');
    expect(serialized).toContain('[redacted]');
    expect(serialized).not.toContain('Bearer secret');
    expect(serialized).not.toContain('raw-token');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).toContain('a@b.test');
  });
});
