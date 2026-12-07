import { createZodDto } from 'nestjs-zod';
import { WishlistItemsParams } from '@wish-list/item-data';

export class WishlistItemsParamsDto extends createZodDto(WishlistItemsParams) {}
