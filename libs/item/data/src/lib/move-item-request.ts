import { z } from 'zod';
import { Id } from '@wish-list/domain';

/** Body of `PUT /items/:itemId/wishlist`: the target Wishlist. */
export const MoveItemRequest: z.ZodType<
  { wishlist: Id },
  z.ZodTypeDef,
  { wishlist: string }
> = z.object({
  wishlist: Id.$.transform(Id.from),
});

export type MoveItemRequest = z.input<typeof MoveItemRequest>;
