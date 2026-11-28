/**
 * TagSpaces - universal file and folder organizer
 * Copyright (C) 2026-present TagSpaces GmbH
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

import { CommonLocation } from '-/utils/CommonLocation';
import { runConcurrent } from '-/utils/runConcurrent';
import {
  extractDirectoryName,
  extractFileName,
  getBackupFileDir,
  getMetaContentFileLocation,
  getMetaFileLocationForFile,
  getThumbFileLocationForFile,
  normalizePath,
} from '@tagspaces/tagspaces-common/paths';

/**
 * Cross-location transfer engine: copy/move between locations whose IO
 * backends differ — S3↔local, WebDAV↔local, S3↔S3 across buckets/endpoints.
 *
 * Unlike the single-location primitives, which pass both paths to one backend,
 * this reads bytes through the SOURCE location and writes them through the
 * TARGET location (`getFileContentPromise` → `saveBinaryFilePromise`).
 *
 * shortcut: whole-file buffering — reads resolve to one ArrayBuffer and the
 * write accepts that buffer, so each in-flight file is held in renderer memory
 * (CROSS_LOC_CONCURRENCY keeps the count bounded). A streamed variant
 * (S3 transformToWebStream → chunked upload; a streaming IPC write on
 * Electron) is the upgrade when multi-GB transfers matter.
 *
 * shortcut: same-endpoint S3↔S3 could go server-side with CopyObject; the
 * io-objectstore client is per-bucket and detecting "same endpoint" needs
 * credential/endpoint comparison, so even same-endpoint transfers route
 * through the renderer here.
 */

// WebDAV is deprecated and not considered; only S3 counts as cloud here.
function isCloud(loc?: CommonLocation): boolean {
  return !!loc && loc.haveObjectStoreSupport();
}

/**
 * A transfer crosses locations when source and target differ AND at least one
 * side is cloud-backed. Local↔local works through the single-location
 * primitives because local paths are absolute.
 */
export function isCrossLocationTransfer(
  sourceLocation?: CommonLocation,
  targetLocation?: CommonLocation,
): boolean {
  return (
    !!sourceLocation &&
    !!targetLocation &&
    targetLocation.uuid !== sourceLocation.uuid &&
    (isCloud(targetLocation) || isCloud(sourceLocation))
  );
}

export interface TransferEntry {
  path: string;
  isFile: boolean;
  /** Present only for files being moved: the fsEntry meta id, used to
   *  relocate the revisions backup dir (same guard as moveFiles). */
  fileId?: string;
}

export interface TransferJob {
  src: string;
  dst: string;
  /** Path of the top-level entry this job belongs to (for move cleanup). */
  root: string;
  /** Transferred sidecar (meta/thumb/pdf.txt/revision) rather than payload —
   *  failures here don't block move cleanup and deletes are conditional. */
  isSidecar: boolean;
  /** For revision-file jobs: the backup dir itself, so move cleanup can
   *  delete the source dir after its files transferred. */
  sidecarRoot?: string;
}

export interface TransferResult {
  /** Top-level entries whose payload files all transferred ok. */
  transferredRoots: TransferEntry[];
  /** Sidecar paths transferred ok (isFile=false for revision dirs), for
   *  move cleanup on the source location. */
  transferredSidecars: Array<{ path: string; isFile: boolean }>;
  total: number;
  failedPaths: string[];
}

// Whole files are buffered in renderer memory, so cap concurrency harder than
// the same-location COPY_CONCURRENCY=16 (that one never holds file bodies).
const CROSS_LOC_CONCURRENCY = 4;

/** Recursive file listing under a dir; returns flat file paths only. */
async function listTreeFiles(
  loc: CommonLocation,
  dirPath: string,
): Promise<string[]> {
  const out: string[] = [];
  const entries = await loc.listDirectoryPromise({ path: dirPath }, []);
  for (const e of entries || []) {
    if (e.isFile) {
      out.push(e.path);
    } else {
      out.push(...(await listTreeFiles(loc, e.path)));
    }
  }
  return out;
}

