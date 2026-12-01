// Preloaded before main.js (`node --require ./instrumentation.js main.js`) so
// the instrumentations patch http, Express, Nest, undici and pino before
// anything requires them (ADR-0049). Imports nothing from the workspace.
import { Telemetry } from './telemetry/telemetry.js';

Telemetry.fromEnv(process.env).start();
