import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Option } from '@wish-list/common-result';
import { Id } from '@wish-list/domain';
import type { ItemResponse } from '@wish-list/item-data';
import { ItemApiHarness } from './item-api.harness.js';
import type { Reply } from './item-api.harness.js';

const PRODUCT = 'https://acme.example/p/trail-runner-3';

describe('ItemController', () => {
  let api: ItemApiHarness;

  beforeAll(async () => {
    api = await ItemApiHarness.start();
  });

  afterAll(async () => {
    await api.close();
  });

  describe('GET /items/:itemId', () => {
    function show(token: string, item: string): Promise<Reply> {
      return api.get(`/items/${item}`, Option.some(token));
    }

    it('returns the Item in its Plain form', async () => {
      const { wishlist, category } = await api.setup('quentin');
      const created = api.data<ItemResponse>(
        await api.createItem('quentin', wishlist, { url: PRODUCT, category }),
      );

      const reply = await show('quentin', created.id);

      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({ status: 'success', data: created });
    });

    it("refuses an Item on another user's Wishlist", async () => {
      const { wishlist, category } = await api.setup('rupert');
      const created = api.data<ItemResponse>(
        await api.createItem('rupert', wishlist, { url: PRODUCT, category }),
      );
      await api.setup('sybil');

      expect((await show('sybil', created.id)).status).toBe(403);
    });

    it('answers 404 for an Item that does not exist', async () => {
      await api.setup('trent');

      expect((await show('trent', Id.generate())).status).toBe(404);
    });

    it('rejects a malformed item id', async () => {
      await api.setup('victor');

      expect((await show('victor', 'not-a-uuid')).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      expect(
        (await api.get(`/items/${Id.generate()}`, Option.none())).status,
      ).toBe(401);
    });
  });

  describe('DELETE /items/:itemId', () => {
    function remove(token: string, item: string): Promise<Reply> {
      return api.delete(`/items/${item}`, Option.some(token));
    }

    async function itemOf(token: string): Promise<ItemResponse> {
      const { wishlist, category } = await api.setup(token);
      return api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url: PRODUCT, category }),
      );
    }

    it('deletes the Item and answers 200 with data: null', async () => {
      const item = await itemOf('walter');

      const reply = await remove('walter', item.id);

      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({ status: 'success', data: null });
      expect(
        (await api.get(`/items/${item.id}`, Option.some('walter'))).status,
      ).toBe(404);
    });

    it("refuses an Item on another user's Wishlist and keeps it", async () => {
      const item = await itemOf('xavier');
      await api.setup('yvonne');

      expect((await remove('yvonne', item.id)).status).toBe(403);
      expect(
        (await api.get(`/items/${item.id}`, Option.some('xavier'))).status,
      ).toBe(200);
    });

    it('answers 404 for an Item that does not exist', async () => {
      await api.setup('zoe');

      expect((await remove('zoe', Id.generate())).status).toBe(404);
    });

    it('rejects a malformed item id', async () => {
      await api.setup('amy');

      expect((await remove('amy', 'not-a-uuid')).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      expect(
        (await api.delete(`/items/${Id.generate()}`, Option.none())).status,
      ).toBe(401);
    });
  });
});
