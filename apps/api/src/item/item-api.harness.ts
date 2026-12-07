import type { DynamicModule, INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AccountService } from '@wish-list/account-service';
import { AuthFailure, IdentityVerifier } from '@wish-list/authentication';
import { AuthorizationModule } from '@wish-list/authorization';
import { HttpEdgeModule } from '@wish-list/common-http';
import { LoggingModule } from '@wish-list/common-logging';
import { TracingModule } from '@wish-list/common-tracing';
import { AsyncResult, Option, ok } from '@wish-list/common-result';
import {
  CategoryRepository,
  QueryScope,
  VendorRepository,
} from '@wish-list/database';
import {
  createTestDatabase,
  databaseTestingProviders,
  makeCategory,
  makeVendor,
} from '@wish-list/database/testing';
import type { TestDatabase } from '@wish-list/database/testing';
import { Extraction, Id, Identity, Url } from '@wish-list/domain';
import { Extractor } from '@wish-list/extraction';
import { ItemService } from '@wish-list/item-service';
import type { WishlistResponse } from '@wish-list/wishlist-data';
import { WishlistService } from '@wish-list/wishlist-service';
import { AuthGuard } from '../auth/auth.guard.js';
import { WishlistController } from '../wishlist/wishlist.controller.js';
import { ItemController } from './item.controller.js';
import { WishlistItemsController } from './wishlist-items.controller.js';

export type Reply = { readonly status: number; readonly body: unknown };

/** `Bearer <providerId>` verifies to an Identity with that providerId. */
class FakeIdentityVerifier {
  public verify(header: Option<string>): AsyncResult<Identity, AuthFailure> {
    return AsyncResult.fromResult(
      header
        .andThen((value) => Option.from(/^Bearer (\S+)$/.exec(value)?.[1]))
        .okOrElse(() => AuthFailure.missingToken())
        .andThen((providerId) =>
          Identity.create({
            providerId,
            provider: 'google',
            email: `${providerId}@example.com`,
            name: Option.some(providerId),
          }).mapErr(() => AuthFailure.missingToken()),
        ),
    );
  }
}

/**
 * Reads the same product from a Vendor already in the database. A first
 * reading fails for URLs containing `/fail`; a fresh reading (`refresh`) only
 * fails for `/always-fail`, so a Failed Item can be re-read into an Extracted
 * one.
 */
class FakeExtractor {
  public constructor(private readonly vendor: Id) {}

  public extract(url: Url): AsyncResult<Extraction, never> {
    return this.read(
      url,
      url.includes('/fail') || url.includes('/always-fail'),
    );
  }

  public refresh(url: Url): AsyncResult<Extraction, never> {
    return this.read(url, url.includes('/always-fail'));
  }

  private read(url: Url, fails: boolean): AsyncResult<Extraction, never> {
    return AsyncResult.fromResult(
      ok(
        fails
          ? Extraction.failed({
              url,
              vendor: this.vendor,
              reason: 'llm-failed',
            })
          : this.succeeded(url),
      ),
    );
  }

  private succeeded(url: Url): Extraction {
    return Extraction.succeeded({
      url,
      vendor: this.vendor,
      source: 'json-ld',
      data: {
        name: 'Trail Runner 3',
        price: { amount: 129.99, currency: 'USD' },
        image: Url.from('https://cdn.acme.example/trail-runner-3.jpg'),
      },
      vendorData: {
        name: 'Acme Outfitters',
        website: Url.from('https://acme.example'),
        currency: 'USD',
      },
    });
  }
}

/** Repositories made global, as `DatabaseModule` is, so `AuthorizationModule` resolves them. */
@Module({})
class GlobalTestDatabase {
  public static with(testDb: TestDatabase): DynamicModule {
    const providers = databaseTestingProviders(testDb.db);
    return {
      module: GlobalTestDatabase,
      global: true,
      providers,
      exports: providers,
    };
  }
}

/**
 * The Item slice over HTTP against a real database: both item controllers,
 * the real `AuthorizationModule`, a fake `Extractor` and a fake verifier
 * (`Bearer <name>` signs in as `<name>`).
 */
export class ItemApiHarness {
  private constructor(
    private readonly app: INestApplication,
    private readonly testDb: TestDatabase,
    private readonly base: string,
    private readonly categories: CategoryRepository,
  ) {}

  public static async start(): Promise<ItemApiHarness> {
    const testDb = await createTestDatabase();
    const vendor = makeVendor();
    const moduleRef = await Test.createTestingModule({
      imports: [
        TracingModule,
        LoggingModule.forRootAsync({
          useFactory: () => ({
            level: 'silent',
            pretty: false,
            requestIdHeader: 'x-request-id',
          }),
        }),
        HttpEdgeModule.forRoot({ exposeFailures: false }),
        GlobalTestDatabase.with(testDb),
        AuthorizationModule,
      ],
      controllers: [
        WishlistController,
        WishlistItemsController,
        ItemController,
      ],
      providers: [
        AccountService,
        WishlistService,
        ItemService,
        { provide: Extractor, useValue: new FakeExtractor(vendor.id) },
        { provide: IdentityVerifier, useClass: FakeIdentityVerifier },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    }).compile();
    await moduleRef.get(VendorRepository).insert(vendor).unwrapOr(vendor);
    const app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0);
    return new ItemApiHarness(
      app,
      testDb,
      await app.getUrl(),
      moduleRef.get(CategoryRepository),
    );
  }

  public async close(): Promise<void> {
    await this.app.close();
    await this.testDb.close();
  }

  public async get(path: string, token: Option<string>): Promise<Reply> {
    const res = await fetch(`${this.base}${path}`, {
      headers: this.headers(token),
    });
    return { status: res.status, body: await res.json() };
  }

  public async delete(path: string, token: Option<string>): Promise<Reply> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'DELETE',
      headers: this.headers(token),
    });
    return { status: res.status, body: await res.json() };
  }

  public async post(
    path: string,
    token: Option<string>,
    body: unknown,
  ): Promise<Reply> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.headers(token) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  public async put(
    path: string,
    token: Option<string>,
    body: unknown,
  ): Promise<Reply> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...this.headers(token) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  /** A Custom Category for `user`, inserted straight into the database. */
  public async addCategory(user: Id): Promise<Id> {
    const category = makeCategory(user);
    await this.categories.insert(category).unwrapOr(category);
    return category.id;
  }

  public data<T>(reply: Reply): T {
    return (reply.body as { data: T }).data;
  }

  /** A fresh Wishlist for `token`, the caller's id, and their Unsorted Category. */
  public async setup(
    token: string,
  ): Promise<{ user: Id; wishlist: Id; category: Id }> {
    const wishlist = this.data<WishlistResponse>(
      await this.post('/wishlists', Option.some(token), { name: 'Birthday' }),
    );
    const owned = await this.categories
      .all(QueryScope.user(Id.from(wishlist.user)))
      .unwrapOr([]);
    return {
      user: Id.from(wishlist.user),
      wishlist: Id.from(wishlist.id),
      category: owned[0].id,
    };
  }

  public createItem(
    token: string,
    wishlist: string,
    body: unknown,
  ): Promise<Reply> {
    return this.post(`/wishlists/${wishlist}/items`, Option.some(token), body);
  }

  private headers(token: Option<string>): Record<string, string> {
    return token.match({
      some: (t) => ({ authorization: `Bearer ${t}` }),
      none: () => ({}),
    });
  }
}
