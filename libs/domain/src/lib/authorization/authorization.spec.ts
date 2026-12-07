import { Id } from '../id/id.js';
import { User } from '../user/user.js';
import type { ActiveUser } from '../user/user.js';
import { Wishlist } from '../wishlist/wishlist.js';
import { Category } from '../category/category.js';
import { Item } from '../item/item.js';
import type { PendingItem } from '../item/item.js';
import { Url } from '../url/url.js';
import { Transitive } from './transitive.js';
import { Authorization } from './authorization.js';

const OWNER = Id.generate();
const WISHLIST = Id.generate();
const CATEGORY = Id.generate();
const ITEM = Id.generate();

function userFixture(id: Id): ActiveUser {
  const user = User.create({
    email: 'wisher@example.com',
    name: 'Wisher',
    provider: 'google',
    providerId: 'google-1',
  }).unwrapOr(undefined as never);
  return { ...user, id, status: 'active' };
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

describe('Authorization.authorize', () => {
  it('authorizes a single owned member and leaves it readable and unchanged', () => {
    const wishlist = wishlistFixture(OWNER);

    const result = new Authorization(userFixture(OWNER)).authorize({
      wishlist,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) return;
    expect(result.value.wishlist).toBe(wishlist);
    expect(result.value.wishlist.name).toBe('Birthday');
  });

  it('authorizes a multi-member bundle when every member is owned', () => {
    const wishlist = wishlistFixture(OWNER);
    const category = categoryFixture(OWNER);

    const result = new Authorization(userFixture(OWNER)).authorize({
      wishlist,
      category,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) return;
    expect(result.value.wishlist).toBe(wishlist);
    expect(result.value.category).toBe(category);
  });

  it('refuses a foreign member, naming its key and id', () => {
    const result = new Authorization(userFixture(OWNER)).authorize({
      wishlist: wishlistFixture(Id.generate()),
      category: categoryFixture(OWNER),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('forbidden');
    expect(result.error.metadata['actor']).toBe(OWNER);
    expect(result.error.metadata['entities']).toEqual([
      { key: 'wishlist', id: WISHLIST },
    ]);
  });

  it('reports every foreign member, not just the first', () => {
    const result = new Authorization(userFixture(OWNER)).authorize({
      wishlist: wishlistFixture(Id.generate()),
      category: categoryFixture(Id.generate()),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('forbidden');
    expect(result.error.metadata['entities']).toEqual([
      { key: 'wishlist', id: WISHLIST },
      { key: 'category', id: CATEGORY },
    ]);
  });

  it('refuses a Deactivated User without reaching ownership, even when it owns everything', () => {
    const user = User.deactivate(userFixture(OWNER));

    const result = new Authorization(user).authorize({
      wishlist: wishlistFixture(OWNER),
      category: categoryFixture(OWNER),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) return;
    expect(result.error.name).toBe('user-deactivated');
    expect(result.error.metadata['actor']).toBe(OWNER);
    expect(result.error.metadata['entities']).toBeUndefined();
  });

  describe('with a Transitive member', () => {
    function itemFixture(wishlist: Id): PendingItem {
      const item = Item.create({
        wishlist,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from('https://amazon.com/dp/123'),
      });
      return { ...item, id: ITEM };
    }

    it('authorizes an Item through its owned Wishlist and unwraps it', () => {
      const item = itemFixture(WISHLIST);
      const result = new Authorization(userFixture(OWNER)).authorize({
        item: Transitive.through(item, { wishlist: wishlistFixture(OWNER) }),
      });

      expect(result.isOk()).toBe(true);
      if (result.isErr()) return;
      expect(result.value.item).toBe(item);
    });

    it('shares one bundle with a direct member', () => {
      const item = itemFixture(WISHLIST);
      const category = categoryFixture(OWNER);
      const result = new Authorization(userFixture(OWNER)).authorize({
        item: Transitive.through(item, { wishlist: wishlistFixture(OWNER) }),
        category,
      });

      expect(result.isOk()).toBe(true);
      if (result.isErr()) return;
      expect(result.value.item).toBe(item);
      expect(result.value.category).toBe(category);
    });

    it('refuses an Item whose Wishlist is foreign, naming the item', () => {
      const result = new Authorization(userFixture(OWNER)).authorize({
        item: Transitive.through(itemFixture(WISHLIST), {
          wishlist: wishlistFixture(Id.generate()),
        }),
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk()) return;
      expect(result.error.name).toBe('forbidden');
      expect(result.error.metadata['entities']).toEqual([
        { key: 'item', id: ITEM },
      ]);
    });

    it('fails closed when the Item does not point at the given Wishlist', () => {
      const result = new Authorization(userFixture(OWNER)).authorize({
        item: Transitive.through(itemFixture(Id.generate()), {
          wishlist: wishlistFixture(OWNER),
        }),
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk()) return;
      expect(result.error.name).toBe('forbidden');
      expect(result.error.metadata['entities']).toEqual([
        { key: 'item', id: ITEM },
      ]);
    });

    it('reports a foreign Item alongside a foreign direct member', () => {
      const result = new Authorization(userFixture(OWNER)).authorize({
        item: Transitive.through(itemFixture(WISHLIST), {
          wishlist: wishlistFixture(Id.generate()),
        }),
        category: categoryFixture(Id.generate()),
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk()) return;
      expect(result.error.metadata['entities']).toEqual([
        { key: 'item', id: ITEM },
        { key: 'category', id: CATEGORY },
      ]);
    });

    it('refuses a Deactivated User before checking the path', () => {
      const result = new Authorization(
        User.deactivate(userFixture(OWNER)),
      ).authorize({
        item: Transitive.through(itemFixture(WISHLIST), {
          wishlist: wishlistFixture(OWNER),
        }),
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk()) return;
      expect(result.error.name).toBe('user-deactivated');
    });
  });
});
