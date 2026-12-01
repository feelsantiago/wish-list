import { z, ZodError } from 'zod';
import { Result } from '@wish-list/common-result';
import { Sensitive } from '@wish-list/common-utils';
import type { Plain } from '../plain/plain.js';
import { Id } from '../id/id.js';
import { Uuid } from '../id/uuid.js';
import { DomainFailure } from '../domain-failure/domain-failure.js';

export interface Reservation {
  readonly id: Id;
  readonly item: Id;
  readonly name: string;
  /** Bearer credential (ADR-0015): whoever holds it can cancel. */
  readonly token: Sensitive<string>;
  readonly createdAt: Date;
}

export namespace Reservation {
  export const $ = z.object({
    name: z.string().min(1),
  });

  export interface CreateInput {
    readonly item: Id;
    readonly name: string;
  }

  export function create(
    input: CreateInput,
  ): Result<Reservation, DomainFailure> {
    return Result.fromThrowable<z.infer<typeof $>, ZodError>(() =>
      $.parse({ name: input.name }),
    )
      .mapErr((error) =>
        DomainFailure.validation(input, error).context('Creating Reservation'),
      )
      .map((value) => ({
        id: Id.generate(),
        item: input.item,
        name: value.name,
        token: Sensitive.of(Uuid.generate()),
        createdAt: new Date(),
      }));
  }

  export function from(plain: Plain<Reservation>): Reservation {
    return {
      id: plain.id as Id,
      item: plain.item as Id,
      name: plain.name,
      token: Sensitive.of(plain.token),
      createdAt: new Date(plain.createdAt),
    };
  }

  export function plain(reservation: Reservation): Plain<Reservation> {
    return {
      id: reservation.id,
      item: reservation.item,
      name: reservation.name,
      token: reservation.token.reveal(),
      createdAt: reservation.createdAt.toISOString(),
    };
  }
}
