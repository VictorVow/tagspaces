/*
 * Copyright (c) 2016-present - TagSpaces GmbH. All rights reserved.
 */
import { expect, test } from './fixtures';
import {
  clickOn,
  clickOnIfVisible,
  expectElementExist,
  getGridFileSelector,
  reloadDirectory,
} from './general.helpers';
import { startTestingApp, stopApp } from './hook';
import { openContextEntryMenu } from './test-utils';
import { clearDataStorage, closeWelcomePlaywright } from './welcome.helpers';

/**
 * Cross-location move/copy between an S3 location and a local one.
 *
 * The electron-s3 project's s3Server fixture backs the bucket
 * "supported-filestypes" with the directory
 * tests/testdata-<worker>/file-structure/supported-filestypes.
 * scripts/extconfig-crossloc.js defines an S3 location onto that bucket AND
 * a local location onto the same backing dir, so both locations see the
 * same tree through different IO backends — and every assertion stays
 * inside the worker-scoped dir. extconfig also disables the startup update
 * check (a "new version" snackbar would otherwise cover the UI).
 */

const S3_LOC_NAME = 'supported-filestypes-s3';
const LOCAL_LOC_NAME = 'supported-filestypes-local';

test.beforeAll(async ({ isWeb, isS3, webServerPort }, testInfo) => {
  if (isS3) {
    await startTestingApp(
      { isWeb, isS3, webServerPort, testInfo },
      'extconfig-crossloc.js',
    );
    await closeWelcomePlaywright();
  } else {
    await startTestingApp(
      { isWeb, isS3, webServerPort, testInfo },
      'extconfig.js',
    );
  }
});

test.afterAll(async () => {
  await stopApp();
});

test.afterEach(async () => {
  await clearDataStorage();
});

test.beforeEach(async () => {
  await clickOn('[data-tid=location_' + S3_LOC_NAME + ']');
  await expectElementExist(getGridFileSelector('empty_folder'), true, 15000);
});

/** Pick a location in the dialog's LocationPicker, then a target folder. */
async function pickDestination(locationName, targetFolderTid) {
  await clickOn('[data-tid=folderBrowserLocationPicker]');
  await clickOn('[data-tid=folderBrowserLocationItem_' + locationName + ']');
  await expectElementExist('[data-tid=' + targetFolderTid + ']', true, 5000);
  await clickOn('[data-tid=' + targetFolderTid + ']');
}

test.describe('TST10x - Cross-location move/copy (S3 <-> local)', () => {
  test('TST1011 - Move file S3 -> local removes source from bucket [electron,s3]', async () => {
    const fileName = 'sample.txt';

    await openContextEntryMenu(
      getGridFileSelector(fileName),
      'fileMenuMoveCopyFile',
    );
    await expectElementExist('[data-tid=confirmMoveFiles]', true, 10000);

    // Switch to the local twin location and descend into empty_folder.
    await pickDestination(LOCAL_LOC_NAME, 'MoveTargetempty_folder');
    await clickOn('[data-tid=mcfModeMove]');
    await clickOn('[data-tid=confirmMoveFiles]');
    await clickOnIfVisible('[data-tid=uploadCloseAndClearTID]');

    // File is gone from the S3 root listing…
    await clickOn('[data-tid=location_' + S3_LOC_NAME + ']');
    await expectElementExist(getGridFileSelector(fileName), false, 10000);
    // …and stays gone after a reload (not just the optimistic reflect).
    await reloadDirectory();
    await expectElementExist(getGridFileSelector(fileName), false, 5000);

    // It landed in <local>/empty_folder — which is also the bucket's
    // empty_folder/ prefix, so verify through the local location.
    await clickOn('[data-tid=location_' + LOCAL_LOC_NAME + ']');
    // force:true — see clickOn's stability flake note in general.helpers.
    await global.client.dblclick(getGridFileSelector('empty_folder'), {
      force: true,
    });
    await expectElementExist(getGridFileSelector(fileName), true, 10000);
  });

  test('TST1012 - Copy file local -> S3 lands in bucket folder [electron,s3]', async () => {
    // Different fixture file than TST1011 — that move deletes sample.txt and
    // the s3rver bucket is not re-seeded between tests in this file.
    const fileName = 'sample.md';

    await clickOn('[data-tid=location_' + LOCAL_LOC_NAME + ']');
    await expectElementExist(getGridFileSelector(fileName), true, 15000);

    await openContextEntryMenu(
      getGridFileSelector(fileName),
      'fileMenuMoveCopyFile',
    );
    await expectElementExist('[data-tid=confirmMoveFiles]', true, 10000);

    // Switch to the S3 location and descend into empty_folder.
    await pickDestination(S3_LOC_NAME, 'MoveTargetempty_folder');
    await clickOn('[data-tid=mcfModeCopy]');
    await clickOn('[data-tid=confirmCopyFiles]');
    await clickOnIfVisible('[data-tid=uploadCloseAndClearTID]');

    // Source file is still at the local root (copy, not move).
    await clickOn('[data-tid=location_' + LOCAL_LOC_NAME + ']');
    await expectElementExist(getGridFileSelector(fileName), true, 5000);

    // The copy is visible through the S3 location at empty_folder/.
    await clickOn('[data-tid=location_' + S3_LOC_NAME + ']');
    await global.client.dblclick(getGridFileSelector('empty_folder'), {
      force: true,
    });
    await expectElementExist(getGridFileSelector(fileName), true, 15000);
  });
});
