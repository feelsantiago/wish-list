import { Global, Module } from '@nestjs/common';
import { Trace } from './trace.js';

/** Imported once by the app, next to `LoggingModule` (ADR-0050). No options yet. */
@Global()
@Module({
  providers: [Trace],
  exports: [Trace],
})
export class TracingModule {}
