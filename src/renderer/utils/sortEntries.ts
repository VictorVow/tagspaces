/**
 * TagSpaces - universal file and folder organizer
 * Copyright (C) 2024-present TagSpaces GmbH
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License (version 3) as
 * published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 */

import { sortAlphaNum, sortByCriteria } from '@tagspaces/tagspaces-common/misc';
import { TS } from '-/tagspaces.namespace';

const ratingTagRegex = /^rating(\d+)$/i;

/**
 * Extracts the numeric rating from a `rating<N>` tag (e.g. rating5 -> 5).
 * Sidecar tags live on entry.meta.tags; filename tags on entry.tags.
 * Returns undefined when the entry carries no rating tag.
 */
function getRating(entry: TS.FileSystemEntry): number | undefined {
  const allTags = [...(entry.meta?.tags ?? []), ...(entry.tags ?? [])];
  const ratingTag = allTags.find((tag) => ratingTagRegex.test(tag.title));
  const match = ratingTag && ratingTag.title.match(ratingTagRegex);
  return match ? parseInt(match[1], 10) : undefined;
}

/**
 * Rated entries first, by rating; unrated entries always last, sorted by name.
 */
function ratingComparator(order: boolean) {
  return (a: TS.FileSystemEntry, b: TS.FileSystemEntry): number => {
    const aRating = getRating(a);
    const bRating = getRating(b);
    if (aRating === undefined && bRating === undefined) {
      return sortAlphaNum(a, b);
    }
    if (aRating === undefined) {
      return 1;
    }
    if (bRating === undefined) {
      return -1;
    }
    if (aRating === bRating) {
      return sortAlphaNum(a, b);
    }
    return order ? aRating - bRating : bRating - aRating;
  };
}

/**
 * Wraps tagspaces-common sortByCriteria, adding the fork-only `byRating`
 * criteria. Unknown criteria behave exactly like sortByCriteria (byName).
 */
export default function sortEntries(
  data: TS.FileSystemEntry[],
  criteria: string,
  order: boolean,
): TS.FileSystemEntry[] {
  if (criteria === 'byRating') {
    const copyData = [...data];
    copyData.sort(ratingComparator(order));
    return copyData;
  }
  return sortByCriteria(data, criteria, order);
}
