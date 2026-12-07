import { expectTypeOf, vi } from 'vitest';
import { AsyncResult, Option, err, ok } from '@wish-list/common-result';
import { Failure } from '@wish-list/common-error';
import type {
  CategoryRepository,
  CouponRepository,
  ItemRepository,
  WishlistRepository,
} from '@wish-list/database';
import { Category, Id, Item, Url, User, Wishlist } from '@wish-list/domain';
import type { ActiveUser, PendingItem } from '@wish-list/domain';
import { EntityAuthorizer } from './entity-authorizer.js';
import type { OwnedEntities } from './owned-entities.js';
import { CategoryOwnership } from './ownership/category.ownership.js';
import { CouponOwnership } from './ownership/coupon.ownership.js';
import { ItemOwnership } from './ownership/item.ownership.js';
import { WishlistOwnership } from './ownership/wishlist.ownership.js';

const OWNER = Id.generate();
const WISHLIST = Id.generate();
const CATEGORY = Id.generate();
const ITEM = Id.generate();

function userFixture(): ActiveUser {
  const user = User.create({
    email: 'wisher@example.com',
    name: 'Wisher',
    provider: 'google',
    providerId: 'google-1',
  }).unwrapOr(undefined as never);
  return { ...user, id: OWNER, status: 'active' };
}

function wishlistFixture(user: Id): Wishlist {
  const wishlist = Wishlist.create({ user, name: 'Birthday' }).unwrapOr(
    undefined as never,
  );
  return { ...wishlist, id: WISHLIST };
}

function categoryFixture(user: Id): Category {
  const category = Category.create({ user, name: 'Electronics' }).unwrapOr(
    undefined as never,
  );
  return { ...category, id: CATEGORY };
}

function itemFixture(): PendingItem {
  const item = Item.create({
    wishlist: WISHLIST,
    vendor: Id.generate(),
    category: CATEGORY,
    url: Url.from('https://amazon.com/dp/123'),
  });
  return { ...item, id: ITEM };
}

function found<T>(value: T): AsyncResult<Option<T>, never> {
  return AsyncResult.fromResult(ok(Option.some(value)));
}

function missing(): AsyncResult<Option<never>, never> {
  return AsyncResult.fromResult(ok(Option.none()));
}

interface Rows {
  readonly wishlist?: Wishlist;
  readonly category?: Category;
  readonly item?: Item;
}

interface Stubs {
  readonly wishlists: ReturnType<typeof vi.fn>;
  readonly categories: ReturnType<typeof vi.fn>;
  readonly items: ReturnType<typeof vi.fn>;
  readonly coupons: ReturnType<typeof vi.fn>;
}

function buildStubs(rows: Rows): Stubs {
  const row = <T>(value: T | undefined) =>
    Option.from(value).match({ some: found, none: missing });
  return {
    wishlists: vi.fn(() => row(rows.wishlist)),
    categories: vi.fn(() => row(rows.category)),
    items: vi.fn(() => row(rows.item)),
    coupons: vi.fn(() => missing()),
  };
}

function buildAuthorizer(stubs: Stubs): EntityAuthorizer {
  const wishlists = new WishlistOwnership({
    find: stubs.wishlists,
  } as unknown as WishlistRepository);
  return new EntityAuthorizer(
    wishlists,
    new CategoryOwnership({
      find: stubs.categories,
    } as unknown as CategoryRepository),
    new CouponOwnership({ find: stubs.coupons } as unknown as CouponRepository),
    new ItemOwnership(
      { find: stubs.items } as unknown as ItemRepository,
      wishlists,
    ),
  );
}

describe('EntityAuthorizer.authorize', () => {
  it('loads direct members and returns the authorized bundle', async () => {
    const wishlist = wishlistFixture(OWNER);
    const category = categoryFixture(OWNER);
    const stubs = buildStubs({ wishlist, category });

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { wishlist: WISHLIST, category: CATEGORY })
      .toPromise();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) return;
    expect(result.value.wishlist).toBe(wishlist);
    expect(result.value.category).toBe(category);
    expect(stubs.wishlists).toHaveBeenCalledWith(WISHLIST, expect.anything());
  });

  it('loads an Item through its Wishlist and hands back the bare Item', async () => {
    const item = itemFixture();
    const stubs = buildStubs({
      item,
      wishlist: wishlistFixture(OWNER),
      category: categoryFixture(OWNER),
    });

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { item: ITEM, category: CATEGORY })
      .toPromise();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) return;
    expect(result.value.item).toBe(item);
    expect(stubs.items).toHaveBeenCalledWith(ITEM);
    expect(stubs.wishlists).toHaveBeenCalledWith(WISHLIST, expect.anything());
  });

  it('reports every missing member in one not-found', async () => {
    const stubs = buildStubs({});

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { item: ITEM, category: CATEGORY })
      .toPromise();

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('not-found');
    expect(result.error.metadata['entities']).toEqual([
      { key: 'item', id: ITEM },
      { key: 'category', id: CATEGORY },
    ]);
  });

  it('refuses an Item whose Wishlist belongs to someone else', async () => {
    const stubs = buildStubs({
      item: itemFixture(),
      wishlist: wishlistFixture(Id.generate()),
    });

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { item: ITEM })
      .toPromise();

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('forbidden');
    expect(result.error.metadata['entities']).toEqual([
      { key: 'item', id: ITEM },
    ]);
  });

  it('refuses a Deactivated User', async () => {
    const stubs = buildStubs({ wishlist: wishlistFixture(OWNER) });

    const result = await buildAuthorizer(stubs)
      .authorize(User.deactivate(userFixture()), { wishlist: WISHLIST })
      .toPromise();

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('user-deactivated');
  });

  it('is unexpected when an Item points at a missing Wishlist', async () => {
    const stubs = buildStubs({ item: itemFixture() });

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { item: ITEM })
      .toPromise();

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('unexpected');
    expect(result.error.metadata).toMatchObject({
      key: 'item',
      id: ITEM,
      owner: WISHLIST,
    });
  });

  it('wraps a repository failure as unexpected', async () => {
    const stubs = buildStubs({});
    stubs.categories.mockReturnValue(
      AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
    );

    const result = await buildAuthorizer(stubs)
      .authorize(userFixture(), { category: CATEGORY })
      .toPromise();

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('unexpected');
  });

  it('types the bundle from the keys asked for', () => {
    expectTypeOf<OwnedEntities<'item' | 'category'>>().toEqualTypeOf<{
      item: Item;
      category: Category;
    }>();

    function typeOnly(authorizer: EntityAuthorizer): void {
      // @ts-expect-error -- `vendor` is not an owned entity
      authorizer.authorize(userFixture(), { vendor: Id.generate() });
    }
    void typeOnly;
  });
});
