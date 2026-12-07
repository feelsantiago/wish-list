import type { AsyncResult, Option } from '@wish-list/common-result';
import type { Id } from '@wish-list/domain';
import type { OwnershipFailure } from './ownership-failure.js';

/**
 * Loads one owned entity by id, ready to enter an `authorize` bundle
 * (ADR-0054). `None` is a missing row; `EntityAuthorizer` turns it into
 * `not-found` naming the bundle key.
 */
export interface Ownership<TMember> {
  load(id: Id): AsyncResult<Option<TMember>, OwnershipFailure>;
}
