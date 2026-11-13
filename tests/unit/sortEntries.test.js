import sortEntries from '-/utils/sortEntries';
import { describe, expect, test } from '@playwright/test';

const file = (name, ratings = []) => ({
  name,
  isFile: true,
  tags: ratings.map((r) => ({ title: `rating${r}` })),
});

describe('sortEntries byRating', () => {
  const entries = [
    file('c rated5', [5]),
    file('a unrated'),
    file('b rated1', [1]),
    file('d rated10', [10]),
  ];

  test('ascending: rated entries sorted numerically, unrated last', () => {
    const sorted = sortEntries(entries, 'byRating', true);
    expect(sorted.map((e) => e.name)).toEqual([
      'b rated1',
      'c rated5',
      'd rated10',
      'a unrated',
    ]);
  });

  test('descending: rated entries reversed, unrated still last', () => {
    const sorted = sortEntries(entries, 'byRating', false);
    expect(sorted.map((e) => e.name)).toEqual([
      'd rated10',
      'c rated5',
      'b rated1',
      'a unrated',
    ]);
  });

  test('entries without tags sort by name', () => {
    const sorted = sortEntries(
      [file('b'), file('a')],
      'byRating',
      true,
    );
    expect(sorted.map((e) => e.name)).toEqual(['a', 'b']);
  });

  test('non-rating tags are ignored', () => {
    const sorted = sortEntries(
      [
        { name: 'x', isFile: true, tags: [{ title: 'todo' }] },
        { name: 'y', isFile: true, tags: [{ title: 'rating3' }] },
      ],
      'byRating',
      true,
    );
    expect(sorted.map((e) => e.name)).toEqual(['y', 'x']);
  });

  test('reads rating from sidecar meta.tags', () => {
    const sorted = sortEntries(
      [
        { name: 'x', isFile: true, meta: { tags: [{ title: 'rating2' }] } },
        { name: 'y', isFile: true, meta: { tags: [{ title: 'rating9' }] } },
      ],
      'byRating',
      true,
    );
    expect(sorted.map((e) => e.name)).toEqual(['x', 'y']);
  });
});
