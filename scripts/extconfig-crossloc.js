// Test fixture for cross-location move/copy e2e (move-copy-dialog-crossloc).
// Defines an S3 location backed by s3rver AND a local location pointing at
// the SAME backing directory — the s3Server fixture maps bucket
// "supported-filestypes" onto tests/testdata-<worker>/file-structure and
// copyExtConfig rewrites testdata-tmp -> testdata-<workerIndex>, so both
// locations see the same tree through different IO backends.
window.ExtIsFirstRun = false;
window.ExtCheckForUpdatesOnStartup = false;
window.ExtUseGenerateThumbnails = true;
window.ExtSaveLocationsInBrowser = true;
window.ExtLocations = [
  {
    uuid: '40565f09-c7fd-2333-fc67-a75db27rt5ba',
    type: '1', // cloud location (S3)
    name: 'supported-filestypes-s3',
    path: '',
    endpointURL: 'http://localhost:4569',
    accessKeyId: 'test',
    secretAccessKey: 'test',
    bucketName: 'supported-filestypes',
    region: 'eu-central-1',
    isDefault: true,
    isReadOnly: false,
    disableIndexing: false,
    fullTextIndex: false,
    watchForChanges: false,
    maxIndexAge: 600000,
    maxLoops: 2,
    creationDate: '2024-06-01T08:46:50.449Z',
  },
  {
    uuid: '50565f09-c7fd-2333-fc67-a75db27rt5bb',
    type: '0', // local location — twin of the bucket's backing dir
    name: 'supported-filestypes-local',
    path: './tests/testdata-tmp/file-structure/supported-filestypes',
    isDefault: false,
    isReadOnly: false,
    disableIndexing: false,
    fullTextIndex: false,
    watchForChanges: false,
    creationDate: '2024-06-01T08:46:50.449Z',
  },
];
