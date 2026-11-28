import { describe, expect, test } from '@playwright/test';

import {
  buildTransferJobs,
  isCrossLocationTransfer,
  runTransferJobs,
} from '-/services/cross-location-io';
import { computeMoveCopyValidity } from '-/components/dialogs/components/computeMoveCopyValidity';

/**
 * Minimal in-memory CommonLocation stand-in: a `files` map keyed by path,
 * `dirs` derived from file paths plus explicit entries for empty dirs.
 */
function fakeLocation({ uuid, s3 = false, readOnly = false, files = {}, sep = '/' }) {
  const fileMap = new Map(Object.entries(files));
  const dirSet = new Set();
  // derive parent dirs from every file path
  for (const p of fileMap.keys()) {
    let dir = p.slice(0, p.lastIndexOf(sep));
    while (dir && !dirSet.has(dir)) {
      dirSet.add(dir);
      dir = dir.slice(0, dir.lastIndexOf(sep));
    }
  }
  const addDir = (d) => {
    let dir = d.replace(new RegExp(`[${sep}]+$`), '');
    while (dir && !dirSet.has(dir)) {
      dirSet.add(dir);
      dir = dir.slice(0, dir.lastIndexOf(sep));
    }
  };
  const loc = {
    uuid,
    isReadOnly: readOnly,
    fileMap,
    dirSet,
    haveObjectStoreSupport: () => s3,
    getDirSeparator: () => sep,
    getFileContentPromise: (path) =>
      fileMap.has(path)
        ? Promise.resolve(fileMap.get(path))
        : Promise.resolve(''),
    saveBinaryFilePromise: (param, content) => {
      if (readOnly) return Promise.reject(new Error('read only Location'));
      fileMap.set(param.path, content);
      addDir(param.path.slice(0, param.path.lastIndexOf(sep)));
      return Promise.resolve({ path: param.path, isFile: true });
    },
    listDirectoryPromise: ({ path }) => {
      const dir = path.replace(/[/\\]+$/, '');
      const out = [];
      const seen = new Set();
      for (const d of dirSet) {
        const parent = d.slice(0, d.lastIndexOf(sep));
        if (parent === dir && !seen.has(d)) {
          seen.add(d);
          out.push({ path: d + sep, isFile: false });
        }
      }
      for (const p of fileMap.keys()) {
        if (p.slice(0, p.lastIndexOf(sep)) === dir) {
          out.push({ path: p, isFile: true });
        }
      }
      return Promise.resolve(out);
    },
    checkFileExist: (path) => Promise.resolve(fileMap.has(path)),
    checkDirExist: (dir) =>
      Promise.resolve(dirSet.has(dir.replace(/[/\\]+$/, ''))),
    createDirectoryPromise: (dir) => {
      addDir(dir);
      return Promise.resolve(dir);
    },
    deleteFilePromise: (path) => Promise.resolve(fileMap.delete(path)),
    toFsEntry: (path, isFile) => ({
      path,
      isFile,
      locationID: uuid,
      name: path.split(sep).filter(Boolean).pop(),
    }),
  };
  return loc;
}

describe('isCrossLocationTransfer', () => {
  test('local→local different locations is NOT cross-location', () => {
    const a = fakeLocation({ uuid: 'a' });
    const b = fakeLocation({ uuid: 'b' });
    expect(isCrossLocationTransfer(a, b)).toBe(false);
  });

  test('same location is NOT cross-location', () => {
    const a = fakeLocation({ uuid: 'a', s3: true });
    expect(isCrossLocationTransfer(a, a)).toBe(false);
  });

  test('local→S3 and S3→local ARE cross-location', () => {
    const local = fakeLocation({ uuid: 'local' });
    const s3 = fakeLocation({ uuid: 's3', s3: true });
    expect(isCrossLocationTransfer(local, s3)).toBe(true);
    expect(isCrossLocationTransfer(s3, local)).toBe(true);
  });

  test('missing locations → false', () => {
    const a = fakeLocation({ uuid: 'a', s3: true });
    expect(isCrossLocationTransfer(a, undefined)).toBe(false);
    expect(isCrossLocationTransfer(undefined, a)).toBe(false);
  });
});

