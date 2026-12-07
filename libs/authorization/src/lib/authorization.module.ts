import { Module } from '@nestjs/common';
import { EntityAuthorizer } from './entity-authorizer.js';
import { CategoryOwnership } from './ownership/category.ownership.js';
import { CouponOwnership } from './ownership/coupon.ownership.js';
import { ItemOwnership } from './ownership/item.ownership.js';
import { WishlistOwnership } from './ownership/wishlist.ownership.js';

/**
 * Exports only `EntityAuthorizer`: an `Ownership` loads without authorizing,
 * so nothing outside the lib may reach one (ADR-0054). Repositories come from
 * the global `DatabaseModule`.
 */
@Module({
  providers: [
    WishlistOwnership,
    CategoryOwnership,
    CouponOwnership,
    ItemOwnership,
    EntityAuthorizer,
  ],
  exports: [EntityAuthorizer],
})
export class AuthorizationModule {}
