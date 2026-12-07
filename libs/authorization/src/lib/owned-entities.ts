import type { Intransitive } from '@wish-list/domain';
import type { Ownership } from './ownership/ownership.js';
import type { CategoryOwnership } from './ownership/category.ownership.js';
import type { CouponOwnership } from './ownership/coupon.ownership.js';
import type { ItemOwnership } from './ownership/item.ownership.js';
import type { WishlistOwnership } from './ownership/wishlist.ownership.js';

/** Every bundle key and the provider that loads it (ADR-0054). */
export interface Ownerships {
  readonly wishlist: WishlistOwnership;
  readonly category: CategoryOwnership;
  readonly coupon: CouponOwnership;
  readonly item: ItemOwnership;
}

export type OwnedKey = keyof Ownerships;

type MemberOf<O> = O extends Ownership<infer M> ? M : never;

/** What each provider loads, before `authorize` unwraps `Transitive` members. */
export type OwnedMembers<K extends OwnedKey> = {
  [P in K]: MemberOf<Ownerships[P]>;
};

/** What a service receives: `OwnedEntities<'item' | 'category'>` is `{ item: Item; category: Category }`. */
export type OwnedEntities<K extends OwnedKey> = Intransitive<OwnedMembers<K>>;
