import { Injectable } from '@nestjs/common';
import type { AsyncResult, Option } from '@wish-list/common-result';
import { CategoryRepository, QueryScope } from '@wish-list/database';
import type { Category, Id } from '@wish-list/domain';
import { Traced } from '@wish-list/common-tracing';
import type { Ownership } from './ownership.js';
import { OwnershipFailure } from './ownership-failure.js';

@Injectable()
@Traced()
export class CategoryOwnership implements Ownership<Category> {
  public constructor(private readonly categories: CategoryRepository) {}

  public load(id: Id): AsyncResult<Option<Category>, OwnershipFailure> {
    return this.categories
      .find(id, QueryScope.all())
      .mapErr(OwnershipFailure.unexpected);
  }
}
