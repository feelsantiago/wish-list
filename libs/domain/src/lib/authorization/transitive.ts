import type { Id } from '../id/id.js';
import type { UserOwned } from './user-owned.js';

type Identified = { readonly id: Id };

type IsUnion<T, U = T> = T extends unknown
  ? [U] extends [T]
    ? false
    : true
  : never;

/** Resolves to `never` when `K` is a union, so the owner record holds one key. */
type SingleKey<K extends string> = true extends IsUnion<K> ? never : unknown;

/**
 * An entity owned through another one rather than by a `user` field (ADR-0053):
 * an Item through its Wishlist. `link` is the entity's own reference to the
 * owner, read at construction, so a mismatched owner fails closed in
 * `Authorization.authorize`.
 */
export interface Transitive<E extends Identified> {
  readonly _tag: 'transitive';
  readonly entity: E;
  readonly key: string;
  readonly link: Id;
  readonly owner: UserOwned;
}

/** A bundle with every `Transitive` member replaced by the entity it wraps. */
export type Intransitive<T> = {
  [K in keyof T]: T[K] extends Transitive<infer E> ? E : T[K];
};

export namespace Transitive {
  /**
   * `Transitive.through(item, { wishlist })` — the single key names the link
   * field on the entity, which must hold an `Id`.
   */
  export function through<
    K extends string,
    E extends Identified & { readonly [P in K]: Id },
  >(entity: E, owner: Record<K, UserOwned> & SingleKey<K>): Transitive<E> {
    const [key, value] = Object.entries<UserOwned>(owner)[0];
    return {
      _tag: 'transitive',
      entity,
      key,
      link: entity[key as K],
      owner: value,
    };
  }

  /** Both links hold: the entity points at the owner, the owner is the actor's. */
  export function isOwnedBy(
    transitive: Transitive<Identified>,
    actor: Id,
  ): boolean {
    return (
      transitive.link === transitive.owner.id && transitive.owner.user === actor
    );
  }
}
