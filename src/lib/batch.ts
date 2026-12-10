/**
 * DROP batch lifecycle (spec 1.3.0), as pure functions over an account's state.
 *
 * - A download releases a batch only when the previous one is complete, i.e.
 *   every Id it served has an accepted status from `/data/upload`. Otherwise
 *   it answers 409. With nothing queued it answers 200 "no new data".
 * - `/data/upload` sends an Id's first status: the Id must be in the open
 *   batch and not answered yet. Rejected records go back through upload under
 *   a new filename.
 * - `/data/amend` changes the status of an Id that already has an accepted
 *   status, from this batch or an earlier one.
 * - A filename can be used once per download, on either endpoint.
 */

import { deadlineFor, slaDays } from "./clock";
import { config } from "./config";
import { fileLabel, LIST_TYPES, ListType } from "./lists";
import type { ParsedRow } from "./persist";
import { type AccountState, type Batch, type BatchFile, type IdRange, record } from "./state";

/** Ids of batch N start at this multiple, so they never repeat across batches. */
export const BATCH_ID_STRIDE = 1_000_000;

// DROP's wording, per CalPrivacy support (2026-12); the published spec's
// "already uploaded for the current download" text is not what the API sends.
export const DUPLICATE_NAME_MESSAGE = "You already uploaded a file with the same filename for this run.";

const FILE_NAME = /^(\d{8})_([A-Za-z0-9]+)_([A-Za-z]+)(?:_[A-Za-z0-9-]+)?\.csv$/i;

export function idOffset(seq: number): number {
  return (seq - 1) * BATCH_ID_STRIDE;
}

export function batchComplete(batch: Batch): boolean {
  return batch.files.every((f) => f.answered.length === rangeSize(f.ranges));
}

function rangeSize(ranges: IdRange[]): number {
  return ranges.reduce((n, [from, to]) => n + Math.max(0, to - from + 1), 0);
}

function inRanges(ranges: IdRange[], id: number): boolean {
  return ranges.some(([from, to]) => id >= from && id <= to);
}

export type DownloadDecision =
  | { kind: "release"; batch: Batch; previous: Batch | null }
  | { kind: "incomplete" }
  | { kind: "no_data" };

/**
 * Decide what a download returns, and release the batch it serves. Each list
 * streams `matching` seeded rows, then `missing` synthetic rows whose Ids start
 * past the `seeded` count.
 */
export function decideDownload(
  state: AccountState,
  lists: ListType[],
  rows: { matching: number; missing: number; seeded: number },
  now: Date,
  fileDate: string = config.fileDate,
): DownloadDecision {
  const { matching, missing, seeded } = rows;
  if (state.batch && !batchComplete(state.batch)) {
    record(state, "download", `409: batch ${state.batch.seq} still has unanswered Ids`);
    return { kind: "incomplete" };
  }
  const { settings } = state;
  if (state.batch && !settings.autoRelease && settings.pendingBatches <= 0) {
    record(state, "download", "200: no new data");
    return { kind: "no_data" };
  }
  if (state.batch && !settings.autoRelease) settings.pendingBatches -= 1;

  const previous = state.batch;
  const seq = state.batchSeq + 1;
  const offset = idOffset(seq);
  const ranges: IdRange[] = [];
  if (matching > 0) ranges.push([offset + 1, offset + matching]);
  if (missing > 0) ranges.push([offset + seeded + 1, offset + seeded + missing]);
  const files: BatchFile[] = lists.map((list) => ({
    list,
    fileName: `${fileDate}_${config.dataBrokerId}_${fileLabel(list)}.csv`,
    ranges,
    answered: [],
  }));
  const batch: Batch = {
    seq,
    releasedAt: now.toISOString(),
    deadline: deadlineFor(now).toISOString(),
    slaDays: slaDays(now),
    files,
    submittedNames: [],
    acceptedNames: [],
  };
  state.batchSeq = seq;
  state.batch = batch;
  record(state, "download", `released batch ${seq}: ${lists.length} files, ${matching + missing} Ids each`);
  return { kind: "release", batch, previous };
}

