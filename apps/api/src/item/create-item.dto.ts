import { createZodDto } from 'nestjs-zod';
import { CreateItemRequest } from '@wish-list/item-data';

export class CreateItemDto extends createZodDto(CreateItemRequest) {}
