import { z } from 'zod';
import { Id } from '@wish-list/domain';

/** Body of `PUT /items/:itemId/category`: the whole sub-resource, one field. */
export const RecategorizeItemRequest: z.ZodType<
  { category: Id },
  z.ZodTypeDef,
  { category: string }
> = z.object({
  category: Id.$.transform(Id.from),
});

export type RecategorizeItemRequest = z.input<typeof RecategorizeItemRequest>;
