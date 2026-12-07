import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { EntityAuthorizer } from '@wish-list/authorization';
import type { ServiceFailure } from '@wish-list/common-error/service';
import type { AsyncResult } from '@wish-list/common-result';
import { Item } from '@wish-list/domain';
import type { ActiveUser } from '@wish-list/domain';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemService } from '@wish-list/item-service';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CorrectItemDto } from './correct-item.dto.js';
import { ItemParamsDto } from './item-params.dto.js';
import { MarkItemDto } from './mark-item.dto.js';
import { MoveItemDto } from './move-item.dto.js';
import { RecategorizeItemDto } from './recategorize-item.dto.js';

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

  /** Files the Item under another of the caller's Categories. */
  @Put(':itemId/category')
  public recategorize(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
    @Body() body: RecategorizeItemDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId, category: body.category })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.recategorize({ authorized }))
      .map(Item.plain);
  }

  /**
   * Moves the Item to another of the caller's Wishlists. The body's Wishlist is
   * the target; the current one only proves the Item is the caller's.
   */
  @Put(':itemId/wishlist')
  public move(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
    @Body() body: MoveItemDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId, wishlist: body.wishlist })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.move({ authorized }))
      .map(Item.plain);
  }

  /** Wanted or Fulfilled; sending the current Status is harmless. */
  @Put(':itemId/status')
  public mark(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
    @Body() body: MarkItemDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) =>
        this.items.mark({ authorized, status: body.status }),
      )
      .map(Item.plain);
  }

  /** Manual details over what extraction read; 409 while the Item is Pending. */
  @Put(':itemId/details')
  public correct(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
    @Body() body: CorrectItemDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.correct({ authorized, data: body }))
      .map(Item.plain);
  }

  /**
   * Reads a Failed Item's page again, bypassing recent readings: 201, since a
   * new Extraction is recorded. 409 for an Item that is not Failed.
   */
  @Post(':itemId/extraction')
  public reextract(
    @CurrentUser() user: ActiveUser,
    @Param() params: ItemParamsDto,
  ): AsyncResult<ItemResponse, ServiceFailure> {
    return this.authorizer
      .authorize(user, { item: params.itemId })
      .mapErr((failure): ServiceFailure => failure)
      .andThen((authorized) => this.items.reextract({ authorized }))
      .map(Item.plain);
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
