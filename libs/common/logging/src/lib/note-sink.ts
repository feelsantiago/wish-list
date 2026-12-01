import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Option } from '@wish-list/common-result';
import { PinoLogger } from 'nestjs-pino';
import { match } from 'ts-pattern';

export type NoteLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * The log half of `Trace.note` (ADR-0052), static so the tracing lib can
 * write without DI. Each call reads `PinoLogger.logger`, which resolves to the
 * request-bound logger nestjs-pino keeps in its `AsyncLocalStorage` (so the
 * line carries `req.id`) and to the root logger outside a request.
 *
 * Installed when `LoggingModule` initialises. Before that, and in unit tests
 * that don't import `LoggingModule`, there is no logger: `write` does nothing
 * and every level counts as enabled, so a span event isn't dropped for want
 * of a threshold to compare against.
 */
@Injectable()
export class NoteSink implements OnModuleInit, OnModuleDestroy {
  private static pino: Option<PinoLogger> = Option.none();

  public constructor(@Inject(PinoLogger) private readonly logger: PinoLogger) {}

  public static write(
    level: NoteLevel,
    message: string,
    attributes: Readonly<Record<string, unknown>> = {},
  ): void {
    NoteSink.pino.inspect(({ logger }) =>
      match(level)
        .with('debug', () => logger.debug(attributes, message))
        .with('info', () => logger.info(attributes, message))
        .with('warn', () => logger.warn(attributes, message))
        .with('error', () => logger.error(attributes, message))
        .exhaustive(),
    );
  }

  /** `LOG_LEVEL` is the one threshold for the line and the span event. */
  public static isLevelEnabled(level: NoteLevel): boolean {
    return NoteSink.pino
      .map(({ logger }) => logger.isLevelEnabled(level))
      .unwrapOr(true);
  }

  public onModuleInit(): void {
    NoteSink.pino = Option.some(this.logger);
  }

  public onModuleDestroy(): void {
    NoteSink.pino = Option.none();
  }
}
