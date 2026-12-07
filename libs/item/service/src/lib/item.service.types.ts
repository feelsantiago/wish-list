import type { Item } from '@wish-list/domain';
import type {
  Category,
  Status,
  Url,
  UserAuthorized,
  Wishlist,
} from '@wish-list/domain';

export type CreateItemInput = {
  authorized: UserAuthorized<{ wishlist: Wishlist; category: Category }>;
  url: Url;
};

export type ListItemsInput = {
  authorized: UserAuthorized<{ wishlist: Wishlist }>;
};

export type DeleteItemInput = {
  authorized: UserAuthorized<{ item: Item }>;
};

export type RecategorizeItemInput = {
  authorized: UserAuthorized<{ item: Item; category: Category }>;
};

/** `wishlist` is the move's target, authorized directly (ADR-0053). */
export type MoveItemInput = {
  authorized: UserAuthorized<{ item: Item; wishlist: Wishlist }>;
};

export type MarkItemInput = {
  authorized: UserAuthorized<{ item: Item }>;
  status: Status;
};

export type CorrectItemInput = {
  authorized: UserAuthorized<{ item: Item }>;
  data: Item.ExtractionData;
};

export type ReextractItemInput = {
  authorized: UserAuthorized<{ item: Item }>;
};
