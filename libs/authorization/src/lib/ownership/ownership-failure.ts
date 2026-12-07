import { Failure } from '@wish-list/common-error';
import { ServiceFailure } from '@wish-list/common-error/service';
import type { Id } from '@wish-list/domain';

export type OwnershipFailure = Failure<'unexpected'>;

export namespace OwnershipFailure {
  export function unexpected(source: Error): OwnershipFailure {
    return ServiceFailure.unexpected(source);
  }

  /** The foreign key makes this impossible; seeing it means the data is broken. */
  export function ownerMissing(
    key: string,
    id: Id,
    owner: Id,
  ): OwnershipFailure {
    return Failure.create(
      'unexpected',
      `${key}:${id} points at a missing owner ${owner}`,
      { key, id, owner },
    );
  }
}
