import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SpanStatusCode } from '@opentelemetry/api';
import { TraceTesting } from '@wish-list/common-tracing/testing';
import { createTestDatabase } from '../testing/test-db.js';
import type { TestDatabase } from '../testing/test-db.js';
import { createTestingModule } from '../testing/testing-module.js';
import { makeUser } from '../testing/fixtures.js';
import { Database } from '../transaction/transaction.js';
import { UserRepository } from './user.repository.js';

/** Repositories are traced at the class level, rows never recorded (ADR-0050). */
describe('UserRepository spans', () => {
  const tracing = TraceTesting.start();
  let testDb: TestDatabase;
  let repository: UserRepository;

  beforeEach(async () => {
    testDb = await createTestDatabase();
    repository = (await createTestingModule(testDb.db)).get(UserRepository);
    tracing.reset();
  });

  afterEach(() => testDb.close());
  afterAll(() => tracing.stop());

  it('opens one span per call, named after the method, without the row', async () => {
    const user = makeUser();
    await repository.insert(user).toPromise();
    await repository.find(user.id).toPromise();

    const spans = tracing.spans();
    expect(spans.map((s) => s.name)).toEqual([
      'UserRepository.insert',
      'UserRepository.find',
    ]);
    spans.forEach((span) =>
      expect(span.attributes).toEqual({
        'code.function.name': span.name,
      }),
    );
  });

  it('leaves withTransaction out, but traces the transactional copy', async () => {
    const user = makeUser();
    await Database.transaction(testDb.db, (tx) =>
      repository.withTransaction(tx).insert(user),
    ).toPromise();

    expect(tracing.spans().map((s) => s.name)).toEqual([
      'UserRepository.insert',
    ]);
  });

  it('marks a constraint failure ERROR with the failure name', async () => {
    const user = makeUser();
    await repository.insert(user).toPromise();
    tracing.reset();

    await repository.insert(makeUser({ email: user.email })).toPromise();

    const [span] = tracing.spans();
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.attributes['failure.name']).toBe('constraint');
  });
});
