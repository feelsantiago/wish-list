import { describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { AsyncResult, err, ok } from '@wish-list/common-result';
import { Failure } from '@wish-list/common-error';
import {
  Authorization,
  Category,
  Extraction,
  Id,
  Item,
  Transitive,
  User,
  Url,
  Wishlist,
} from '@wish-list/domain';
import type {
  ExtractionReason,
  PendingItem,
  SucceededExtraction,
} from '@wish-list/domain';
import { ItemScope } from '@wish-list/database';
import type { ItemRepository } from '@wish-list/database';
import type { Extractor } from '@wish-list/extraction';
import { ExtractionFailure } from '@wish-list/extraction';
import { ItemService } from './item.service.js';
import type {
  CorrectItemInput,
  CreateItemInput,
  DeleteItemInput,
  ListItemsInput,
  MarkItemInput,
  MoveItemInput,
  RecategorizeItemInput,
  ReextractItemInput,
} from './item.service.types.js';

const USER = Id.generate();
const WISHLIST = Id.generate();
const CATEGORY = Id.generate();
const URL = 'https://acme.example/p/trail-runner-3';

function userFixture(id: Id): User {
  const user = User.create({
    email: 'wisher@example.com',
    name: 'Wisher',
    provider: 'google',
    providerId: 'google-1',
  }).unwrapOr(undefined as never);
  return { ...user, id };
}

function wishlistFixture(user: Id): Wishlist {
  const wishlist = Wishlist.create({ user, name: 'Birthday' }).unwrapOr(
    undefined as never,
  );
  return { ...wishlist, id: WISHLIST };
}

function categoryFixture(user: Id): Category {
  const category = Category.create({ user, name: 'Electronics' }).unwrapOr(
    undefined as never,
  );
  return { ...category, id: CATEGORY };
}

function succeededExtraction(name = 'Trail Runner 3'): SucceededExtraction {
  return Extraction.succeeded({
    url: Url.from(URL),
    vendor: Id.generate(),
    source: 'json-ld',
    data: {
      name,
      price: { amount: 129.99, currency: 'USD' },
      image: Url.from('https://cdn.acme.example/trail-runner-3.jpg'),
    },
    vendorData: {
      name: 'Acme Outfitters',
      website: Url.from('https://acme.example'),
      currency: 'USD',
    },
  });
}

function failedExtraction(reason: ExtractionReason): Extraction {
  return Extraction.failed({
    url: Url.from(URL),
    vendor: Id.generate(),
    reason,
  });
}

interface Stubs {
  readonly insert: ReturnType<typeof vi.fn>;
  readonly all: ReturnType<typeof vi.fn>;
  readonly delete: ReturnType<typeof vi.fn>;
  readonly update: ReturnType<typeof vi.fn>;
  readonly extract: ReturnType<typeof vi.fn>;
  readonly refresh: ReturnType<typeof vi.fn>;
}

function buildStubs(): Stubs {
  return {
    all: vi.fn(() => AsyncResult.fromResult(ok([]))),
    delete: vi.fn(() => AsyncResult.fromResult(ok(undefined))),
    update: vi.fn((item) => AsyncResult.fromResult(ok(item))),
    insert: vi.fn(
      (item) => AsyncResult.fromResult(ok(item)) as AsyncResult<never, never>,
    ),
    extract: vi.fn((): AsyncResult<Extraction, ExtractionFailure> =>
      AsyncResult.fromResult(ok(succeededExtraction())),
    ),
    refresh: vi.fn((): AsyncResult<Extraction, ExtractionFailure> =>
      AsyncResult.fromResult(ok(succeededExtraction())),
    ),
  };
}

function buildService(stubs: Stubs): ItemService {
  return new ItemService(
    {
      insert: stubs.insert,
      all: stubs.all,
      delete: stubs.delete,
      update: stubs.update,
    } as unknown as ItemRepository,
    { extract: stubs.extract, refresh: stubs.refresh } as unknown as Extractor,
  );
}

function createInput(): CreateItemInput {
  const authorized = new Authorization(userFixture(USER))
    .authorize({
      wishlist: wishlistFixture(USER),
      category: categoryFixture(USER),
    })
    .unwrapOr(undefined as never);

  return { authorized, url: Url.from(URL) };
}

describe('ItemService', () => {
  describe('create', () => {
    it('wraps an Extractor failure as unexpected and creates no Item', async () => {
      const stubs = buildStubs();
      stubs.extract.mockReturnValue(
        AsyncResult.fromResult(
          err(ExtractionFailure.persistFailed(Failure.create('query', 'boom'))),
        ),
      );
      const service = buildService(stubs);

      const failure = await service
        .create(createInput())
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
      expect(stubs.insert).not.toHaveBeenCalled();
    });

    it('creates and inserts an ExtractedItem for a succeeded Extraction', async () => {
      const stubs = buildStubs();
      const extraction = succeededExtraction();
      stubs.extract.mockReturnValue(AsyncResult.fromResult(ok(extraction)));
      const service = buildService(stubs);

      const item = await service
        .create(createInput())
        .match({ ok: (value) => value, err: () => undefined });

      expect(stubs.insert).toHaveBeenCalledTimes(1);
      expect(item?._tag).toBe('extracted');
      if (item?._tag === 'extracted') {
        expect(item.vendor).toBe(extraction.vendor);
        expect(item.name).toBe(extraction.data.name);
        expect(item.price).toEqual(extraction.data.price);
        expect(item.image).toBe(extraction.data.image);
      }
    });

    it('downgrades a succeeded Extraction with an empty name to a FailedExtractionItem', async () => {
      const stubs = buildStubs();
      stubs.extract.mockReturnValue(
        AsyncResult.fromResult(ok(succeededExtraction(''))),
      );
      const service = buildService(stubs);

      const item = await service
        .create(createInput())
        .match({ ok: (value) => value, err: () => undefined });

      expect(item?._tag).toBe('failed');
      if (item?._tag === 'failed') {
        expect(item.reason).toBe('invalid-data');
      }
      expect(stubs.insert).toHaveBeenCalledTimes(1);
    });

    it('creates and inserts a FailedExtractionItem for a failed Extraction', async () => {
      const stubs = buildStubs();
      const extraction = failedExtraction('llm-failed');
      stubs.extract.mockReturnValue(AsyncResult.fromResult(ok(extraction)));
      const service = buildService(stubs);

      const item = await service
        .create(createInput())
        .match({ ok: (value) => value, err: () => undefined });

      expect(item?._tag).toBe('failed');
      if (item?._tag === 'failed') {
        expect(item.reason).toBe('llm-failed');
      }
      expect(stubs.insert).toHaveBeenCalledTimes(1);
    });
  });

  describe('list', () => {
    function listInput(): ListItemsInput {
      const authorized = new Authorization(userFixture(USER))
        .authorize({ wishlist: wishlistFixture(USER) })
        .unwrapOr(undefined as never);
      return { authorized };
    }

    it('lists the Items scoped to the authorized Wishlist', async () => {
      const stubs = buildStubs();
      const items = [
        Item.create({
          wishlist: WISHLIST,
          vendor: Id.generate(),
          category: CATEGORY,
          url: Url.from(URL),
        }),
      ];
      stubs.all.mockReturnValue(AsyncResult.fromResult(ok(items)));
      const service = buildService(stubs);

      const listed = await service
        .list(listInput())
        .match({ ok: (value) => value, err: () => undefined });

      expect(listed).toBe(items);
      expect(stubs.all).toHaveBeenCalledWith(ItemScope.wishlist(WISHLIST));
    });

    it('wraps a repository failure as unexpected', async () => {
      const stubs = buildStubs();
      stubs.all.mockReturnValue(
        AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
      );
      const service = buildService(stubs);

      const failure = await service
        .list(listInput())
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
    });
  });

  describe('delete', () => {
    function deleteInput(): DeleteItemInput {
      const item = Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from(URL),
      });
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
        })
        .unwrapOr(undefined as never);
      return { authorized };
    }

    it('deletes the authorized Item by id', async () => {
      const stubs = buildStubs();
      const input = deleteInput();

      const result = await buildService(stubs).delete(input).toPromise();

      expect(result.isOk()).toBe(true);
      expect(stubs.delete).toHaveBeenCalledWith(input.authorized.item.id);
    });

    it('wraps a repository failure as unexpected', async () => {
      const stubs = buildStubs();
      stubs.delete.mockReturnValue(
        AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
      );

      const failure = await buildService(stubs)
        .delete(deleteInput())
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
    });
  });

  describe('recategorize', () => {
    function recategorizeInput(): RecategorizeItemInput {
      const item = Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: Id.generate(),
        url: Url.from(URL),
      });
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
          category: categoryFixture(USER),
        })
        .unwrapOr(undefined as never);
      return { authorized };
    }

    it('updates the Item with the authorized Category', async () => {
      const stubs = buildStubs();
      const input = recategorizeInput();

      const item = await buildService(stubs)
        .recategorize(input)
        .match({ ok: (value) => value, err: () => undefined });

      expect(item?.id).toBe(input.authorized.item.id);
      expect(item?.category).toBe(CATEGORY);
      expect(stubs.update).toHaveBeenCalledTimes(1);
    });

    it('wraps a repository failure as unexpected', async () => {
      const stubs = buildStubs();
      stubs.update.mockReturnValue(
        AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
      );

      const failure = await buildService(stubs)
        .recategorize(recategorizeInput())
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
    });
  });

  describe('move', () => {
    const TARGET = Id.generate();

    function moveInput(): MoveItemInput {
      const item = Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from(URL),
      });
      const target = { ...wishlistFixture(USER), id: TARGET };
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
          wishlist: target,
        })
        .unwrapOr(undefined as never);
      return { authorized };
    }

    it('updates the Item onto the target Wishlist', async () => {
      const stubs = buildStubs();
      const input = moveInput();

      const item = await buildService(stubs)
        .move(input)
        .match({ ok: (value) => value, err: () => undefined });

      expect(item?.id).toBe(input.authorized.item.id);
      expect(item?.wishlist).toBe(TARGET);
      expect(stubs.update).toHaveBeenCalledTimes(1);
    });

    it('wraps a repository failure as unexpected', async () => {
      const stubs = buildStubs();
      stubs.update.mockReturnValue(
        AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
      );

      const failure = await buildService(stubs)
        .move(moveInput())
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
    });
  });

  describe('mark', () => {
    function markInput(status: MarkItemInput['status']): MarkItemInput {
      const item = Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from(URL),
      });
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
        })
        .unwrapOr(undefined as never);
      return { authorized, status };
    }

    it.each(['fulfilled', 'wanted'] as const)(
      'updates the Item to %s',
      async (status) => {
        const stubs = buildStubs();

        const item = await buildService(stubs)
          .mark(markInput(status))
          .match({ ok: (value) => value, err: () => undefined });

        expect(item?.status).toBe(status);
        expect(stubs.update).toHaveBeenCalledTimes(1);
      },
    );

    it('wraps a repository failure as unexpected', async () => {
      const stubs = buildStubs();
      stubs.update.mockReturnValue(
        AsyncResult.fromResult(err(Failure.create('query', 'boom'))),
      );

      const failure = await buildService(stubs)
        .mark(markInput('fulfilled'))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
    });
  });

  describe('correct', () => {
    const DATA = {
      name: 'Trail Runner 3',
      price: { amount: 99.5, currency: 'USD' as const },
      image: Url.from('https://cdn.acme.example/fixed.jpg'),
    };

    function correctInput(
      item: Item,
      data: CorrectItemInput['data'] = DATA,
    ): CorrectItemInput {
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
        })
        .unwrapOr(undefined as never);
      return { authorized, data };
    }

    function pending(): PendingItem {
      return Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from(URL),
      });
    }

    it('fills a Failed Item with the entered details', async () => {
      const stubs = buildStubs();
      const failed = Item.failed(pending(), 'llm-failed');

      const item = await buildService(stubs)
        .correct(correctInput(failed))
        .match({ ok: (value) => value, err: () => undefined });

      expect(item).toMatchObject({ _tag: 'extracted', id: failed.id, ...DATA });
      expect(stubs.update).toHaveBeenCalledTimes(1);
    });

    it('refuses a Pending Item as a conflict, writing nothing', async () => {
      const stubs = buildStubs();

      const failure = await buildService(stubs)
        .correct(correctInput(pending()))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('conflict');
      expect(stubs.update).not.toHaveBeenCalled();
    });

    it('refuses invalid details as invalid, writing nothing', async () => {
      const stubs = buildStubs();
      const failed = Item.failed(pending(), 'timeout');

      const failure = await buildService(stubs)
        .correct(correctInput(failed, { ...DATA, name: '' }))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('invalid');
      expect(stubs.update).not.toHaveBeenCalled();
    });
  });

  describe('reextract', () => {
    function itemOn(): PendingItem {
      return Item.create({
        wishlist: WISHLIST,
        vendor: Id.generate(),
        category: CATEGORY,
        url: Url.from(URL),
      });
    }

    function reextractInput(item: Item): ReextractItemInput {
      const authorized = new Authorization(userFixture(USER))
        .authorize({
          item: Transitive.through(item, { wishlist: wishlistFixture(USER) }),
        })
        .unwrapOr(undefined as never);
      return { authorized };
    }

    it('re-reads a Failed Item with a fresh reading and saves it Extracted', async () => {
      const stubs = buildStubs();
      const failed = Item.failed(itemOn(), 'timeout');

      const item = await buildService(stubs)
        .reextract(reextractInput(failed))
        .match({ ok: (value) => value, err: () => undefined });

      expect(item).toMatchObject({ _tag: 'extracted', id: failed.id });
      expect(stubs.refresh).toHaveBeenCalledWith(failed.url);
      expect(stubs.extract).not.toHaveBeenCalled();
      expect(stubs.update).toHaveBeenCalledTimes(1);
    });

    it('saves it Failed again, with the new reason, when the reading fails', async () => {
      const stubs = buildStubs();
      stubs.refresh.mockReturnValue(
        AsyncResult.fromResult(ok(failedExtraction('blocked'))),
      );

      const item = await buildService(stubs)
        .reextract(reextractInput(Item.failed(itemOn(), 'timeout')))
        .match({ ok: (value) => value, err: () => undefined });

      expect(item).toMatchObject({ _tag: 'failed', reason: 'blocked' });
    });

    it('refuses a Pending Item as a conflict, reading nothing', async () => {
      const stubs = buildStubs();

      const failure = await buildService(stubs)
        .reextract(reextractInput(itemOn()))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('conflict');
      expect(stubs.refresh).not.toHaveBeenCalled();
      expect(stubs.update).not.toHaveBeenCalled();
    });

    it('refuses an Extracted Item as a conflict, reading nothing', async () => {
      const stubs = buildStubs();
      const extracted = Item.extract(
        itemOn(),
        succeededExtraction().data,
      ).unwrapOr(undefined as never);

      const failure = await buildService(stubs)
        .reextract(reextractInput(extracted))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('conflict');
      expect(stubs.refresh).not.toHaveBeenCalled();
    });

    it('wraps an Extractor failure as unexpected, writing nothing', async () => {
      const stubs = buildStubs();
      stubs.refresh.mockReturnValue(
        AsyncResult.fromResult(
          err(ExtractionFailure.persistFailed(Failure.create('query', 'boom'))),
        ),
      );

      const failure = await buildService(stubs)
        .reextract(reextractInput(Item.failed(itemOn(), 'timeout')))
        .match({ ok: () => undefined, err: (f) => f });

      expect(failure?.name).toBe('unexpected');
      expect(stubs.update).not.toHaveBeenCalled();
    });
  });
});
