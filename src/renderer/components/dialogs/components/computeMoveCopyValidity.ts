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

import { TS } from '-/tagspaces.namespace';
import { CommonLocation } from '-/utils/CommonLocation';
import { extractContainingDirectoryPath } from '@tagspaces/tagspaces-common/paths';

export type MoveCopyInvalidReason =
  | 'no-target'
  | 'cyclic'
  | 'noop'
  | 'readonly'
  | 'source-readonly-move';

export interface MoveCopyValidity {
  disabled: boolean;
  reason?: MoveCopyInvalidReason;
}

function normalize(p: string): string {
  if (!p) return '';
  // Strip a trailing separator (either kind) so descendant checks compare cleanly.
  return p.replace(/[\\/]+$/, '').replace(/\\/g, '/');
}

interface Params {
  entries: TS.FileSystemEntry[];
  targetPath: string;
  targetLocation?: CommonLocation;
  sourceLocation?: CommonLocation;
  mode: 'move' | 'copy';
}

export function computeMoveCopyValidity({
  entries,
  targetPath,
  targetLocation,
  sourceLocation,
  mode,
}: Params): MoveCopyValidity {
  // S3 bucket roots have an empty `path`, so treat any non-null `targetPath`
  // as a valid destination as long as the location itself is selected.
  if (!targetLocation || targetPath === undefined || targetPath === null) {
    return { disabled: true, reason: 'no-target' };
  }

  // Read-only destination — always disabled.
  if (targetLocation.isReadOnly) {
    return { disabled: true, reason: 'readonly' };
  }

  // Read-only source: moving would copy then fail to delete at the source.
  // Copy stays allowed.
  if (mode === 'move' && sourceLocation?.isReadOnly) {
    return { disabled: true, reason: 'source-readonly-move' };
  }

  // Cyclic and no-op checks only compare paths WITHIN one location — a path
  // string from a different location (e.g. an S3 key) is unrelated to the
  // source's filesystem even when identical.
  const sameLocation =
    !sourceLocation || targetLocation.uuid === sourceLocation.uuid;

  const target = normalize(targetPath);
  const selectedDirs = entries.filter((e) => !e.isFile);
  const sep = targetLocation.getDirSeparator?.() || '/';

  // Cyclic: target is one of the selected folders or descendant of one.
  if (sameLocation) {
    for (const d of selectedDirs) {
      const dp = normalize(d.path);
      if (!dp) continue;
      if (target === dp || target.startsWith(dp + '/')) {
        return { disabled: true, reason: 'cyclic' };
      }
    }
  }

  // No-op move: target equals the parent dir of every selected entry.
  if (sameLocation && mode === 'move' && entries.length > 0) {
    const allInTarget = entries.every((entry) => {
      const parent = normalize(extractContainingDirectoryPath(entry.path, sep));
      return parent === target;
    });
    if (allInTarget) {
      return { disabled: true, reason: 'noop' };
    }
  }

  return { disabled: false };
}

export function getValidityMessageKey(
  reason?: MoveCopyInvalidReason,
): string | undefined {
  switch (reason) {
    case 'cyclic':
      return 'core:cantMoveIntoSelectedFolder';
    case 'noop':
      return 'core:filesAlreadyInThisFolder';
    case 'readonly':
      return 'core:locationIsReadOnly';
    case 'source-readonly-move':
      return 'core:locationIsReadOnly';
    case 'no-target':
    default:
      return undefined;
  }
}
