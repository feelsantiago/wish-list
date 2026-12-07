import { Injectable } from '@nestjs/common';
import type { AsyncResult, Option } from '@wish-list/common-result';
import { CouponRepository, QueryScope } from '@wish-list/database';
import type { Coupon, Id } from '@wish-list/domain';
import { Traced } from '@wish-list/common-tracing';
import type { Ownership } from './ownership.js';
import { OwnershipFailure } from './ownership-failure.js';

@Injectable()
@Traced()
export class CouponOwnership implements Ownership<Coupon> {
  public constructor(private readonly coupons: CouponRepository) {}

  public load(id: Id): AsyncResult<Option<Coupon>, OwnershipFailure> {
    return this.coupons
      .find(id, QueryScope.all())
      .mapErr(OwnershipFailure.unexpected);
  }
}
