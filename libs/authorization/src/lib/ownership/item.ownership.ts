import { Injectable } from '@nestjs/common';
import { AsyncResult, Option, Result } from '@wish-list/common-result';
import { ItemRepository } from '@wish-list/database';
import { Transitive } from '@wish-list/domain';
import type { Id, Item } from '@wish-list/domain';
import { Traced } from '@wish-list/common-tracing';
import type { Ownership } from './ownership.js';
import { OwnershipFailure } from './ownership-failure.js';
import { WishlistOwnership } from './wishlist.ownership.js';

/** An Item is owned through its Wishlist (ADR-0053); the path is the constructor. */
@Injectable()
@Traced()
export class ItemOwnership implements Ownership<Transitive<Item>> {
  public constructor(
    private readonly items: ItemRepository,
    private readonly wishlists: WishlistOwnership,
  ) {}

  public load(id: Id): AsyncResult<Option<Transitive<Item>>, OwnershipFailure> {
    return this.items
      .find(id)
      .mapErr(OwnershipFailure.unexpected)
      .andThen((found) =>
        found.match<AsyncResult<Option<Transitive<Item>>, OwnershipFailure>>({
          some: (item) => this.through(item).map(Option.some),
          none: () => AsyncResult.fromResult(Result.ok(Option.none())),
        }),
      );
  }

  private through(item: Item): AsyncResult<Transitive<Item>, OwnershipFailure> {
    return this.wishlists
      .load(item.wishlist)
      .andThen((found) =>
        found.okOrElse(() =>
          OwnershipFailure.ownerMissing('item', item.id, item.wishlist),
        ),
      )
      .map((wishlist) => Transitive.through(item, { wishlist }));
  }
}
