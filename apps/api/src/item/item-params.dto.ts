import { createZodDto } from 'nestjs-zod';
import { ItemParams } from '@wish-list/item-data';

export class ItemParamsDto extends createZodDto(ItemParams) {}
