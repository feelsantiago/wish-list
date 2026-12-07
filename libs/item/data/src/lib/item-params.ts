import { z } from 'zod';
import { Id } from '@wish-list/domain';

/** Path of `/items/:itemId`: a malformed id is a 400, not a lookup. */
export const ItemParams: z.ZodType<
  { itemId: Id },
  z.ZodTypeDef,
  { itemId: string }
> = z.object({
  itemId: Id.$.transform(Id.from),
});

export type ItemParams = z.input<typeof ItemParams>;
