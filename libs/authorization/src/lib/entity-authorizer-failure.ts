import { Failure } from '@wish-list/common-error';
import type { AuthorizationFailure, Id } from '@wish-list/domain';
import type { OwnershipFailure } from './ownership/ownership-failure.js';

export interface MissingMember {
  readonly key: string;
  readonly id: Id;
}

export type EntityAuthorizerFailure =
  Failure<'not-found'> | OwnershipFailure | AuthorizationFailure;

export namespace EntityAuthorizerFailure {
  /** Every missing member, mirroring how `authorize` reports every foreign one. */
  export function notFound(
    members: ReadonlyArray<MissingMember>,
  ): Failure<'not-found'> {
    const resources = members
      .map((member) => `${member.key}:${member.id}`)
      .join(', ');
    return Failure.create('not-found', `Not found: ${resources}`, {
      entities: members,
    });
  }
}
