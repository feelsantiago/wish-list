import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import { EntityAuthorizer } from '@wish-list/authorization';
import type { ServiceFailure } from '@wish-list/common-error/service';
import type { AsyncResult } from '@wish-list/common-result';
import { Each } from '@wish-list/common-utils';
import { Item } from '@wish-list/domain';
import type { ActiveUser } from '@wish-list/domain';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemService } from '@wish-list/item-service';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CreateItemDto } from './create-item.dto.js';
import { WishlistItemsParamsDto } from './wishlist-items-params.dto.js';

/**
 * Items on the caller's Wishlists. Owned members are loaded and authorized by
 * `EntityAuthorizer` before the service sees them (ADR-0031, ADR-0054).
 */
@Controller('wishlists/:wishlistId/items')
export class ItemController {
  public constructor(
    @Inject(EntityAuthorizer) private readonly authorizer: EntityAuthorizer,
    @Inject(ItemService) private readonly items: ItemService,
  ) {}

  @Post()
  public create(
    @CurrentUser() user: ActiveUser,
    @Param() params: WishlistItemsParamsDto,
    @Body() body: CreateItemDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { wishlist: params.wishlistId, category: body.category })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.create({ authorized, url: body.url }))
      .map(Item.plain);
  }

  @Get()
  public list(
    @CurrentUser() user: ActiveUser,
    @Param() params: WishlistItemsParamsDto,
  ): AsyncResult<ItemResponse[], ServiceFailure> {
    return this.authorizer
      .authorize(user, { wishlist: params.wishlistId })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.list({ authorized }))
      .map(Each.map(Item.plain));
  }
}
