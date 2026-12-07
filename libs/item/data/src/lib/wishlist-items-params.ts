import { z } from 'zod';
import { Id } from '@wish-list/domain';

/** Path of `/wishlists/:wishlistId/items`: a malformed id is a 400, not a lookup. */
export const WishlistItemsParams: z.ZodType<
  { wishlistId: Id },
  z.ZodTypeDef,
  { wishlistId: string }
> = z.object({
  wishlistId: Id.$.transform(Id.from),
});

export type WishlistItemsParams = z.input<typeof WishlistItemsParams>;
