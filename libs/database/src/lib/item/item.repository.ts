import { Inject, Injectable } from '@nestjs/common';
import { Traced } from '@wish-list/common-tracing';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import { Item } from '@wish-list/domain';
import type { Id } from '@wish-list/domain';
import { AsyncResult, type Option } from '@wish-list/common-result';
import type {
  Readable,
  Insertable,
  Updatable,
  Deletable,
  Listable,
} from '../repository/capability.js';
import {
  find,
  all,
  insert,
  update,
  remove,
  type RepositoryOptions,
} from '../repository/operation.js';
import { QueryScope } from '../repository/query-scope.js';
import { ItemDatabaseDomainMapper } from './item.mapper.js';
import type { ItemRow } from './item.mapper.js';
import { DatabaseFailure } from '../database-failure/database-failure.js';
import { DATABASE_CLIENT } from '../client/client.token.js';
import { items } from './item.schema.js';

/** Rows never go on spans (ADR-0050): no `params`, no `result`. */
@Injectable()
@Traced()
export class ItemRepository
  implements
    Readable<Item>,
    Insertable<Item>,
    Updatable<Item>,
    Deletable,
    Listable<Item, typeof items>
{
  private readonly options: RepositoryOptions<Item, ItemRow, typeof items>;

  public constructor(
    @Inject(DATABASE_CLIENT) db: LibSQLDatabase,
    mapper: ItemDatabaseDomainMapper,
  ) {
    this.options = { db, table: items, mapper };
  }

  public find(id: Id): AsyncResult<Option<Item>, DatabaseFailure> {
    return find(this.options, id, QueryScope.all());
  }

  public insert(entity: Item): AsyncResult<Item, DatabaseFailure> {
    return insert(this.options, entity);
  }

  public update(entity: Item): AsyncResult<Item, DatabaseFailure> {
    return update(this.options, entity);
  }

  /** Unscoped: callers authorize the Item first (ADR-0053, ADR-0054). */
  public delete(id: Id): AsyncResult<void, DatabaseFailure> {
    return remove(this.options, id);
  }

  public all(
    scope: QueryScope<typeof items>,
  ): AsyncResult<Item[], DatabaseFailure> {
    return all(this.options, scope);
  }
}
