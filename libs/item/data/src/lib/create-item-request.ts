import { z } from 'zod';
import { Id, Url } from '@wish-list/domain';

/**
 * Body of `POST /wishlists/:wishlistId/items`. Composed from the domain's `Url.$`
 * and `Id.$` (ADR-0043), and branded on the way out so the controller hands
 * domain types onward. The Category is required: every Item has one, and the
 * client already holds the caller's Categories, Unsorted included.
 */
export const CreateItemRequest: z.ZodType<
  { url: Url; category: Id },
  z.ZodTypeDef,
  { url: string; category: string }
> = z.object({
  url: Url.$.transform(Url.from),
  category: Id.$.transform(Id.from),
});

/** What a client sends. */
export type CreateItemRequest = z.input<typeof CreateItemRequest>;
