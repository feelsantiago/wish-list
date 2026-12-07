import { createZodDto } from 'nestjs-zod';
import { RecategorizeItemRequest } from '@wish-list/item-data';

export class RecategorizeItemDto extends createZodDto(
  RecategorizeItemRequest,
) {}
