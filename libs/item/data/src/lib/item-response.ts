import type { Item, Plain } from '@wish-list/domain';

/** An Item on the wire. Clients rebuild it with `Item.from` (ADR-0043). */
export type ItemResponse = Plain<Item>;
