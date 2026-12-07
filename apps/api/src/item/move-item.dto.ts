import { createZodDto } from 'nestjs-zod';
import { MoveItemRequest } from '@wish-list/item-data';

export class MoveItemDto extends createZodDto(MoveItemRequest) {}