describe('buildTransferJobs', () => {
  test('file copy maps to target dir and adds existing sidecars only', async () => {
    const src = fakeLocation({
      uuid: 'local',
      files: {
        '/media/a.mp4': new Uint8Array([1]),
        '/media/.ts/a.mp4.json': new Uint8Array([2]),
      },
    });
    const dst = fakeLocation({ uuid: 's3', s3: true });
    const { jobs, emptyDirs } = await buildTransferJobs(
      src,
      dst,
      [{ path: '/media/a.mp4', isFile: true }],
      'target/dir',
      'copy',
    );
    expect(emptyDirs).toEqual([]);
    const srcs = jobs.map((j) => j.src).sort();
    expect(srcs).toEqual(['/media/.ts/a.mp4.json', '/media/a.mp4']);
    const fileJob = jobs.find((j) => !j.isSidecar);
    expect(fileJob.dst).toBe('target/dir/a.mp4');
    const sidecar = jobs.find((j) => j.isSidecar);
    expect(sidecar.dst).toBe('target/dir/.ts/a.mp4.json');
  });

  test('dir walk preserves tree incl. .ts, empty dirs recorded', async () => {
    const src = fakeLocation({
      uuid: 'local',
      files: {
        '/root/sub/f1.txt': new Uint8Array([1]),
        '/root/.ts/f1.txt.json': new Uint8Array([2]),
      },
    });
    src.createDirectoryPromise('/root/empty');
    const dst = fakeLocation({ uuid: 's3', s3: true });
    const { jobs, emptyDirs } = await buildTransferJobs(
      src,
      dst,
      [{ path: '/root', isFile: false }],
      '/dest',
      'copy',
    );
    expect(jobs.map((j) => j.dst).sort()).toEqual([
      '/dest/root/.ts/f1.txt.json',
      '/dest/root/sub/f1.txt',
    ]);
    expect(emptyDirs.map((j) => j.dst)).toEqual(['/dest/root/empty']);
  });

  test('move adds revision jobs only when fileId present', async () => {
    const files = {
      '/media/a.mp4': new Uint8Array([1]),
    };
    files['/media/.ts/uid-1/a.mp4_20240101.bak'] = new Uint8Array([3]);
    const src = fakeLocation({ uuid: 'local', files });
    const dst = fakeLocation({ uuid: 's3', s3: true });

    const withId = await buildTransferJobs(
      src,
      dst,
      [{ path: '/media/a.mp4', isFile: true, fileId: 'uid-1' }],
      't',
      'move',
    );
    const rev = withId.jobs.find((j) => j.sidecarRoot);
    expect(rev.src).toBe('/media/.ts/uid-1/a.mp4_20240101.bak');
    expect(rev.dst).toBe('t/.ts/uid-1/a.mp4_20240101.bak');
    expect(rev.sidecarRoot).toBe('/media/.ts/uid-1');

    const noId = await buildTransferJobs(
      src,
      dst,
      [{ path: '/media/a.mp4', isFile: true }],
      't',
      'move',
    );
    expect(noId.jobs.filter((j) => j.sidecarRoot)).toEqual([]);
  });
});

