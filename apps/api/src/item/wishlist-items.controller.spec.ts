import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Option } from '@wish-list/common-result';
import { Id, Item } from '@wish-list/domain';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemApiHarness } from './item-api.harness.js';
import type { Reply } from './item-api.harness.js';

const PRODUCT = 'https://acme.example/p/trail-runner-3';

describe('WishlistItemsController', () => {
  let api: ItemApiHarness;

  beforeAll(async () => {
    api = await ItemApiHarness.start();
  });

  afterAll(async () => {
    await api.close();
  });

  describe('POST /wishlists/:wishlistId/items', () => {
    it('creates an extracted Item on the Wishlist and returns its Plain form', async () => {
      const { wishlist, category } = await api.setup('alice');

      const reply = await api.createItem('alice', wishlist, {
        url: PRODUCT,
        category,
      });

      expect(reply.status).toBe(201);
      expect(reply.body).toMatchObject({
        status: 'created',
        data: {
          _tag: 'extracted',
          wishlist,
          category,
          url: PRODUCT,
          name: 'Trail Runner 3',
          status: 'wanted',
        },
      });
      const item = api.data<ItemResponse>(reply);
      expect(Item.plain(Item.from(item))).toEqual(item);
    });

    it("refuses another user's Wishlist", async () => {
      const bob = await api.setup('bob');
      const carol = await api.setup('carol');

      const reply = await api.createItem('carol', bob.wishlist, {
        url: PRODUCT,
        category: carol.category,
      });

      expect(reply.status).toBe(403);
    });

    it("refuses another user's Category", async () => {
      const dave = await api.setup('dave');
      const erin = await api.setup('erin');

      const reply = await api.createItem('erin', erin.wishlist, {
        url: PRODUCT,
        category: dave.category,
      });

      expect(reply.status).toBe(403);
    });

    it('answers 404 for a Wishlist that does not exist', async () => {
      const { category } = await api.setup('frank');

      const reply = await api.createItem('frank', Id.generate(), {
        url: PRODUCT,
        category,
      });

      expect(reply.status).toBe(404);
    });

    it('rejects a malformed wishlist id before any lookup', async () => {
      const { category } = await api.setup('grace');

      const reply = await api.createItem('grace', 'not-a-uuid', {
        url: PRODUCT,
        category,
      });

      expect(reply.status).toBe(400);
    });

    it('rejects a body without a valid url and category', async () => {
      const { wishlist } = await api.setup('heidi');

      const reply = await api.createItem('heidi', wishlist, {
        url: 'not a url',
      });

      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({
        status: 'error',
        error: {
          issues: expect.arrayContaining([
            expect.objectContaining({ path: 'url' }),
            expect.objectContaining({ path: 'category' }),
          ]),
        },
      });
    });

    it('refuses a request without a token', async () => {
      const reply = await api.post(
        `/wishlists/${Id.generate()}/items`,
        Option.none(),
        { url: PRODUCT, category: Id.generate() },
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('GET /wishlists/:wishlistId/items', () => {
    function list(token: string, wishlist: string): Promise<Reply> {
      return api.get(`/wishlists/${wishlist}/items`, Option.some(token));
    }

    it('lists the Items on that Wishlist only', async () => {
      const { wishlist, category } = await api.setup('ivan');
      const other = await api.setup('ivan');
      const first = api.data<ItemResponse>(
        await api.createItem('ivan', wishlist, { url: PRODUCT, category }),
      );
      const second = api.data<ItemResponse>(
        await api.createItem('ivan', wishlist, { url: PRODUCT, category }),
      );
      await api.createItem('ivan', other.wishlist, { url: PRODUCT, category });

      const reply = await list('ivan', wishlist);

      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({ status: 'success' });
      expect(api.data<ItemResponse[]>(reply)).toHaveLength(2);
      expect(api.data<ItemResponse[]>(reply)).toEqual(
        expect.arrayContaining([first, second]),
      );
    });

    it('returns an empty list for a Wishlist with no Items', async () => {
      const { wishlist } = await api.setup('judy');

      expect((await list('judy', wishlist)).body).toEqual({
        status: 'success',
        data: [],
      });
    });

    it("refuses another user's Wishlist", async () => {
      const { wishlist } = await api.setup('mallory');
      await api.setup('niaj');

      expect((await list('niaj', wishlist)).status).toBe(403);
    });

    it('answers 404 for a Wishlist that does not exist', async () => {
      await api.setup('olivia');

      expect((await list('olivia', Id.generate())).status).toBe(404);
    });

    it('rejects a malformed wishlist id', async () => {
      await api.setup('peggy');

      expect((await list('peggy', 'not-a-uuid')).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      const reply = await api.get(
        `/wishlists/${Id.generate()}/items`,
        Option.none(),
      );

      expect(reply.status).toBe(401);
    });
  });
});
