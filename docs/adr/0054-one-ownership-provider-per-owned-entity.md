# One `Ownership` provider per owned entity, composed by `EntityAuthorizer`

ADR-0031 gave `libs/authorization` a "registry mapping member key to repository" and left
its form open. ADR-0053 added a second kind of entry: one whose owner is reached through
another entity. A registry can be a literal object map of loader functions, a `match`
table, or a set of classes. The rest of the server is built from injectable classes with
interface contracts (repositories, services, `Extractor`), and a map of closures would be
the one place that is not.

**Each owned entity gets its own injectable provider, which implements `Ownership<TMember>`
over its repository. `EntityAuthorizer` receives every provider through its constructor,
loads each member of a bundle through its provider, and hands the loaded members to the
pure `Authorization` in `libs/domain`. A transitive path is a constructor dependency:
`ItemOwnership` injects `WishlistOwnership`.**

```ts
// libs/authorization: the contract
export interface Ownership<TMember> {
  load(id: Id): AsyncResult<Option<TMember>, OwnershipFailure>; // None: no such row
}

// a directly owned entity
@Injectable()
@Traced()
export class WishlistOwnership implements Ownership<Wishlist> {
  public constructor(private readonly wishlists: WishlistRepository) {}

  public load(id: Id): AsyncResult<Option<Wishlist>, OwnershipFailure> {
    return this.wishlists
      .find(id, QueryScope.all())
      .mapErr(OwnershipFailure.unexpected);
  }
}

// a transitively owned entity: the path is the constructor
@Injectable()
@Traced()
export class ItemOwnership implements Ownership<Transitive<Item>> {
  public constructor(
    private readonly items: ItemRepository,
    private readonly wishlists: WishlistOwnership,
  ) {}

  public load(id: Id): AsyncResult<Option<Transitive<Item>>, OwnershipFailure> {
    // items.find(id) → None stays None
    // wishlists.load(item.wishlist) → None is ownerMissing, an `unexpected` (the foreign key forbids it)
    // → Some(Transitive.through(item, { wishlist }))
  }
}

// the composition
@Injectable()
@Traced()
export class EntityAuthorizer {
  public constructor(
    private readonly wishlist: WishlistOwnership,
    private readonly category: CategoryOwnership,
    private readonly coupon: CouponOwnership,
    private readonly item: ItemOwnership,
  ) {}

  public authorize<K extends OwnedKey>(
    user: User,
    members: Record<K, Id>,
  ): AsyncResult<UserAuthorized<OwnedEntities<K>>, EntityAuthorizerFailure>;
}

// OwnedKey         = 'wishlist' | 'category' | 'coupon' | 'item'
// OwnedEntities<K> = the Intransitive member type of each key's Ownership<TMember>,
//                    e.g. OwnedEntities<'item' | 'category'> = { item: Item; category: Category }
```

A controller injects `EntityAuthorizer` and nothing else from the lib:

```ts
return this.authorizer
  .authorize(user, { item: itemId, category: body.category })
  .andThen((authorized) => this.items.recategorize({ authorized }));
```

**The service's type is the guard.** A service that acts on owned entities declares its
input as `UserAuthorized<{ … }>` (ADR-0030). It performs no check, but a plain
`{ item, category }` does not compile against that signature, and the only producer of
the brand is `Authorization.authorize`, reached only through `EntityAuthorizer`. The brand
stays on the bundle, not on each parameter: a per-parameter `AuthorizedItem` and
`AuthorizedCategory` would each prove that _some_ user owns the entity, and would let one
user's Item and another's Category through together.

## Considered options

- **A literal object map of loader functions inside `EntityAuthorizer`** (rejected). It is
  the smallest code, and the key types infer from it. But it is the one closure table in
  a server built from injectable classes. A loader cannot be traced, mocked or tested
  alone, and the transitive path is a string (`through: 'wishlist'`) rather than a
  dependency.
- **A hand-written `OwnedEntities` interface plus a `match(key)` load method** (rejected).
  `.exhaustive()` catches a missing entry, but every new entity touches two places, and
  the transitive path becomes a second `match`.
- **Nest multi-providers, each slice registering its own entry under a token** (rejected).
  It is decentralized, but the key set no longer exists at compile time, so a missing
  entity fails at runtime. ADR-0031 requires "a compile error at the call site, not a
  silent bypass".

## Consequences

- **`AuthorizationModule` provides every `Ownership` and exports only
  `EntityAuthorizer`.** The providers are the lib's internals. A controller cannot load
  a Wishlist through `WishlistOwnership` and skip `authorize`.
- **Adding an owned entity means one class, one file, one constructor parameter.** The new
  parameter extends `OwnedKey` and `OwnedEntities`. Leaving it out of the constructor
  leaves the key out of `OwnedKey`, so a controller naming it does not compile.
- **Each provider is its own span** (`@Traced()`, ADR-0050). The Item's two reads show as
  `ItemOwnership.load` with `WishlistOwnership.load` nested under it.
- **Failures.** A provider answers `Option`, like the repository under it, so a missing
  row is not a failure at that level. It cannot name the bundle key either, since one
  provider serves any key. `OwnershipFailure` is `unexpected` only
  (`unexpected(cause)`, `ownerMissing(key, id, owner)`). `EntityAuthorizer` turns every
  `None` into one `EntityAuthorizerFailure.notFound(members)`. Each lives in its own file,
  following `ExtractionFailure`. `EntityAuthorizerFailure` is
  `Failure<'not-found'> | OwnershipFailure | AuthorizationFailure`, and all of it is
  assignable into a `ServiceFailure` channel by covariance (ADR-0030).
- **Members load in parallel**, one provider call per key. Every missing member is
  reported in one `not-found`, just as `Authorization` reports every foreign member in one
  `forbidden`. If any member is missing, `authorize` does not run.
- **The M1 set is `wishlist`, `category`, `coupon` and `item`.** This corrects ADR-0031,
  which listed `coupon-rule` and `tracked-item`. Neither has a `user`: `CouponRule` is owned
  through its `Coupon`, and `TrackedItem` through its `Item` (a chain of two). Both are Pro
  and have no endpoint (ROADMAP decision #1). They get their `Ownership` when Pro ships,
  and a chain is a `Transitive` whose owner is itself `Transitive`, which ADR-0053
  excludes for now.
