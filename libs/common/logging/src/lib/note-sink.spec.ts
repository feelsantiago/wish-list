import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import type { Logger } from 'pino';
import { NoteSink } from './note-sink.js';

function fakeLogger(level = 'info'): Logger {
  const order = ['debug', 'info', 'warn', 'error'];
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    isLevelEnabled: (l: string) => order.indexOf(l) >= order.indexOf(level),
  } as unknown as Logger;
}

/** A PinoLogger whose `logger` getter returns whatever `current` points at. */
function install(initial: Logger): {
  sink: NoteSink;
  swap: (l: Logger) => void;
} {
  let current = initial;
  const pino = {
    get logger(): Logger {
      return current;
    },
  } as unknown as PinoLogger;
  const sink = new NoteSink(pino);
  sink.onModuleInit();
  return { sink, swap: (l) => (current = l) };
}

describe('NoteSink', () => {
  let sink: NoteSink | undefined;

  afterEach(() => sink?.onModuleDestroy());

  describe('before LoggingModule initialises', () => {
    it('writes nothing and treats every level as enabled', () => {
      expect(() => NoteSink.write('info', 'boot')).not.toThrow();
      expect(NoteSink.isLevelEnabled('debug')).toBe(true);
    });
  });

  describe('once installed', () => {
    it('writes at the note level with attributes as the merge object', () => {
      const logger = fakeLogger();
      ({ sink } = install(logger));

      NoteSink.write('warn', 'fell back to llm', { strategy: 'json-ld' });

      expect(logger.warn).toHaveBeenCalledWith(
        { strategy: 'json-ld' },
        'fell back to llm',
      );
    });

    it('resolves the logger on every call, so each line is request-bound', () => {
      const first = fakeLogger();
      const second = fakeLogger();
      const installed = install(first);
      sink = installed.sink;

      NoteSink.write('info', 'one');
      installed.swap(second);
      NoteSink.write('info', 'two');

      expect(first.info).toHaveBeenCalledWith({}, 'one');
      expect(second.info).toHaveBeenCalledWith({}, 'two');
    });

    it('answers isLevelEnabled from the logger', () => {
      ({ sink } = install(fakeLogger('warn')));
      expect(NoteSink.isLevelEnabled('info')).toBe(false);
      expect(NoteSink.isLevelEnabled('error')).toBe(true);
    });
  });

  describe('after the module is destroyed', () => {
    it('goes back to writing nothing', () => {
      const logger = fakeLogger();
      install(logger).sink.onModuleDestroy();

      NoteSink.write('error', 'late');

      expect(logger.error).not.toHaveBeenCalled();
      expect(NoteSink.isLevelEnabled('debug')).toBe(true);
    });
  });
});
