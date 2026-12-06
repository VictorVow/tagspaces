import { describe, expect, test } from '@playwright/test';
import {
  diffPerspectiveSettings,
  resolvePerspectiveSettings,
} from '../../src/renderer/services/perspectiveSettings';

describe('resolvePerspectiveSettings', () => {
  const hardcoded = { settingsKey: 'tsPerspectiveGrid', maxVisibleTags: 4, sortBy: 'byName' };

  test('hardcoded defaults alone when nothing is saved', () => {
    const s = resolvePerspectiveSettings(hardcoded, undefined, undefined);
    expect(s.maxVisibleTags).toBe(4);
    expect(s.sortBy).toBe('byName');
  });

  test('global default applies in folders without custom settings', () => {
    const s = resolvePerspectiveSettings(hardcoded, { maxVisibleTags: 8 }, undefined);
    expect(s.maxVisibleTags).toBe(8);
  });

  test('global default still underlays folder custom settings', () => {
    // Regression: a folder with custom settings used to skip the localStorage
    // defaults entirely, re-exposing the hardcoded maxVisibleTags.
    const s = resolvePerspectiveSettings(
      hardcoded,
      { maxVisibleTags: 8 },
      { sortBy: 'bySize' },
    );
    expect(s.maxVisibleTags).toBe(8);
    expect(s.sortBy).toBe('bySize');
  });

  test('folder override wins over global default for its own keys', () => {
    const s = resolvePerspectiveSettings(
      hardcoded,
      { maxVisibleTags: 8 },
      { maxVisibleTags: 2 },
    );
    expect(s.maxVisibleTags).toBe(2);
  });
});

describe('diffPerspectiveSettings', () => {
  test('keeps only keys that differ from the defaults', () => {
    const diff = diffPerspectiveSettings(
      { maxVisibleTags: 8, sortBy: 'byName' },
      { maxVisibleTags: 8, sortBy: 'bySize', entrySize: 'small' },
    );
    expect(diff).toEqual({ sortBy: 'bySize', entrySize: 'small' });
  });

  test('drops settingsKey and undefined values', () => {
    const diff = diffPerspectiveSettings(
      { maxVisibleTags: 4 },
      { settingsKey: 'tsPerspectiveGrid', maxVisibleTags: 6, showTags: undefined },
    );
    expect(diff).toEqual({ maxVisibleTags: 6 });
  });

  test('empty object when nothing differs', () => {
    const diff = diffPerspectiveSettings(
      { maxVisibleTags: 4, sortBy: 'byName' },
      { maxVisibleTags: 4, sortBy: 'byName' },
    );
    expect(diff).toEqual({});
  });
});
