import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Id, Item, Money, Url } from '@wish-list/domain';
import type { PendingItem } from '@wish-list/domain';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type { TestingModule } from '@nestjs/testing';
import { createTestDatabase } from '../testing/test-db.js';
import type { TestDatabase } from '../testing/test-db.js';
import { createTestingModule } from '../testing/testing-module.js';
import {
  makeCategory,
  makeReservation,
  makeUser,
  makeVendor,
  makeWishlist,
} from '../testing/fixtures.js';
import { UserRepository } from '../user/user.repository.js';
import { WishlistRepository } from '../wishlist/wishlist.repository.js';
import { VendorRepository } from '../vendor/vendor.repository.js';
import { CategoryRepository } from '../category/category.repository.js';
import { ItemRepository } from './item.repository.js';
import { ItemScope } from './item-scope.js';
import { ReservationRepository } from '../reservation/reservation.repository.js';

function money(): Money {
  const result = Money.create(19.99, 'USD');
  if (result.isErr()) throw new Error('unreachable');
  return result.value;
}

describe('ItemRepository', () => {
  let testDb: TestDatabase;
  let db: LibSQLDatabase;
  let moduleRef: TestingModule;
  let repository: ItemRepository;
  let wishlistId: Id;
  let vendorId: Id;
  let categoryId: Id;

  function pendingItem(): PendingItem {
    return Item.create({
      wishlist: wishlistId,
      vendor: vendorId,
      category: categoryId,
      url: Url.from('https://amazon.com/dp/123'),
    });
  }

  beforeEach(async () => {
    testDb = await createTestDatabase();
    db = testDb.db;
    moduleRef = await createTestingModule(db);
    repository = moduleRef.get(ItemRepository);

    const user = makeUser();
    await moduleRef.get(UserRepository).insert(user).unwrapOr(user);

    const wishlist = makeWishlist(user.id);
    await moduleRef.get(WishlistRepository).insert(wishlist).unwrapOr(wishlist);
    wishlistId = wishlist.id;

    const vendor = makeVendor();
    await moduleRef.get(VendorRepository).insert(vendor).unwrapOr(vendor);
    vendorId = vendor.id;

    const category = makeCategory(user.id);
    await moduleRef.get(CategoryRepository).insert(category).unwrapOr(category);
    categoryId = category.id;
  });

  afterEach(() => testDb.close());

  it('round-trips a pending item', async () => {
    const item = pendingItem();
    await repository.insert(item).unwrapOr(item);

    await repository.find(item.id).match({
      ok: (found) => expect(found.unwrapOr(undefined as never)).toEqual(item),
      err: () => {
        throw new Error('expected ok');
      },
    });
  });

  it('round-trips an extracted item, recombining the Money columns', async () => {
    const extracted = Item.extract(pendingItem(), {
      name: 'Widget',
      price: money(),
      image: Url.from('https://amazon.com/img.png'),
    });
    if (extracted.isErr()) throw new Error('unreachable');
    const item = extracted.value;
    await repository.insert(item).unwrapOr(item);

    await repository.find(item.id).match({
      ok: (found) => expect(found.unwrapOr(undefined as never)).toEqual(item),
      err: () => {
        throw new Error('expected ok');
      },
    });
  });

  it('round-trips a failed item, keeping the reason', async () => {
    const item = Item.failed(pendingItem(), 'page returned 403');
    await repository.insert(item).unwrapOr(item);

    await repository.find(item.id).match({
      ok: (found) => expect(found.unwrapOr(undefined as never)).toEqual(item),
      err: () => {
        throw new Error('expected ok');
      },
    });
  });

  it('returns None when finding a missing id', async () => {
    await repository.find(Id.generate()).match({
      ok: (found) => expect(found.isNone()).toBe(true),
      err: () => {
        throw new Error('expected ok');
      },
    });
  });

  it('all(ItemScope.wishlist(...)) returns every item on that wishlist', async () => {
    const first = pendingItem();
    const second = Item.failed(pendingItem(), 'timeout');
    await repository.insert(first).unwrapOr(first);
    await repository.insert(second).unwrapOr(second);

    await repository.all(ItemScope.wishlist(wishlistId)).match({
      ok: (found) =>
        expect(found.map((i) => i.id).sort()).toEqual(
          [first.id, second.id].sort(),
        ),
      err: () => {
        throw new Error('expected ok');
      },
    });
  });

  describe('delete', () => {
    it('removes the row', async () => {
      const item = pendingItem();
      await repository.insert(item).unwrapOr(item);

      const deleted = await repository.delete(item.id).toPromise();
      const found = await repository.find(item.id).toPromise();

      expect(deleted.isOk()).toBe(true);
      expect(found.isOk() && found.value.isNone()).toBe(true);
    });

    it('leaves the other items on the wishlist', async () => {
      const kept = pendingItem();
      const removed = pendingItem();
      await repository.insert(kept).unwrapOr(kept);
      await repository.insert(removed).unwrapOr(removed);

      await repository.delete(removed.id).toPromise();
      const found = await repository
        .all(ItemScope.wishlist(wishlistId))
        .toPromise();

      expect(found.isOk() && found.value.map((i) => i.id)).toEqual([kept.id]);
    });

    it('is a no-op for a missing id', async () => {
      const deleted = await repository.delete(Id.generate()).toPromise();

      expect(deleted.isOk()).toBe(true);
    });

    it('fails while a Reservation still references the item', async () => {
      const item = pendingItem();
      await repository.insert(item).unwrapOr(item);
      const reservation = makeReservation(item.id);
      await moduleRef
        .get(ReservationRepository)
        .insert(reservation)
        .unwrapOr(reservation);

      const deleted = await repository.delete(item.id).toPromise();

      expect(deleted.isErr()).toBe(true);
    });
  });
});
