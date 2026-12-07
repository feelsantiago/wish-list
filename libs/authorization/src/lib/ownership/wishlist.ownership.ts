import { Injectable } from '@nestjs/common';
import type { AsyncResult, Option } from '@wish-list/common-result';
import { WishlistRepository, QueryScope } from '@wish-list/database';
import type { Wishlist, Id } from '@wish-list/domain';
import { Traced } from '@wish-list/common-tracing';
import type { Ownership } from './ownership.js';
import { OwnershipFailure } from './ownership-failure.js';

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
