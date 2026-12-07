import { Injectable } from '@nestjs/common';
import { Traced, Untraced } from '@wish-list/common-tracing';
import { match } from 'ts-pattern';
import { AsyncResult, Result } from '@wish-list/common-result';
import { Extraction, Item, Url } from '@wish-list/domain';
import type {
  ExtractedItem,
  FailedExtractionItem,
  Id,
  PendingItem,
} from '@wish-list/domain';
import { ItemRepository, ItemScope } from '@wish-list/database';
import { Extractor } from '@wish-list/extraction';
import { ServiceFailure } from '@wish-list/common-error/service';
import type {
  CorrectItemInput,
  CreateItemInput,
  DeleteItemInput,
  ListItemsInput,
  MarkItemInput,
  MoveItemInput,
  RecategorizeItemInput,
  ReextractItemInput,
} from './item.service.types.js';

@Injectable()
@Traced()
export class ItemService {
  public constructor(
    private readonly items: ItemRepository,
    private readonly extractor: Extractor,
  ) {}

  public create(input: CreateItemInput): AsyncResult<Item, ServiceFailure> {
    return new AsyncResult(
      Result.safeTry(this, async function* (this: ItemService) {
        const extraction = yield* this.extractor
          .extract(input.url)
          .mapErr((error) => ServiceFailure.unexpected(error));

        const { wishlist, category } = input.authorized;
        return this.reconcile(
          {
            wishlist: wishlist.id,
            category: category.id,
          },
          input.url,
          extraction,
        ).toPromise();
      }),
    );
  }

  /** Every Item on the authorized Wishlist, in no particular order. */
  public list(input: ListItemsInput): AsyncResult<Item[], ServiceFailure> {
    return this.items
      .all(ItemScope.wishlist(input.authorized.wishlist.id))
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  public recategorize(
    input: RecategorizeItemInput,
  ): AsyncResult<Item, ServiceFailure> {
    const { item, category } = input.authorized;
    return this.items
      .update(Item.recategorize(item, category.id))
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  public move(input: MoveItemInput): AsyncResult<Item, ServiceFailure> {
    const { item, wishlist } = input.authorized;
    return this.items
      .update(Item.move(item, wishlist.id))
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  /** Sets the Item's Status; marking it with the Status it has is harmless. */
  public mark(input: MarkItemInput): AsyncResult<Item, ServiceFailure> {
    const { item } = input.authorized;
    const marked = match(input.status)
      .with('fulfilled', (): Item => Item.fulfill(item))
      .with('wanted', (): Item => Item.want(item))
      .exhaustive();
    return this.items
      .update(marked)
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  /**
   * Manual entry over what extraction read, or failed to. A Pending Item has
   * nothing to correct yet: `conflict`.
   */
  public correct(input: CorrectItemInput): AsyncResult<Item, ServiceFailure> {
    return AsyncResult.fromResult(
      match(input.authorized.item)
        .with({ _tag: 'pending' }, (pending): Result<Item, ServiceFailure> =>
          Result.err(
            ServiceFailure.conflict(
              `Item ${pending.id} is still Pending; it has nothing to correct`,
            ),
          ),
        )
        .otherwise((read) =>
          Item.correct(read, input.data).mapErr((failure) =>
            ServiceFailure.invalid(failure),
          ),
        ),
    ).andThen((corrected) =>
      this.items
        .update(corrected)
        .mapErr((error) => ServiceFailure.unexpected(error)),
    );
  }

  /**
   * Reads a Failed Item's page again, bypassing recent readings. Only a Failed
   * Item is re-read (CONTEXT.md, Extraction Status): Pending has a reading to
   * wait for, Extracted already has its fields.
   */
  public reextract(
    input: ReextractItemInput,
  ): AsyncResult<Item, ServiceFailure> {
    return match(input.authorized.item)
      .with({ _tag: 'failed' }, (failed) => this.reread(Item.retry(failed)))
      .otherwise((item) =>
        AsyncResult.fromResult<Item, ServiceFailure>(
          Result.err(
            ServiceFailure.conflict(
              `Item ${item.id} is ${item._tag}; only a Failed Item is re-read`,
            ),
          ),
        ),
      );
  }

  public delete(input: DeleteItemInput): AsyncResult<void, ServiceFailure> {
    return this.items
      .delete(input.authorized.item.id)
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  @Untraced()
  private reconcile(
    input: { wishlist: Id; category: Id },
    url: Url,
    extraction: Extraction,
  ): AsyncResult<Item, ServiceFailure> {
    const pending = Item.create({
      wishlist: input.wishlist,
      vendor: extraction.vendor,
      category: input.category,
      url,
    });

    return this.items
      .insert(this.settle(pending, extraction))
      .mapErr((error) => ServiceFailure.unexpected(error));
  }

  @Untraced()
  private reread(pending: PendingItem): AsyncResult<Item, ServiceFailure> {
    return this.extractor
      .refresh(pending.url)
      .mapErr((error): ServiceFailure => ServiceFailure.unexpected(error))
      .andThen((extraction) =>
        this.items
          .update(this.settle(pending, extraction))
          .mapErr((error) => ServiceFailure.unexpected(error)),
      );
  }

  /** A Pending Item filled by a reading, or Failed with its reason. */
  @Untraced()
  private settle(
    pending: PendingItem,
    extraction: Extraction,
  ): ExtractedItem | FailedExtractionItem {
    return match(extraction)
      .with({ _tag: 'succeeded' }, (succeeded) =>
        Item.extract(pending, succeeded.data).match<
          ExtractedItem | FailedExtractionItem
        >({
          ok: (extracted) => extracted,
          err: () => Item.failed(pending, 'invalid-data'),
        }),
      )
      .with({ _tag: 'failed' }, (failed) => Item.failed(pending, failed.reason))
      .exhaustive();
  }
}