describe('runTransferJobs', () => {
  test('copies bytes through both locations and reports roots', async () => {
    const src = fakeLocation({
      uuid: 's3src',
      s3: true,
      files: { 'a/f1.txt': new Uint8Array([7]) },
    });
    const dst = fakeLocation({ uuid: 'local' });
    const entries = [{ path: 'a/f1.txt', isFile: true }];
    const { jobs, emptyDirs } = await buildTransferJobs(
      src,
      dst,
      entries,
      '/dest',
      'copy',
    );
    const seen = [];
    const result = await runTransferJobs(src, dst, entries, jobs, emptyDirs, (p) =>
      seen.push(`${p.loaded}/${p.total}`),
    );
    expect(result.failedPaths).toEqual([]);
    expect(result.transferredRoots).toEqual(entries);
    expect(dst.fileMap.get('/dest/f1.txt')).toEqual(new Uint8Array([7]));
    expect(seen).toEqual(['1/1']);
  });

  test('failed file read drops the root but keeps sidecar bookkeeping', async () => {
    const src = fakeLocation({
      uuid: 's3src',
      s3: true,
      files: { 'a/ok.txt': new Uint8Array([1]) },
    });
    const dst = fakeLocation({ uuid: 'local' });
    const entries = [
      { path: 'a/ok.txt', isFile: true },
      { path: 'a/missing.txt', isFile: true },
    ];
    const { jobs, emptyDirs } = await buildTransferJobs(
      src,
      dst,
      entries,
      '/dest',
      'move',
    );
    const result = await runTransferJobs(src, dst, entries, jobs, emptyDirs);
    expect(result.failedPaths).toEqual(['a/missing.txt']);
    expect(result.transferredRoots).toEqual([
      { path: 'a/ok.txt', isFile: true },
    ]);
    expect(dst.fileMap.has('/dest/ok.txt')).toBe(true);
    expect(dst.fileMap.has('/dest/missing.txt')).toBe(false);
  });
});

describe('computeMoveCopyValidity — cross-location', () => {
  const fileEntry = { path: '/src/f.txt', isFile: true };
  const local = fakeLocation({ uuid: 'local' });
  const s3 = fakeLocation({ uuid: 's3', s3: true });
  const ro = fakeLocation({ uuid: 'ro', readOnly: true });

  test('local→S3 is enabled', () => {
    expect(
      computeMoveCopyValidity({
        entries: [fileEntry],
        targetPath: '/t',
        targetLocation: s3,
        sourceLocation: local,
        mode: 'copy',
      }).disabled,
    ).toBe(false);
  });

  test('S3→local move is enabled', () => {
    expect(
      computeMoveCopyValidity({
        entries: [fileEntry],
        targetPath: '/t',
        targetLocation: local,
        sourceLocation: s3,
        mode: 'move',
      }).disabled,
    ).toBe(false);
  });

  test('move from read-only source is disabled, copy is not', () => {
    const base = {
      entries: [fileEntry],
      targetPath: '/t',
      targetLocation: local,
      sourceLocation: ro,
    };
    expect(computeMoveCopyValidity({ ...base, mode: 'move' })).toEqual({
      disabled: true,
      reason: 'source-readonly-move',
    });
    expect(
      computeMoveCopyValidity({ ...base, mode: 'copy' }).disabled,
    ).toBe(false);
  });

  test('read-only target is still always disabled', () => {
    expect(
      computeMoveCopyValidity({
        entries: [fileEntry],
        targetPath: '/t',
        targetLocation: ro,
        sourceLocation: local,
        mode: 'copy',
      }),
    ).toEqual({ disabled: true, reason: 'readonly' });
  });

  test('cyclic/no-op only apply within the same location', () => {
    const dirEntry = { path: '/src/dir', isFile: false };
    // same-location target inside the moved dir → cyclic
    expect(
      computeMoveCopyValidity({
        entries: [dirEntry],
        targetPath: '/src/dir/sub',
        targetLocation: local,
        sourceLocation: local,
        mode: 'move',
      }).reason,
    ).toBe('cyclic');
    // same path string on a DIFFERENT (cloud) location → enabled
    expect(
      computeMoveCopyValidity({
        entries: [dirEntry],
        targetPath: '/src/dir/sub',
        targetLocation: s3,
        sourceLocation: local,
        mode: 'move',
      }).disabled,
    ).toBe(false);
    // no-op same location
    expect(
      computeMoveCopyValidity({
        entries: [fileEntry],
        targetPath: '/src',
        targetLocation: local,
        sourceLocation: local,
        mode: 'move',
      }).reason,
    ).toBe('noop');
  });
});