/** The list a response filename answers, or null when it names none. */
export function listForFileName(name: string): ListType | null {
  const match = FILE_NAME.exec(name);
  if (!match) return null;
  const label = match[3].toLowerCase();
  // DROP's wire token for NameVIN is NVIN; accept both spellings.
  return LIST_TYPES.find((t) => fileLabel(t).toLowerCase() === label || t.toLowerCase() === label) ?? null;
}

export interface FileCheck {
  /** Rejection message, or null when the file is accepted. */
  error: string | null;
  list: ListType | null;
}

/**
 * Check one already-parsed file against the lifecycle rules without changing
 * anything. Call `applyFile` for files that pass.
 */
export function checkFile(
  state: AccountState,
  mode: "new" | "amend",
  name: string,
  rows: ParsedRow[],
): FileCheck {
  const batch = state.batch;
  if (!batch) {
    return { error: "No download is open. Call /data/download first.", list: null };
  }
  if (batch.submittedNames.includes(name)) {
    return { error: DUPLICATE_NAME_MESSAGE, list: null };
  }
  // Files rejected at file level don't count toward the cap; accepted files do,
  // even when some of their records are later rejected (CalPrivacy, 2026-12).
  const { maxFilesPerBatch } = state.settings;
  const used = new Set(batch.acceptedNames ?? []).size;
  if (used >= maxFilesPerBatch) {
    return {
      error: `The current download already has ${used} files; the limit is ${maxFilesPerBatch}.`,
      list: null,
    };
  }
  const list = listForFileName(name);
  if (!list) {
    return {
      error: "File name must be <YYYYMMDD>_<DataBrokerId>_<ListType>[_suffix].csv.",
      list: null,
    };
  }

  if (mode === "new") {
    const file = batch.files.find((f) => f.list === list);
    if (!file) {
      return { error: `The current download has no ${fileLabel(list)} file.`, list };
    }
    const answered = new Set(file.answered);
    for (let i = 0; i < rows.length; i++) {
      const { consumerId } = rows[i];
      if (!inRanges(file.ranges, consumerId)) {
        return { error: `Row ${i + 2}: Id ${consumerId} is not in the current download.`, list };
      }
      if (answered.has(consumerId)) {
        return {
          error: `Row ${i + 2}: Id ${consumerId} already has a status for this download; use /data/amend.`,
          list,
        };
      }
    }
    return { error: null, list };
  }

  for (let i = 0; i < rows.length; i++) {
    const { consumerId } = rows[i];
    if (state.statuses[`${list}:${consumerId}`] === undefined) {
      return {
        error: `Row ${i + 2}: Id ${consumerId} has no accepted status to amend; send it with /data/upload.`,
        list,
      };
    }
  }
  return { error: null, list };
}

/**
 * Cancelled requests to report in the removed-identifiers file: up to `count`
 * of the seeded Ids each list of the previous batch actually served, with the
 * seeded row each Id hashes. Empty when there was no previous batch.
 */
export function removedFromPrevious(
  previous: Batch | null,
  count: number,
): { list: ListType; id: number; row: number }[] {
  if (!previous || count <= 0) return [];
  const offset = idOffset(previous.seq);
  const out: { list: ListType; id: number; row: number }[] = [];
  for (const file of previous.files) {
    // The first range holds the seeded rows; later ones are synthetic.
    const seeded = file.ranges[0];
    if (!seeded || seeded[0] !== offset + 1) continue;
    const served = seeded[1] - seeded[0] + 1;
    for (let row = 0; row < Math.min(count, served); row++) {
      out.push({ list: file.list, id: offset + row + 1, row });
    }
  }
  return out;
}

/** Record a filename as used for the open download (accepted or not). */
export function noteSubmittedName(state: AccountState, name: string): void {
  state.batch?.submittedNames.push(name);
}

/** Apply an accepted file: store statuses and, for uploads, mark Ids answered. */
export function applyFile(
  state: AccountState,
  mode: "new" | "amend",
  name: string,
  list: ListType,
  rows: ParsedRow[],
): void {
  state.batch?.acceptedNames.push(name);
  for (const { consumerId, status } of rows) {
    state.statuses[`${list}:${consumerId}`] = status;
  }
  if (mode === "new" && state.batch) {
    const file = state.batch.files.find((f) => f.list === list);
    if (file) {
      const answered = new Set(file.answered);
      for (const { consumerId } of rows) answered.add(consumerId);
      file.answered = [...answered];
    }
  }
}
