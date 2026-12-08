import {
  readBlocks,
  shownBlocks,
} from '../../../../src/modules/cms/page-blocks.js';

const heading = { id: 'h', type: 'heading', props: { text: 'Hi' } };

describe('page blocks', () => {
  it('keeps the tree and fills in what is left out', () => {
    expect(
      readBlocks([{ id: 's', type: 'section', children: [heading] }]),
    ).toEqual([
      {
        id: 's',
        type: 'section',
        props: {},
        isActive: true,
        children: [{ ...heading, isActive: true, children: [] }],
      },
    ]);
  });

  it.each([
    ['no list', {}, 'blocks must be a list'],
    ['unknown type', [{ type: 'script' }], 'blocks[0] has no known type'],
    [
      'children of a leaf',
      [{ type: 'heading', children: [heading] }],
      'holds no other blocks',
    ],
    [
      'a script link',
      [{ type: 'button', props: { url: 'javascript:alert(1)' } }],
      'url must be a path or a web address',
    ],
    [
      'a script link deeper down',
      [
        {
          type: 'card',
          props: { items: [{ buttonHref: ' data:text/html,x' }] },
        },
      ],
      'buttonHref must be',
    ],
  ])('refuses %s', (_name, input, message) => {
    expect(() => readBlocks(input)).toThrow(message);
  });

  it('refuses trees that are too deep or too long', () => {
    let deep: object = heading;
    for (let i = 0; i < 12; i++) deep = { type: 'section', children: [deep] };
    expect(() => readBlocks([deep])).toThrow('levels deep');
    expect(() => readBlocks(Array(1001).fill(heading))).toThrow('1000 blocks');
  });

  it('accepts paths, web addresses, mail and phone links, and none', () => {
    const urls = ['/shop', 'https://a.example', '#top', 'tel:+8801', '', null];
    expect(
      readBlocks(urls.map((url) => ({ type: 'button', props: { url } }))),
    ).toHaveLength(urls.length);
  });

  it('shows only what is switched on', () => {
    const tree = readBlocks([
      {
        type: 'section',
        children: [heading, { ...heading, id: 'off', isActive: false }],
      },
      { type: 'divider', isActive: false },
    ]);
    const shown = shownBlocks(tree);
    expect(shown).toHaveLength(1);
    expect(shown[0].children.map((c) => c.id)).toEqual(['h']);
  });
});