/**
 * Expand top-level entries (files + dirs) and per-file sidecars into flat
 * transfer jobs. Dirs are walked recursively — `.ts` meta folders inside a
 * copied tree travel with it (same behavior as fs.copy / S3 prefix copy for
 * same-location dir copies). Dir entries' own sidecars are NOT transferred,
 * matching same-location copy/move.
 */
export async function buildTransferJobs(
  srcLoc: CommonLocation,
  dstLoc: CommonLocation,
  entries: TransferEntry[],
  targetPath: string,
  mode: 'copy' | 'move',
): Promise<{ jobs: TransferJob[]; emptyDirs: TransferJob[] }> {
  const srcSep = srcLoc.getDirSeparator();
  const dstSep = dstLoc.getDirSeparator();
  const jobs: TransferJob[] = [];
  const emptyDirs: TransferJob[] = [];
  // joinPaths would prepend the separator (treating it as the first segment),
  // turning a relative target like "t" into "/t" — concat instead, matching
  // how copyFilesWithProgress builds dest paths.
  const dstJoin = (dir: string, name: string) =>
    normalizePath(dir) + dstSep + name;

  async function walkDir(dir: string, dstDir: string, root: string) {
    const children = await srcLoc.listDirectoryPromise({ path: dir }, []);
    if (!children || children.length === 0) {
      // Files alone don't recreate empty dirs in the target — record them so
      // the runner can mkdir, and so a moved empty dir still has a target.
      emptyDirs.push({ src: dir, dst: dstDir, root, isSidecar: false });
      return;
    }
    for (const e of children) {
      const name = e.isFile
        ? extractFileName(e.path, srcSep)
        : extractDirectoryName(e.path, srcSep);
      const dst = dstJoin(dstDir, name);
      if (e.isFile) {
        jobs.push({ src: e.path, dst, root, isSidecar: false });
      } else {
        await walkDir(e.path, dst, root);
      }
    }
  }

  for (const entry of entries) {
    if (entry.isFile) {
      const dst =
        normalizePath(targetPath) +
        dstSep +
        extractFileName(entry.path, srcSep);
      jobs.push({ src: entry.path, dst, root: entry.path, isSidecar: false });

      // Sidecars — meta json, thumb, extracted pdf text. Existence-checked on
      // the SOURCE so we don't fan out guaranteed-to-fail reads; only existing
      // ones become jobs. Mirrors the same-location copyFiles/moveFiles set.
      const sidecarSrcs = [
        getMetaFileLocationForFile(entry.path, srcSep),
        getThumbFileLocationForFile(entry.path, srcSep, false),
        getMetaContentFileLocation(entry.path, srcSep),
      ];
      const sidecarDsts = [
        getMetaFileLocationForFile(dst, dstSep),
        getThumbFileLocationForFile(dst, dstSep, false),
        getMetaContentFileLocation(dst, dstSep),
      ];
      const exists = await runConcurrent(
        sidecarSrcs,
        (p) =>
          srcLoc
            .checkFileExist(p)
            .then((e) => Boolean(e))
            .catch(() => false),
        CROSS_LOC_CONCURRENCY,
      );
      sidecarSrcs.forEach((src, i) => {
        if (exists[i]?.status === 'fulfilled' && exists[i].value === true) {
          jobs.push({
            src,
            dst: sidecarDsts[i],
            root: entry.path,
            isSidecar: true,
          });
        }
      });

      // Move also relocates the revisions backup dir — only when the file has
      // a meta id (same guard as same-location moveFiles).
      if (mode === 'move' && entry.fileId) {
        const backupDir = getBackupFileDir(entry.path, entry.fileId, srcSep);
        const hasBackup = await srcLoc
          .checkDirExist(backupDir)
          .catch(() => false);
        if (hasBackup) {
          const newBackupDir = getBackupFileDir(dst, entry.fileId, dstSep);
          for (const revPath of await listTreeFiles(srcLoc, backupDir)) {
            const rel = revPath
              .slice(normalizePath(backupDir).length)
              .replace(/^[/\\]+/, '');
            jobs.push({
              src: revPath,
              dst: dstJoin(newBackupDir, rel),
              root: entry.path,
              isSidecar: true,
              sidecarRoot: backupDir,
            });
          }
        }
      }
    } else {
      const dstRootDir = dstJoin(
        targetPath,
        extractDirectoryName(entry.path, srcSep),
      );
      await walkDir(entry.path, dstRootDir, entry.path);
    }
  }
  return { jobs, emptyDirs };
}

