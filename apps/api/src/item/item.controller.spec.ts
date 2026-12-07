import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  makeVendor,
} from '@wish-list/database/testing';
import type { TestDatabase } from '@wish-list/database/testing';
import { Extraction, Id, Identity, Item, Url } from '@wish-list/domain';
import { Extractor } from '@wish-list/extraction';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemService } from '@wish-list/item-service';
import type { WishlistResponse } from '@wish-list/wishlist-data';
import { WishlistService } from '@wish-list/wishlist-service';
import { AuthGuard } from '../auth/auth.guard.js';
import { WishlistController } from '../wishlist/wishlist.controller.js';
import { ItemController } from './item.controller.js';

const PRODUCT = 'https://acme.example/p/trail-runner-3';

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

/** Always reads the same product from a Vendor already in the database. */
class FakeExtractor {
  public constructor(private readonly vendor: Id) {}

  public extract(url: Url): AsyncResult<Extraction, never> {
    return AsyncResult.fromResult(
      ok(
        Extraction.succeeded({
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
        }),
      ),
    );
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

type Reply = { readonly status: number; readonly body: unknown };

describe('ItemController', () => {
  let testDb: TestDatabase;
  let app: INestApplication;
  let base: string;
  let categories: CategoryRepository;

  beforeAll(async () => {
    testDb = await createTestDatabase();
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
      controllers: [WishlistController, ItemController],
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
    categories = moduleRef.get(CategoryRepository);
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0);
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  async function get(path: string, token: Option<string>): Promise<Reply> {
    const res = await fetch(`${base}${path}`, {
      headers: token.match({
        some: (t) => ({ authorization: `Bearer ${t}` }),
        none: (): Record<string, string> => ({}),
      }),
    });
    return { status: res.status, body: await res.json() };
  }

  async function post(
    path: string,
    token: Option<string>,
    body: unknown,
  ): Promise<Reply> {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...token.match({
          some: (t) => ({ authorization: `Bearer ${t}` }),
          none: () => ({}),
        }),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  function data<T>(reply: Reply): T {
    return (reply.body as { data: T }).data;
  }

  /** A fresh Wishlist for `token`, and that caller's Unsorted Category. */
  async function setup(token: string): Promise<{ wishlist: Id; category: Id }> {
    const wishlist = data<WishlistResponse>(
      await post('/wishlists', Option.some(token), { name: 'Birthday' }),
    );
    const owned = await categories
      .all(QueryScope.user(Id.from(wishlist.user)))
      .unwrapOr([]);
    return { wishlist: Id.from(wishlist.id), category: owned[0].id };
  }

  function create(
    token: string,
    wishlist: string,
    body: unknown,
  ): Promise<Reply> {
    return post(`/wishlists/${wishlist}/items`, Option.some(token), body);
  }

  describe('POST /wishlists/:wishlistId/items', () => {
    it('creates an extracted Item on the Wishlist and returns its Plain form', async () => {
      const { wishlist, category } = await setup('alice');

      const reply = await create('alice', wishlist, { url: PRODUCT, category });

      expect(reply.status).toBe(201);
      expect(reply.body).toMatchObject({
        status: 'created',
        data: {
          _tag: 'extracted',
          wishlist,
          category,
          url: PRODUCT,
          name: 'Trail Runner 3',
          status: 'wanted',
        },
      });
      const item = data<ItemResponse>(reply);
      expect(Item.plain(Item.from(item))).toEqual(item);
    });

    it("refuses another user's Wishlist", async () => {
      const bob = await setup('bob');
      const carol = await setup('carol');

      const reply = await create('carol', bob.wishlist, {
        url: PRODUCT,
        category: carol.category,
      });

      expect(reply.status).toBe(403);
    });

    it("refuses another user's Category", async () => {
      const dave = await setup('dave');
      const erin = await setup('erin');

      const reply = await create('erin', erin.wishlist, {
        url: PRODUCT,
        category: dave.category,
      });

      expect(reply.status).toBe(403);
    });

    it('answers 404 for a Wishlist that does not exist', async () => {
      const { category } = await setup('frank');

      const reply = await create('frank', Id.generate(), {
        url: PRODUCT,
        category,
      });

      expect(reply.status).toBe(404);
    });

    it('rejects a malformed wishlist id before any lookup', async () => {
      const { category } = await setup('grace');

      const reply = await create('grace', 'not-a-uuid', {
        url: PRODUCT,
        category,
      });

      expect(reply.status).toBe(400);
    });

    it('rejects a body without a valid url and category', async () => {
      const { wishlist } = await setup('heidi');

      const reply = await create('heidi', wishlist, { url: 'not a url' });

      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({
        status: 'error',
        error: {
          issues: expect.arrayContaining([
            expect.objectContaining({ path: 'url' }),
            expect.objectContaining({ path: 'category' }),
          ]),
        },
      });
    });

    it('refuses a request without a token', async () => {
      const reply = await post(
        `/wishlists/${Id.generate()}/items`,
        Option.none(),
        { url: PRODUCT, category: Id.generate() },
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('GET /wishlists/:wishlistId/items', () => {
    function list(token: string, wishlist: string): Promise<Reply> {
      return get(`/wishlists/${wishlist}/items`, Option.some(token));
    }

    it('lists the Items on that Wishlist only', async () => {
      const { wishlist, category } = await setup('ivan');
      const other = await setup('ivan');
      const first = data<ItemResponse>(
        await create('ivan', wishlist, { url: PRODUCT, category }),
      );
      const second = data<ItemResponse>(
        await create('ivan', wishlist, { url: PRODUCT, category }),
      );
      await create('ivan', other.wishlist, { url: PRODUCT, category });

      const reply = await list('ivan', wishlist);

      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({ status: 'success' });
      expect(data<ItemResponse[]>(reply)).toHaveLength(2);
      expect(data<ItemResponse[]>(reply)).toEqual(
        expect.arrayContaining([first, second]),
      );
    });

    it('returns an empty list for a Wishlist with no Items', async () => {
      const { wishlist } = await setup('judy');

      expect((await list('judy', wishlist)).body).toEqual({
        status: 'success',
        data: [],
      });
    });

    it("refuses another user's Wishlist", async () => {
      const { wishlist } = await setup('mallory');
      await setup('niaj');

      expect((await list('niaj', wishlist)).status).toBe(403);
    });

    it('answers 404 for a Wishlist that does not exist', async () => {
      await setup('olivia');

      expect((await list('olivia', Id.generate())).status).toBe(404);
    });

    it('rejects a malformed wishlist id', async () => {
      await setup('peggy');

      expect((await list('peggy', 'not-a-uuid')).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      const reply = await get(
        `/wishlists/${Id.generate()}/items`,
        Option.none(),
      );

      expect(reply.status).toBe(401);
    });
  });
});
