import { Controller, Delete, Get, Inject, Param } from '@nestjs/common';
import { EntityAuthorizer } from '@wish-list/authorization';
import type { ServiceFailure } from '@wish-list/common-error/service';
import type { AsyncResult } from '@wish-list/common-result';
import { Item } from '@wish-list/domain';
import type { ActiveUser } from '@wish-list/domain';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemService } from '@wish-list/item-service';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ItemParamsDto } from './item-params.dto.js';

/**
 * Actions on a single Item, addressed by its id alone: the Item is loaded
 * through its Wishlist (ADR-0053), so no route carries a `wishlistId`.
 * Creating and listing live in `WishlistItemsController`.
 */
@Controller('items')
export class ItemController {
  public constructor(
    @Inject(EntityAuthorizer) private readonly authorizer: EntityAuthorizer,
    @Inject(ItemService) private readonly items: ItemService,
  ) {}

  /** The authorized bundle already holds the Item. */
  @Get(':itemId')
  public get(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId })
      .mapErr((failure): ServiceFailure => failure)
      .map((authorized) => Item.plain(authorized.item));
  }

  /** 200 with `data: null`; the envelope never answers 204. */
  @Delete(':itemId')
  public delete(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
  ): AsyncResult<void, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.delete({ authorized }));
  }
}