/**
 * Read through srcLoc, write through dstLoc. Rejects on read/write failure —
 * callers treat a rejected job as a failed transfer (no partial cleanup).
 */
async function transferJob(
  srcLoc: CommonLocation,
  dstLoc: CommonLocation,
  job: TransferJob,
): Promise<void> {
  const content = await srcLoc.getFileContentPromise(job.src, 'arraybuffer');
  if (!content || typeof content === 'string') {
    // S3 getFileContentPromise resolves '' / undefined on read failure or
    // wrong SSE-C key rather than rejecting — treat as a failed job.
    throw new Error(`Failed to read ${job.src}`);
  }
  await dstLoc.saveBinaryFilePromise(
    { path: job.dst },
    content,
    true,
    () => {},
  );
}

/**
 * Transfer a prepared job list across locations with bounded concurrency and
 * a single-row progress callback shaped like copyFilesWithProgress
 * ({loaded, total, key}, abortFn, fileName).
 */
export async function runTransferJobs(
  srcLoc: CommonLocation,
  dstLoc: CommonLocation,
  entries: TransferEntry[],
  jobs: TransferJob[],
  emptyDirs: TransferJob[],
  onProgress?: (progress: any, abort: () => void, fileName?: string) => void,
): Promise<TransferResult> {
  const controller = new AbortController();
  const abort = () => controller.abort();

  const batchKey = jobs.length > 0 ? jobs[0].dst : 'xloc-batch';
  const total = jobs.length;
  let completed = 0;
  const report = (src: string) => {
    if (!onProgress) return;
    completed++;
    onProgress({ loaded: completed, total, key: batchKey }, abort, src);
  };

  // Re-create empty dirs the walk found (trees copy files only — an empty
  // subdir would otherwise vanish in the target).
  for (const dirJob of emptyDirs) {
    try {
      await dstLoc.createDirectoryPromise(dirJob.dst);
    } catch (e) {
      console.log('createDirectory failed for ' + dirJob.dst, e);
    }
  }

  const settled = await runConcurrent(
    jobs,
    (job) => transferJob(srcLoc, dstLoc, job),
    CROSS_LOC_CONCURRENCY,
    (job, _idx, result) => {
      if (result.status === 'rejected') {
        console.log('Transfer ' + job.src + ' error:', result.reason);
      }
      report(job.src);
    },
    controller.signal,
  );

  const failedPaths = jobs
    .filter((_job, i) => settled[i]?.status === 'rejected')
    .map((job) => job.src);

  // A root counts as transferred when every NON-sidecar job belonging to it
  // succeeded; sidecars are best-effort (a failed thumb must not strand a
  // moved file on the source).
  const transferredRoots = entries.filter((entry) =>
    jobs.every(
      (job, i) =>
        job.root !== entry.path ||
        job.isSidecar ||
        settled[i]?.status === 'fulfilled',
    ),
  );

  const transferredSidecars: Array<{ path: string; isFile: boolean }> = [];
  const revDirs = new Set<string>();
  jobs.forEach((job, i) => {
    if (!job.isSidecar || settled[i]?.status !== 'fulfilled') return;
    transferredSidecars.push({ path: job.src, isFile: true });
    if (job.sidecarRoot) revDirs.add(job.sidecarRoot);
  });
  for (const dir of revDirs) {
    transferredSidecars.push({ path: dir, isFile: false });
  }

  return { transferredRoots, transferredSidecars, total, failedPaths };
}
