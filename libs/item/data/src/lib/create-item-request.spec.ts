import { Id, Item, Url } from '@wish-list/domain';
import { CorrectItemRequest } from './correct-item-request.js';
import { CreateItemRequest } from './create-item-request.js';
import { ItemParams } from './item-params.js';
import { MarkItemRequest } from './mark-item-request.js';
import { MoveItemRequest } from './move-item-request.js';
import { RecategorizeItemRequest } from './recategorize-item-request.js';
import { WishlistItemsParams } from './wishlist-items-params.js';

const CATEGORY = '00000000-0000-4000-8000-000000000000';

describe('CreateItemRequest', () => {
  it.each([
    'https://amazon.com/dp/123',
    'http://acme.example/p/1',
    'ftp://acme.example/p/1',
    'not a url',
    '',
  ])('agrees with Url.$ on %j', (url) => {
    expect(
      CreateItemRequest.safeParse({ url, category: CATEGORY }).success,
    ).toBe(Url.$.safeParse(url).success);
  });

  it.each([CATEGORY, 'not-a-uuid', ''])(
    'agrees with Id.$ on %j',
    (category) => {
      expect(
        CreateItemRequest.safeParse({ url: 'https://amazon.com', category })
          .success,
      ).toBe(Id.$.safeParse(category).success);
    },
  );

  it('requires a category', () => {
    expect(
      CreateItemRequest.safeParse({ url: 'https://amazon.com' }).success,
    ).toBe(false);
  });

  it('strips fields the caller does not choose', () => {
    const parsed = CreateItemRequest.parse({
      url: 'https://amazon.com',
      category: CATEGORY,
      wishlist: CATEGORY,
      vendor: CATEGORY,
      status: 'fulfilled',
    });
    expect(Object.keys(parsed).sort()).toEqual(['category', 'url']);
  });
});

describe('WishlistItemsParams', () => {
  it('accepts a uuid and refuses anything else', () => {
    expect(
      WishlistItemsParams.safeParse({ wishlistId: CATEGORY }).success,
    ).toBe(true);
    expect(WishlistItemsParams.safeParse({ wishlistId: '42' }).success).toBe(
      false,
    );
  });
});

describe('ItemParams', () => {
  it('accepts a uuid and refuses anything else', () => {
    expect(ItemParams.safeParse({ itemId: CATEGORY }).success).toBe(true);
    expect(ItemParams.safeParse({ itemId: '42' }).success).toBe(false);
  });
});

describe('RecategorizeItemRequest', () => {
  it.each([CATEGORY, 'not-a-uuid', ''])(
    'agrees with Id.$ on %j',
    (category) => {
      expect(RecategorizeItemRequest.safeParse({ category }).success).toBe(
        Id.$.safeParse(category).success,
      );
    },
  );

  it('requires the category', () => {
    expect(RecategorizeItemRequest.safeParse({}).success).toBe(false);
  });
});

describe('MoveItemRequest', () => {
  it.each([CATEGORY, 'not-a-uuid', ''])(
    'agrees with Id.$ on %j',
    (wishlist) => {
      expect(MoveItemRequest.safeParse({ wishlist }).success).toBe(
        Id.$.safeParse(wishlist).success,
      );
    },
  );

  it('requires the wishlist', () => {
    expect(MoveItemRequest.safeParse({}).success).toBe(false);
  });
});

describe('MarkItemRequest', () => {
  it.each([
    { status: 'wanted' },
    { status: 'fulfilled' },
    { status: 'gone' },
    {},
  ])('agrees with Item.$ on %j', (input) => {
    expect(MarkItemRequest.safeParse(input).success).toBe(
      Item.$.pick({ status: true }).safeParse(input).success,
    );
  });
});

describe('CorrectItemRequest', () => {
  const valid = {
    name: 'Widget',
    price: { amount: 19.99, currency: 'USD' },
    image: 'https://amazon.com/img.png',
  };

  it.each([
    valid,
    { ...valid, name: '' },
    { ...valid, price: { amount: 19.99, currency: 'EUR' } },
    { ...valid, image: 'nope' },
    { name: 'Widget' },
  ])('agrees with Item.$ on %j', (input) => {
    expect(CorrectItemRequest.safeParse(input).success).toBe(
      Item.$.pick({ name: true, price: true, image: true }).safeParse(input)
        .success,
    );
  });
});
