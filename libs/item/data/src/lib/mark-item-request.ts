import type { z } from 'zod';
import { Item } from '@wish-list/domain';

/** Body of `PUT /items/:itemId/status`, composed from `Item.$` (ADR-0043). */
export const MarkItemRequest = Item.$.pick({ status: true });

export type MarkItemRequest = z.input<typeof MarkItemRequest>;
