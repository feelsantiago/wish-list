import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccountService } from '@wish-list/account-service';
import { AuthenticationModule } from '@wish-list/authentication';
import { AuthorizationModule } from '@wish-list/authorization';
import { ENV, EnvModule } from '@wish-list/common-config';
import { HttpEdgeModule } from '@wish-list/common-http';
import { LoggingModule } from '@wish-list/common-logging';
import { TracingModule } from '@wish-list/common-tracing';
import { DatabaseModule } from '@wish-list/database';
import { ExtractionModule } from '@wish-list/extraction';
import { ItemService } from '@wish-list/item-service';
import { WishlistService } from '@wish-list/wishlist-service';
import { AuthGuard } from '../auth/auth.guard.js';
import { Env } from '../config/env.js';
import { HealthController } from '../health/health.controller.js';
import { ItemController } from '../item/item.controller.js';
import { WishlistItemsController } from '../item/wishlist-items.controller.js';
import { TelemetryShutdown } from '../telemetry/telemetry-shutdown.js';
import { WishlistController } from '../wishlist/wishlist.controller.js';

/** Resolved against the workspace root, where `nx serve` runs the bundle. */
const ENV_FILE_PATH = 'apps/api/.env';

@Module({
  imports: [
    EnvModule.forRoot({ schema: Env.$, envFilePath: ENV_FILE_PATH }),
    LoggingModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        level: env.LOG_LEVEL,
        pretty: env.LOG_PRETTY,
        requestIdHeader: env.LOG_REQUEST_ID_HEADER,
      }),
    }),
    TracingModule,
    HttpEdgeModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ exposeFailures: env.HTTP_EXPOSE_FAILURES }),
    }),
    DatabaseModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        url: env.DATABASE_URL,
        authToken: env.DATABASE_AUTH_TOKEN,
      }),
    }),
    AuthenticationModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ projectId: env.FIREBASE_PROJECT_ID }),
    }),
    ExtractionModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        markdownCap: env.EXTRACTION_MARKDOWN_CAP,
        budget: env.EXTRACTION_BUDGET_MS,
        llm: { apiKey: env.LLM_API_KEY, model: env.LLM_MODEL },
        freshness: env.EXTRACTION_FRESHNESS_MS,
        failureWindow: env.EXTRACTION_FAILURE_WINDOW_MS,
      }),
    }),
    AuthorizationModule,
  ],
  controllers: [
    HealthController,
    WishlistController,
    WishlistItemsController,
    ItemController,
  ],
  providers: [
    AccountService,
    WishlistService,
    ItemService,
    TelemetryShutdown,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
