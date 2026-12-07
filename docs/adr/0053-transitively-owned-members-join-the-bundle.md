# Transitively owned members join the bundle as `Transitive`

ADR-0030 deferred "is this _Item_ mine". `Item` has no `user` field, so it fails
`UserOwned` and cannot enter a bundle at all. ADR-0030 sketched a two-argument form,
`authorizeVia(user, { item }, { wishlist })`, and ADR-0031 split it: the lib loads the
intermediate owner, the domain checks it. M1 needs it now. Every Item endpoint except
create starts from an Item id.

**An Item enters `authorize` wrapped as `Transitive.through(item, { wishlist })`. The
name follows the glossary: an Item is owned _transitively_, _through_ the Wishlist it
belongs to. The domain checks two links: `item.wishlist === wishlist.id` and
`wishlist.user === actor`. The bundle it returns holds the bare `Item`. The caller never
names the intermediate owner: `libs/authorization`'s registry knows that an Item is owned
through its Wishlist, so it loads both rows and wraps the Item before it calls
`authorize`.**

```ts
// libs/domain
type Transitive<E> = {
  readonly entity: E;
  readonly key: string; // the link field on E, e.g. 'wishlist'
  readonly link: Id; // entity[key], read once by `through`
  readonly owner: UserOwned;
};

namespace Transitive {
  function through<E extends { readonly id: Id }, K extends keyof E & string>(
    entity: E & Record<K, Id>,
    owner: Record<K, UserOwned>,
  ): Transitive<E>;
}

class Authorization {
  authorize<T extends Record<string, UserOwned | Transitive<{ readonly id: Id }>>>(
    data: T,
  ): Result<UserAuthorized<Intransitive<T>>, AuthorizationFailure>;
}

// Intransitive<{ item: Transitive<Item>; category: Category }>
//   = { item: Item; category: Category }

// libs/authorization: the registry entry
item: { load: (id) => items.find(id), through: 'wishlist' },

// apps/api: a controller, the same call as for a directly owned entity
const authorized = yield* this.authorizer.authorize(user, {
  item: params.itemId,
  category: body.categoryId,
});
return this.items.recategorize({ authorized });
```

**Transitive members share the bundle with direct ones.** ADR-0030 keys the brand on the
bundle's key set, so two bundles cannot be merged. If Items had a separate
`authorizeVia`, recategorizing (`{ item, category }`) or moving (`{ item, wishlist }`)
an Item could not be authorized as one bundle against one actor. One `authorize` that
accepts both member kinds keeps that guarantee, and it still reports every failing
member in one failure.

**The owner takes the same `{ key: entity }` shape as a bundle.**
`Transitive.through(item, { wishlist })` reads like ADR-0030's sketch. The single key
names the link field on the entity, and the type rejects a key the entity does not carry
as an `Id`.

**The registry derives the intermediate owner; the caller does not name it.** The
controller passes `{ item: id }` exactly as it passes `{ category: id }`. Item routes
therefore need no `wishlistId` in the path, and the ownership path (Item → Wishlist →
User) is written in one place, beside every other owned entity in the registry. It stays
true after a future move-between-wishlists, because the owner is read from the Item row
and the request never states it.

## Considered options

- **The caller names the intermediate owner** (`authorizeVia(user, { item: id },
{ wishlist: id })`) (rejected). The two reads can run in parallel, but every Item route
  must carry the `wishlistId`, and every controller must know the hierarchy. A stale or
  wrong `wishlistId` also becomes a client-visible failure mode that the derived form
  cannot produce.
- **A second argument of owners keyed by member** (`authorize({ item, category },
{ item: wishlist })`) (rejected). Equivalent at runtime, but the type must prove that
  every member lacking `user` has an owner under the same key. That is a conditional
  mapped type over two parameters, and its errors land far from the mistake.
  `Transitive` puts the pairing in one value.
- **A separate `authorizeVia` method** (rejected). The simplest to type, but its bundle
  cannot combine with a direct member (see above). Recategorizing would need a
  three-member bundle with the Wishlist exposed only to satisfy the type.
- **A denormalized `Item.user`** (rejected, again). ADR-0030 already ruled it out: it
  creates a second source of truth that disagrees after a move.
- **Other names** — `Witnessed`, `OwnedThrough`, `Via`, `Indirect` (rejected).
  `Transitive` is the glossary's own word, and none of the others are.

## Consequences

- **A broken link fails closed.** `through` reads `entity[key]` into `link` once. If
  `link !== owner.id`, the member is reported as foreign (`forbidden`, by key and id) like
  any member the actor does not own. The registry cannot produce such a pair, so it only
  shows up when a `Transitive` is built by hand. The domain still refuses it rather than
  trusting the caller.
- **The intermediate owner does not reach the service.** The bundle holds `item: Item`,
  not the Wishlist that proved it. A service that needs the Wishlist names it as its own
  member (`{ item, wishlist }` for a move). In that case it is the move's target,
  authorized directly, and not the Item's current Wishlist.
- **One level of indirection only.** The owner must be `UserOwned` itself, not another
  `Transitive`. Item → Wishlist is the only transitive path the Free tier needs. The Pro
  entities have their own: `CouponRule` through its `Coupon`, and `TrackedItem` through
  its `Item`, which is a chain of two. They get their own ADR when Pro ships (ADR-0054).
- **`authorize` returns a fresh object, not `data`.** Unwrapping transitive members means
  the bundle is rebuilt. Each member is still the same reference as the entity passed
  in, so the existing "readable and unchanged" test keeps holding per member.
- **Two sequential reads per Item** in `libs/authorization`: first the Item with
  `QueryScope.all()`, then its Wishlist. A missing Item is `not-found`. A missing Wishlist
  is `unexpected`, because the foreign key makes it impossible. Replacing the two reads
  with a join stays a private optimisation of the lib (ADR-0031), so the signature does
  not change.
- **The 403/404 split of ADR-0030 holds for Items.** Another user's Item is `forbidden`,
  and a nonexistent Item is `not-found`.
- `Item.create` and the creation bundle (`{ wishlist, category }`) are unchanged. An Item
  that does not exist yet has no owner to go through.
