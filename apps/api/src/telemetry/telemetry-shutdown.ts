import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Telemetry } from './telemetry.js';

/**
 * Flushes spans and log records once Nest has stopped taking requests
 * (ADR-0049). Runs inside `enableShutdownHooks`, before Nest re-raises the
 * signal, so a redeploy doesn't cut the export off.
 */
@Injectable()
export class TelemetryShutdown implements OnApplicationShutdown {
  public onApplicationShutdown(): Promise<void> {
    return Telemetry.shutdown();
  }
}
