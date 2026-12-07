import type { z } from 'zod';
import { Item, Url } from '@wish-list/domain';

const details = Item.$.pick({ name: true, price: true, image: true });

/**
 * Body of `PUT /items/:itemId/details`: the whole sub-resource, as
 * `Item.correct` takes it. Picked from `Item.$` (ADR-0043); the image is
 * branded on the way out.
 */
export const CorrectItemRequest: z.ZodType<
  Item.ExtractionData,
  z.ZodTypeDef,
  z.input<typeof details>
> = details.transform((data) => ({ ...data, image: Url.from(data.image) }));

export type CorrectItemRequest = z.input<typeof CorrectItemRequest>;
