import { describe, expect, it } from 'vitest';
import { Failure } from './failure.js';
import { FailureChain } from './failure-chain.js';

const chained = Failure.from(
  Failure.from(
    new TypeError('socket hang up'),
    { url: 'https://shop.test' },
    'fetch-failed',
  ),
  { vendor: 'shop' },
  'extraction-failed',
);

describe('FailureChain.from', () => {
  it('flattens the cause chain, top failure first, ending at the plain Error', () => {
    expect(FailureChain.from(chained, { stacks: false })).toEqual([
      {
        name: 'extraction-failed',
        message: 'socket hang up',
        metadata: { url: 'https://shop.test', vendor: 'shop' },
      },
      {
        name: 'fetch-failed',
        message: 'socket hang up',
        metadata: { url: 'https://shop.test' },
      },
      { name: 'TypeError', message: 'socket hang up', metadata: {} },
    ]);
  });

  it('is a single link for a failure without a source', () => {
    expect(
      FailureChain.from(Failure.create('boom', 'it broke'), { stacks: false }),
    ).toEqual([{ name: 'boom', message: 'it broke', metadata: {} }]);
  });

  it('wraps a plain Error as one link with empty metadata', () => {
    expect(
      FailureChain.from(new RangeError('too big'), { stacks: false }),
    ).toEqual([{ name: 'RangeError', message: 'too big', metadata: {} }]);
  });

  it('adds a stack to every link when asked', () => {
    const chain = FailureChain.from(chained, { stacks: true });
    expect(chain).toHaveLength(3);
    chain.forEach((link) => expect(link.stack).toEqual(expect.any(String)));
  });

  it('leaves the stack key out entirely when not asked', () => {
    FailureChain.from(chained, { stacks: false }).forEach((link) =>
      expect(link).not.toHaveProperty('stack'),
    );
  });
});
