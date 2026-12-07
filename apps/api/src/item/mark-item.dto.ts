import { createZodDto } from 'nestjs-zod';
import { MarkItemRequest } from '@wish-list/item-data';

export class MarkItemDto extends createZodDto(MarkItemRequest) {}
