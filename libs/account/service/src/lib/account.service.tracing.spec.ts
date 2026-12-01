import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { Option } from '@wish-list/common-result';
import { TracingModule } from '@wish-list/common-tracing';
import { TraceTesting } from '@wish-list/common-tracing/testing';
import { Identity } from '@wish-list/domain';
import {
  createTestDatabase,
  databaseTestingProviders,
} from '@wish-list/database/testing';
import type { TestDatabase } from '@wish-list/database/testing';
import { AccountService } from './account.service.js';

function identity(): Identity {
  return Identity.create({
    providerId: 'uid-1',
    provider: 'google',
    email: 'jane.doe@example.com',
    name: Option.some('Jane Doe'),
  }).match({
    ok: (value) => value,
    err: (error) => {
      throw error;
    },
  });
}

/** The span tree of one sign-in, parents resolved to names. */
function tree(spans: ReadableSpan[]): [string, string][] {
  const byId = new Map(spans.map((s) => [s.spanContext().spanId, s.name]));
  return spans.map((s) => [
    s.name,
    byId.get(s.parentSpanContext?.spanId ?? '') ?? '(root)',
  ]);
}

describe('AccountService spans', () => {
  const tracing = TraceTesting.start();
  let testDb: TestDatabase;
  let service: AccountService;

  beforeEach(async () => {
    testDb = await createTestDatabase();
    const moduleRef = await Test.createTestingModule({
      imports: [TracingModule],
      providers: [...databaseTestingProviders(testDb.db), AccountService],
    }).compile();
    service = moduleRef.get(AccountService);
    tracing.reset();
  });

  afterEach(() => testDb.close());
  afterAll(() => tracing.stop());

  it('nests repository spans under the service, skipping @Untraced helpers', async () => {
    await service.resolve(identity()).toPromise();

    expect(tree(tracing.spans())).toEqual([
      ['UserRepository.findByProviderId', 'AccountService.resolve'],
      ['UserRepository.insert', 'AccountService.create'],
      ['CategoryRepository.insert', 'AccountService.create'],
      ['AccountService.create', 'AccountService.resolve'],
      ['AccountService.resolve', '(root)'],
    ]);
  });

  it('records the identity on resolve, and nothing on the helpers', async () => {
    await service.resolve(identity()).toPromise();

    const spans = tracing.spans();
    const resolve = spans.find((s) => s.name === 'AccountService.resolve');
    const create = spans.find((s) => s.name === 'AccountService.create');
    expect(String(resolve?.attributes['app.params.identity'])).toContain(
      '"providerId":"uid-1"',
    );
    expect(create?.attributes).toEqual({
      'code.function.name': 'AccountService.create',
    });
  });
});
