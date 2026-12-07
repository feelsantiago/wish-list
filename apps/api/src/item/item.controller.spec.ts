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

  describe('PUT /items/:itemId/category', () => {
    function recategorize(
      token: string,
      item: string,
      body: unknown,
    ): Promise<Reply> {
      return api.put(`/items/${item}/category`, Option.some(token), body);
    }

    async function itemOf(
      token: string,
    ): Promise<{ user: Id; item: ItemResponse }> {
      const { user, wishlist, category } = await api.setup(token);
      const item = api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url: PRODUCT, category }),
      );
      return { user, item };
    }

    it('files the Item under the new Category and returns it', async () => {
      const { user, item } = await itemOf('bea');
      const category = await api.addCategory(user);

      const reply = await recategorize('bea', item.id, { category });

      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({
        status: 'success',
        data: { id: item.id, category, url: item.url, status: item.status },
      });
      expect(
        api.data<ItemResponse>(
          await api.get(`/items/${item.id}`, Option.some('bea')),
        ).category,
      ).toBe(category);
    });

    it("refuses another user's Category and leaves the Item as it was", async () => {
      const { item } = await itemOf('cal');
      const other = await api.setup('dee');

      const reply = await recategorize('cal', item.id, {
        category: other.category,
      });

      expect(reply.status).toBe(403);
      expect(
        api.data<ItemResponse>(
          await api.get(`/items/${item.id}`, Option.some('cal')),
        ).category,
      ).toBe(item.category);
    });

    it("refuses another user's Item", async () => {
      const { item } = await itemOf('eve');
      const other = await api.setup('fay');

      const reply = await recategorize('fay', item.id, {
        category: other.category,
      });

      expect(reply.status).toBe(403);
    });

    it('answers 404 for a Category that does not exist', async () => {
      const { item } = await itemOf('gus');

      const reply = await recategorize('gus', item.id, {
        category: Id.generate(),
      });

      expect(reply.status).toBe(404);
    });

    it('rejects a body without a valid category', async () => {
      const { item } = await itemOf('hal');

      const reply = await recategorize('hal', item.id, { category: 'x' });

      expect(reply.status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      const reply = await api.put(
        `/items/${Id.generate()}/category`,
        Option.none(),
        { category: Id.generate() },
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('PUT /items/:itemId/wishlist', () => {
    function move(token: string, item: string, body: unknown): Promise<Reply> {
      return api.put(`/items/${item}/wishlist`, Option.some(token), body);
    }

    function listed(token: string, wishlist: string): Promise<ItemResponse[]> {
      return api
        .get(`/wishlists/${wishlist}/items`, Option.some(token))
        .then((reply) => api.data<ItemResponse[]>(reply));
    }

    async function itemOn(
      token: string,
    ): Promise<{ source: Id; item: ItemResponse }> {
      const { wishlist, category } = await api.setup(token);
      const item = api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url: PRODUCT, category }),
      );
      return { source: wishlist, item };
    }

    it('moves the Item from its Wishlist to the target', async () => {
      const { source, item } = await itemOn('ida');
      const target = (await api.setup('ida')).wishlist;

      const reply = await move('ida', item.id, { wishlist: target });

      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({
        status: 'success',
        data: { id: item.id, wishlist: target, category: item.category },
      });
      expect((await listed('ida', target)).map((i) => i.id)).toEqual([item.id]);
      expect(await listed('ida', source)).toEqual([]);
    });

    it("refuses another user's target Wishlist and leaves the Item in place", async () => {
      const { source, item } = await itemOn('jon');
      const other = await api.setup('kim');

      const reply = await move('jon', item.id, { wishlist: other.wishlist });

      expect(reply.status).toBe(403);
      expect((await listed('jon', source)).map((i) => i.id)).toEqual([item.id]);
      expect(await listed('kim', other.wishlist)).toEqual([]);
    });

    it("refuses another user's Item", async () => {
      const { item } = await itemOn('lea');
      const other = await api.setup('max');

      const reply = await move('max', item.id, { wishlist: other.wishlist });

      expect(reply.status).toBe(403);
    });

    it('answers 404 for a target Wishlist that does not exist', async () => {
      const { item } = await itemOn('ned');

      const reply = await move('ned', item.id, { wishlist: Id.generate() });

      expect(reply.status).toBe(404);
    });

    it('rejects a body without a valid wishlist', async () => {
      const { item } = await itemOn('ola');

      expect((await move('ola', item.id, {})).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      const reply = await api.put(
        `/items/${Id.generate()}/wishlist`,
        Option.none(),
        { wishlist: Id.generate() },
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('PUT /items/:itemId/status', () => {
    function mark(token: string, item: string, body: unknown): Promise<Reply> {
      return api.put(`/items/${item}/status`, Option.some(token), body);
    }

    async function itemOf(token: string): Promise<ItemResponse> {
      const { wishlist, category } = await api.setup(token);
      return api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url: PRODUCT, category }),
      );
    }

    it('fulfills the Item and wants it back', async () => {
      const item = await itemOf('pam');

      const fulfilled = await mark('pam', item.id, { status: 'fulfilled' });
      const wanted = await mark('pam', item.id, { status: 'wanted' });

      expect(fulfilled.status).toBe(200);
      expect(fulfilled.body).toMatchObject({
        status: 'success',
        data: { id: item.id, status: 'fulfilled' },
      });
      expect(api.data<ItemResponse>(wanted).status).toBe('wanted');
    });

    it('is harmless to send the Status the Item already has', async () => {
      const item = await itemOf('quin');

      const reply = await mark('quin', item.id, { status: 'wanted' });

      expect(reply.status).toBe(200);
      expect(api.data<ItemResponse>(reply).status).toBe('wanted');
    });

    it("refuses another user's Item and leaves its Status", async () => {
      const item = await itemOf('rex');
      await api.setup('sal');

      expect((await mark('sal', item.id, { status: 'fulfilled' })).status).toBe(
        403,
      );
      expect(
        api.data<ItemResponse>(
          await api.get(`/items/${item.id}`, Option.some('rex')),
        ).status,
      ).toBe('wanted');
    });

    it('answers 404 for an Item that does not exist', async () => {
      await api.setup('ted');

      expect(
        (await mark('ted', Id.generate(), { status: 'fulfilled' })).status,
      ).toBe(404);
    });

    it('rejects a Status that is not wanted or fulfilled', async () => {
      const item = await itemOf('uma');

      expect((await mark('uma', item.id, { status: 'gone' })).status).toBe(400);
    });

    it('refuses a request without a token', async () => {
      const reply = await api.put(
        `/items/${Id.generate()}/status`,
        Option.none(),
        { status: 'fulfilled' },
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('PUT /items/:itemId/details', () => {
    const DETAILS = {
      name: 'Trail Runner 3 (blue)',
      price: { amount: 99.5, currency: 'USD' },
      image: 'https://cdn.acme.example/blue.jpg',
    };

    function correct(
      token: string,
      item: string,
      body: unknown,
    ): Promise<Reply> {
      return api.put(`/items/${item}/details`, Option.some(token), body);
    }

    async function itemOf(token: string, url: string): Promise<ItemResponse> {
      const { wishlist, category } = await api.setup(token);
      return api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url, category }),
      );
    }

    it('fills a Failed Item and makes it Extracted', async () => {
      const item = await itemOf('vic', 'https://acme.example/fail/1');
      expect(item._tag).toBe('failed');

      const reply = await correct('vic', item.id, DETAILS);

      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({
        status: 'success',
        data: { id: item.id, _tag: 'extracted', ...DETAILS },
      });
    });

    it('overwrites what extraction read on an Extracted Item', async () => {
      const item = await itemOf('wes', PRODUCT);

      const reply = await correct('wes', item.id, DETAILS);

      expect(api.data<ItemResponse>(reply)).toMatchObject(DETAILS);
    });

    it("refuses another user's Item", async () => {
      const item = await itemOf('xia', PRODUCT);
      await api.setup('yan');

      expect((await correct('yan', item.id, DETAILS)).status).toBe(403);
    });

    it('answers 404 for an Item that does not exist', async () => {
      await api.setup('zed');

      expect((await correct('zed', Id.generate(), DETAILS)).status).toBe(404);
    });

    it('rejects incomplete details: PUT sends the whole sub-resource', async () => {
      const item = await itemOf('abe', PRODUCT);

      const reply = await correct('abe', item.id, { name: 'Only a name' });

      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({
        error: {
          issues: expect.arrayContaining([
            expect.objectContaining({ path: 'price' }),
            expect.objectContaining({ path: 'image' }),
          ]),
        },
      });
    });

    it('refuses a request without a token', async () => {
      const reply = await api.put(
        `/items/${Id.generate()}/details`,
        Option.none(),
        DETAILS,
      );

      expect(reply.status).toBe(401);
    });
  });

  describe('POST /items/:itemId/extraction', () => {
    function reextract(token: string, item: string): Promise<Reply> {
      return api.post(`/items/${item}/extraction`, Option.some(token), {});
    }

    async function itemOf(token: string, url: string): Promise<ItemResponse> {
      const { wishlist, category } = await api.setup(token);
      return api.data<ItemResponse>(
        await api.createItem(token, wishlist, { url, category }),
      );
    }

    it('re-reads a Failed Item into an Extracted one', async () => {
      const item = await itemOf('bo', 'https://acme.example/fail/2');

      const reply = await reextract('bo', item.id);

      expect(reply.status).toBe(201);
      expect(reply.body).toMatchObject({
        status: 'created',
        data: { id: item.id, _tag: 'extracted', name: 'Trail Runner 3' },
      });
      expect(
        api.data<ItemResponse>(
          await api.get(`/items/${item.id}`, Option.some('bo')),
        )._tag,
      ).toBe('extracted');
    });

    it('keeps the Item Failed when the fresh reading fails too', async () => {
      const item = await itemOf('cy', 'https://acme.example/always-fail/1');

      const reply = await reextract('cy', item.id);

      expect(reply.status).toBe(201);
      expect(api.data<ItemResponse>(reply)._tag).toBe('failed');
    });

    it('answers 409 for an Item that is already Extracted', async () => {
      const item = await itemOf('di', PRODUCT);

      expect((await reextract('di', item.id)).status).toBe(409);
    });

    it("refuses another user's Item", async () => {
      const item = await itemOf('ed', 'https://acme.example/fail/3');
      await api.setup('flo');

      expect((await reextract('flo', item.id)).status).toBe(403);
    });

    it('answers 404 for an Item that does not exist', async () => {
      await api.setup('gil');

      expect((await reextract('gil', Id.generate())).status).toBe(404);
    });

    it('refuses a request without a token', async () => {
      const reply = await api.post(
        `/items/${Id.generate()}/extraction`,
        Option.none(),
        {},
      );

      expect(reply.status).toBe(401);
    });
  });
});
