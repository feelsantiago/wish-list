import { match, P } from 'ts-pattern';
import { Result } from '@wish-list/common-result';
import type { Id } from '../id/id.js';
import type { User } from '../user/user.js';
import {
  AuthorizationFailure,
  type ForeignMember,
} from './authorization-failure.js';
import { Transitive } from './transitive.js';
import type { Intransitive } from './transitive.js';
import type { UserAuthorized } from './user-authorized.js';
import type { UserOwned } from './user-owned.js';

/** A bundle member: owned directly, or through another entity (ADR-0053). */
export type Member = UserOwned | Transitive<{ readonly id: Id }>;

export class Authorization {
  public constructor(private readonly user: User) {}

  public authorize<T extends Record<string, Member>>(
    data: T,
  ): Result<UserAuthorized<Intransitive<T>>, AuthorizationFailure> {
    return match(this.user)
      .with(
        { status: 'deactivated' },
        (user): Result<UserAuthorized<Intransitive<T>>, AuthorizationFailure> =>
          Result.err(AuthorizationFailure.userDeactivated(user.id)),
      )
      .otherwise(
        (user): Result<UserAuthorized<Intransitive<T>>, AuthorizationFailure> =>
          match(this.foreign(data))
            .with([], () =>
              Result.ok(this.unwrap(data) as UserAuthorized<Intransitive<T>>),
            )
            .otherwise((foreign) =>
              Result.err(AuthorizationFailure.notOwned(user.id, foreign)),
            ),
      );
  }

  private foreign(data: Record<string, Member>): ReadonlyArray<ForeignMember> {
    return Object.entries(data)
      .filter(([, member]) => !this.owns(member))
      .map(([key, member]) => ({ key, id: this.entity(member).id }));
  }

  private owns(member: Member): boolean {
    return match(member)
      .with({ _tag: 'transitive' }, (transitive) =>
        Transitive.isOwnedBy(transitive, this.user.id),
      )
      .with({ user: P.string }, (owned) => owned.user === this.user.id)
      .exhaustive();
  }

  private entity(member: Member): { readonly id: Id } {
    return match(member)
      .with({ _tag: 'transitive' }, (transitive) => transitive.entity)
      .otherwise((owned) => owned);
  }

  private unwrap(data: Record<string, Member>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(data).map(([key, member]) => [key, this.entity(member)]),
    );
  }
}
