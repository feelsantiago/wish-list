import { Injectable } from '@nestjs/common';
import { match } from 'ts-pattern';
import { AsyncResult, Result } from '@wish-list/common-result';
import type { Option } from '@wish-list/common-result';
import { Authorization } from '@wish-list/domain';
import type { Id, Member, User, UserAuthorized } from '@wish-list/domain';
import { Traced } from '@wish-list/common-tracing';
import { EntityAuthorizerFailure } from './entity-authorizer-failure.js';
import type { MissingMember } from './entity-authorizer-failure.js';
import type {
  OwnedEntities,
  OwnedKey,
  OwnedMembers,
  Ownerships,
} from './owned-entities.js';
import type { Ownership } from './ownership/ownership.js';
import type { OwnershipFailure } from './ownership/ownership-failure.js';
import { CategoryOwnership } from './ownership/category.ownership.js';
import { CouponOwnership } from './ownership/coupon.ownership.js';
import { ItemOwnership } from './ownership/item.ownership.js';
import { WishlistOwnership } from './ownership/wishlist.ownership.js';

interface Loaded extends MissingMember {
  readonly found: Option<Member>;
}

/**
 * Loads each member of a bundle through its `Ownership` and mints the
 * `UserAuthorized` proof a service requires (ADR-0031, ADR-0054).
 */
@Injectable()
@Traced()
export class EntityAuthorizer {
  private readonly ownerships: Ownerships;

  public constructor(
    wishlist: WishlistOwnership,
    category: CategoryOwnership,
    coupon: CouponOwnership,
    item: ItemOwnership,
  ) {
    this.ownerships = { wishlist, category, coupon, item };
  }

  public authorize<K extends OwnedKey>(
    user: User,
    members: Record<K, Id>,
  ): AsyncResult<UserAuthorized<OwnedEntities<K>>, EntityAuthorizerFailure> {
    return this.load(members).andThen((loaded) =>
      new Authorization(user).authorize(loaded),
    );
  }

  private load<K extends OwnedKey>(
    members: Record<K, Id>,
  ): AsyncResult<OwnedMembers<K>, EntityAuthorizerFailure> {
    const entries = Object.entries(members) as Array<[K, Id]>;
    return new AsyncResult(
      Promise.all(
        entries.map(([key, id]) =>
          this.ownership(key)
            .load(id)
            .map((found): Loaded => ({ key, id, found }))
            .toPromise(),
        ),
      ).then((loaded) => this.collect<K>(loaded)),
    );
  }

  private ownership(key: OwnedKey): Ownership<Member> {
    return this.ownerships[key];
  }

  private collect<K extends OwnedKey>(
    loaded: ReadonlyArray<Result<Loaded, OwnershipFailure>>,
  ): Result<OwnedMembers<K>, EntityAuthorizerFailure> {
    return this.all<Loaded, EntityAuthorizerFailure>(loaded).andThen(
      (members): Result<OwnedMembers<K>, EntityAuthorizerFailure> =>
        match(this.missing(members))
          .with([], () => Result.ok(this.bundle<K>(members)))
          .otherwise((missing) =>
            Result.err(EntityAuthorizerFailure.notFound(missing)),
          ),
    );
  }

  private all<T, E>(results: ReadonlyArray<Result<T, E>>): Result<T[], E> {
    return results.reduce<Result<T[], E>>(
      (all, result) =>
        all.andThen((values) => result.map((value) => [...values, value])),
      Result.ok([]),
    );
  }

  private missing(
    members: ReadonlyArray<Loaded>,
  ): ReadonlyArray<MissingMember> {
    return members
      .filter((member) => member.found.isNone())
      .map(({ key, id }) => ({ key, id }));
  }

  private bundle<K extends OwnedKey>(
    members: ReadonlyArray<Loaded>,
  ): OwnedMembers<K> {
    return Object.fromEntries(
      members.flatMap((member) =>
        member.found.match({
          some: (entity): Array<[string, Member]> => [[member.key, entity]],
          none: (): Array<[string, Member]> => [],
        }),
      ),
    ) as OwnedMembers<K>;
  }
}
