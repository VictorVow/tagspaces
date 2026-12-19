/**
 * TagSpaces - universal file and folder organizer
 * Copyright (C) 2023-present TagSpaces GmbH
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

/**
 * Resolves the effective perspective settings: hardcoded defaults, overlaid
 * with the user-saved global default ("set as default" from localStorage),
 * overlaid with the folder's own custom settings (tsm.json). The global
 * default must apply in every folder, not only in folders without custom
 * settings — otherwise a folder override would silently re-expose the
 * hardcoded defaults for keys it doesn't mention.
 */
export function resolvePerspectiveSettings(
  defaultSettings: TS.FolderSettings,
  localStorageSettings: TS.FolderSettings | undefined | null,
  folderSettings: TS.FolderSettings | undefined | null,
): TS.FolderSettings {
  let s: TS.FolderSettings = { ...defaultSettings };
  if (localStorageSettings) {
    s = { ...s, ...localStorageSettings };
  }
  if (folderSettings) {
    s = { ...s, ...folderSettings };
  }
  return s;
}

/**
 * Keys of `settings` that differ from `defaults` (strictly). Used when saving
 * per-folder settings so only real overrides land in tsm.json — a full
 * snapshot would pin every key at today's value and shadow later changes to
 * the global default. Undefined values are never written.
 */
export function diffPerspectiveSettings(
  defaults: TS.FolderSettings,
  settings: TS.FolderSettings,
): TS.FolderSettings {
  const diff: TS.FolderSettings = {};
  for (const key of Object.keys(settings)) {
    // testID was part of the hardcoded defaults in older versions
    if (key === 'settingsKey' || key === 'testID') continue;
    if (settings[key] !== undefined && settings[key] !== defaults[key]) {
      diff[key] = settings[key];
    }
  }
  return diff;
}

/**
 * The folder's own overrides, as chosen by the user. Earlier versions wrote the
 * complete hardcoded defaults into tsm.json the first time a folder without
 * metadata was opened. Those are not a user choice and must not shadow the
 * global default. They are recognizable by `settingsKey`, which current versions
 * strip when the user saves. Old Pro versions did not, so values that differ
 * from the hardcoded defaults are kept.
 */
export function getFolderOverrides(
  defaultSettings: TS.FolderSettings,
  folderSettings: TS.FolderSettings | undefined | null,
): TS.FolderSettings | undefined {
  if (!folderSettings) return undefined;
  const overrides = folderSettings.settingsKey
    ? diffPerspectiveSettings(defaultSettings, folderSettings)
    : folderSettings;
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}
