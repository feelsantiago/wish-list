import { expectTypeOf } from 'vitest';
import { Id } from '../id/id.js';
import type { Category } from '../category/category.js';
import { Item } from '../item/item.js';
import type { PendingItem } from '../item/item.js';
import { Url } from '../url/url.js';
import { Wishlist } from '../wishlist/wishlist.js';
import type { Authorization } from './authorization.js';
import { Transitive } from './transitive.js';
import type { UserAuthorized } from './user-authorized.js';

declare const authorization: Authorization;
declare const transitive: Transitive<Item>;
declare const category: Category;

function wishlistFixture(): Wishlist {
  return Wishlist.create({ user: Id.generate(), name: 'Birthday' }).unwrapOr(
    undefined as never,
  );
}

function itemFixture(wishlist: Id): PendingItem {
  return Item.create({
    wishlist,
    vendor: Id.generate(),
    category: Id.generate(),
    url: Url.from('https://amazon.com/dp/123'),
  });
}

describe('Transitive.through', () => {
  it('records the link key, the link read from the entity, and the owner', () => {
    const wishlist = wishlistFixture();
    const item = itemFixture(wishlist.id);

    const transitive = Transitive.through(item, { wishlist });

    expect(transitive._tag).toBe('transitive');
    expect(transitive.entity).toBe(item);
    expect(transitive.key).toBe('wishlist');
    expect(transitive.link).toBe(wishlist.id);
    expect(transitive.owner).toBe(wishlist);
  });

  it('keeps the entity type', () => {
    const wishlist = wishlistFixture();
    const transitive = Transitive.through(itemFixture(wishlist.id), {
      wishlist,
    });

    expectTypeOf(transitive).toEqualTypeOf<Transitive<PendingItem>>();
  });

  it('rejects an owner key the entity does not carry as an Id', () => {
    function typeOnly(): void {
      // @ts-expect-error -- PendingItem has no `coupon` link
      Transitive.through(itemFixture(Id.generate()), {
        coupon: wishlistFixture(),
      });
    }
    void typeOnly;
  });

  it('rejects more than one owner', () => {
    function typeOnly(): void {
      const wishlist = wishlistFixture();
      // @ts-expect-error -- one link per Transitive; Item also has `category`
      Transitive.through(itemFixture(wishlist.id), {
        wishlist,
        category: wishlist,
      });
    }
    void typeOnly;
  });
});

describe('Transitive.isOwnedBy', () => {
  it('holds when the entity points at the owner and the owner is the actor', () => {
    const wishlist = wishlistFixture();
    const transitive = Transitive.through(itemFixture(wishlist.id), {
      wishlist,
    });

    expect(Transitive.isOwnedBy(transitive, wishlist.user)).toBe(true);
    expect(Transitive.isOwnedBy(transitive, Id.generate())).toBe(false);
  });

  it('fails when the entity points elsewhere', () => {
    const wishlist = wishlistFixture();
    const transitive = Transitive.through(itemFixture(Id.generate()), {
      wishlist,
    });

    expect(Transitive.isOwnedBy(transitive, wishlist.user)).toBe(false);
  });
});

describe('Authorization.authorize with a Transitive member (types)', () => {
  it('returns the unwrapped entity in a bundle a service can require', () => {
    function typeOnly(): void {
      const result = authorization.authorize({ item: transitive, category });
      expectTypeOf(result.unwrapOr(undefined as never)).toEqualTypeOf<
        UserAuthorized<{ item: Item; category: Category }>
      >();
    }
    void typeOnly;
  });
});
