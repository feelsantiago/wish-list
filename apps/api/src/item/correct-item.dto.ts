import { createZodDto } from 'nestjs-zod';
import { CorrectItemRequest } from '@wish-list/item-data';

export class CorrectItemDto extends createZodDto(CorrectItemRequest) {}
