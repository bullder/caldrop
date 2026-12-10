/**
 * Shared route-handler logic for the data endpoints. Mounted twice: at the
 * real paths (/data/*) and, for sandbox mode, under the /sandbox prefix
 * (/sandbox/data/*). Behavior is identical — only the URL prefix differs.
 */

import { existsSync } from "node:fs";
import { type DownloadOpts, hashesAt, streamZip } from "./archive";
import { requireApiKey } from "./auth";
import {
  applyFile,
  batchComplete,
  checkFile,
  decideDownload,
  idOffset,
  noteSubmittedName,
  removedFromPrevious,
} from "./batch";
import { fileDateFor, nowFor, parseInstant } from "./clock";
import { config } from "./config";
import { armFaults, parseFaults, takeFault } from "./faults";
import { LIST_TYPES, ListType, parseLists } from "./lists";
import { logRequest, startTimer } from "./logger";
import { type FileOutcome, persistUpload } from "./persist";
import { listFilePath, seededCount } from "./seed";
import { type AccountState, accountKey, record, withAccount } from "./state";
import { edgeCaseFor, shouldRejectAsDuplicate } from "./testBehaviors";
import { batchCompletedEvent, deliver } from "./webhook";
import { type FileResult, processUpload, type UploadResponse } from "./upload";

const NO_DATA_MESSAGE = "No new data available for this download.";
const INCOMPLETE_MESSAGE = "Previous download's response CSV(s) not fully uploaded yet.";
/** DROP's 403 while an earlier request validates; the wording names that request's endpoint. */
function stillProcessingMessage(busy: "new" | "amend"): string {
  const what = busy === "amend" ? "amendment" : "upload";
  return `Your current ${what} is still being processed. Wait until processing completes before uploading again.`;
}
const PARTIAL_ACCEPT_MESSAGE = "Rejected by record-level validation (emulator fault).";
const RETRY_AFTER_SECONDS = "1";

/** Edge-case download responses selected by X-API-KEY (see testBehaviors.ts). */
function edgeCaseDownloadResponse(
  behavior: NonNullable<ReturnType<typeof edgeCaseFor>>["download"],
): Response | null {
  switch (behavior) {
    case "no_data":
      return Response.json({ message: NO_DATA_MESSAGE });
    case "batch_incomplete":
      return Response.json({ message: INCOMPLETE_MESSAGE }, { status: 409 });
    case "building":
      return retryLater(202, "Archive is still building.");
    case "malformed":
      // Not a valid {"message": "..."} shape -- the client can't parse this
      // as a healthy no-op, so it must treat it as fatal.
      return Response.json({ unexpected: "shape" });
    default:
      return null;
  }
}

function retryLater(status: 202 | 429, message: string): Response {
  return Response.json({ message }, { status, headers: { "Retry-After": RETRY_AFTER_SECONDS } });
}

/** 400 for an X-Emulator-Fault header that doesn't parse, else null. */
function badFaultHeader(req: Request): Response | null {
  const raw = req.headers.get("x-emulator-fault");
  if (!raw) return null;
  try {
    parseFaults(raw);
    return null;
  } catch (e) {
    return Response.json({ detail: (e as Error).message }, { status: 400 });
  }
}

/** 400 for an X-Emulator-Now header that isn't a time, else null. */
function badNowHeader(req: Request): Response | null {
  const raw = req.headers.get("x-emulator-now");
  if (!raw) return null;
  try {
    parseInstant(raw);
    return null;
  } catch (e) {
    return Response.json({ detail: (e as Error).message }, { status: 400 });
  }
}

/** File date for a release: the emulator clock's when one is set. */
function fileDateOf(req: Request, state: AccountState, now: Date): string {
  return req.headers.get("x-emulator-now") || state.clock ? fileDateFor(now) : config.fileDate;
}

function armHeaderFaults(req: Request, state: AccountState): void {
  const raw = req.headers.get("x-emulator-fault");
  if (raw) armFaults(state, parseFaults(raw));
}

/** Parse a non-negative integer query param; undefined when absent. */
function parseCount(raw: string | null, name: string): number | undefined {
  if (raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid '${name}': expected a non-negative integer, got '${raw}'`);
  }
  return n;
}

export async function handleDownload(req: Request): Promise<Response> {
  const start = startTimer();

  const unauthorized = requireApiKey(req);
  if (unauthorized) {
    logRequest(req, 401, start);
    return unauthorized;
  }

  const edge = edgeCaseFor(req)?.download;
  if (edge) {
    const res = edgeCaseDownloadResponse(edge);
    if (res) {
      logRequest(req, res.status, start, `edge=${edge}`);
      return res;
    }
  }

  // Optional ?lists=NDZ,EMAIL,... selects which CSVs to include (default: all).
  const params = new URL(req.url).searchParams;
  let lists = LIST_TYPES;
  const raw = params.get("lists");
  if (raw !== null) {
    try {
      lists = parseLists(raw);
    } catch (e) {
      logRequest(req, 400, start);
      return Response.json({ detail: (e as Error).message }, { status: 400 });
    }
  }

  // Optional ?limit= caps matching rows per list; ?missing= sets synthetic rows.
  let opts: DownloadOpts;
  let removed: number | undefined;
  try {
    opts = {
      limit: parseCount(params.get("limit"), "limit"),
      // Default 0: deliver exactly the seeded records with no synthetic
      // non-matching rows. ?missing=N adds them.
      missing: parseCount(params.get("missing"), "missing") ?? 0,
    };
    removed = parseCount(params.get("removed"), "removed");
  } catch (e) {
    logRequest(req, 400, start);
    return Response.json({ detail: (e as Error).message }, { status: 400 });
  }

  const badHeader = badFaultHeader(req) ?? badNowHeader(req);
  if (badHeader) {
    logRequest(req, 400, start, "bad-header");
    return badHeader;
  }

  // The download streams the prerendered per-list CSVs, so gate on those (the
  // amend-CSV seed writes the lists but not personal.csv).
  if (!existsSync(listFilePath(ListType.EMAIL))) {
    logRequest(req, 500, start, "not-seeded");
    return Response.json(
      { detail: "Sample data not seeded. Run: npm run seed:amend (or npm run seed)" },
      { status: 500 },
    );
  }

  const seeded = seededCount();
  const matching = opts.limit === undefined ? seeded : Math.min(opts.limit, seeded);
  const decision = await withAccount(accountKey(req), (state) => {
    armHeaderFaults(req, state);
    if (takeFault(state, "download:429")) return { kind: "rate_limited" as const };
    if (takeFault(state, "download:building")) return { kind: "building" as const };
    if (!state.settings.lifecycle) return null;
    const now = nowFor(req, state.clock);
    const fileDate = fileDateOf(req, state, now);
    const result = decideDownload(state, lists, { matching, missing: opts.missing ?? 0, seeded }, now, fileDate);
    return result.kind === "release"
      ? { ...result, fileDate, removed: removedFromPrevious(result.previous, removed ?? 0) }
      : result;
  });
  if (decision?.kind === "rate_limited") {
    logRequest(req, 429, start, "fault=download:429");
    return retryLater(429, "Too many requests.");
  }
  if (decision?.kind === "building") {
    logRequest(req, 202, start, "fault=download:building");
    return retryLater(202, "Archive is still building.");
  }
  if (decision?.kind === "incomplete") {
    logRequest(req, 409, start, "batch-incomplete");
    return Response.json({ message: INCOMPLETE_MESSAGE }, { status: 409 });
  }
  if (decision?.kind === "no_data") {
    logRequest(req, 200, start, "no-data");
    return Response.json({ message: NO_DATA_MESSAGE });
  }
  if (decision?.kind === "release") {
    opts.idOffset = idOffset(decision.batch.seq);
    opts.fileDate = decision.fileDate;
    if (removed !== undefined) opts.removed = await removedRows(decision.removed);
  }

  // Hash and stream the archive on the fly — no prebuilt file.
  logRequest(req, 200, start, `lists=${lists.length}`);
  return new Response(streamZip(lists, opts), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="download.zip"',
    },
  });
}

async function removedRows(
  wanted: ReturnType<typeof removedFromPrevious>,
): Promise<NonNullable<DownloadOpts["removed"]>> {
  const out: NonNullable<DownloadOpts["removed"]> = [];
  for (const list of new Set(wanted.map((w) => w.list))) {
    const mine = wanted.filter((w) => w.list === list);
    const hashes = await hashesAt(list, mine.map((w) => w.row));
    for (const w of mine) out.push({ id: w.id, hash: hashes.get(w.row) ?? "", list });
  }
  return out;
}

type UploadResult =
  | { kind: "too_many"; detail: string }
  | { kind: "too_large"; detail: string }
  | { kind: "validating"; busy: "new" | "amend" }
  | { kind: "rate_limited" }
  | { kind: "lost" }
  | {
      kind: "processed";
      outcomes: FileOutcome[];
      loseResponse: boolean;
      /** Batch this request completed, with where to notify, if anywhere. */
      completed: { seq: number; at: Date; webhookUrl: string } | null;
    };

export async function handleUpload(
  req: Request,
  mode: "new" | "amend",
): Promise<Response> {
  const start = startTimer();

  const unauthorized = requireApiKey(req);
  if (unauthorized) {
    logRequest(req, 401, start);
    return unauthorized;
  }

  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);

  const edge = edgeCaseFor(req)?.upload;
  const apiKey = req.headers.get("x-api-key") ?? "";
  const name = files[0]?.name || "unnamed.csv";

  if (edge === "reject_always") {
    const message = "Rejected: this key always rejects (edge-reject-key).";
    logRequest(req, 200, start, `mode=${mode} edge=reject_always rejected=1`);
    return Response.json(rejectedOnly(mode, name, message), { status: 400 });
  }

  if (edge === "duplicate_once" && shouldRejectAsDuplicate(apiKey, name)) {
    const message = "You already uploaded a file with the same filename for this run.";
    logRequest(req, 200, start, `mode=${mode} edge=duplicate_once rejected=1`);
    return Response.json(rejectedOnly(mode, name, message), { status: 400 });
  }

  const badHeader = badFaultHeader(req) ?? badNowHeader(req);
  if (badHeader) {
    logRequest(req, 400, start, "bad-header");
    return badHeader;
  }

  const parsed = await processUpload(files, mode);
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  const kind = mode === "new" ? "upload" : "amend";
  const account = accountKey(req);

  const result = await withAccount(account, (state): UploadResult => {
    armHeaderFaults(req, state);
    const now = nowFor(req, state.clock);
    const { settings } = state;
    if (files.length > settings.maxFilesPerRequest) {
      return {
        kind: "too_many",
        detail: `A request can carry at most ${settings.maxFilesPerRequest} files; got ${files.length}.`,
      };
    }
    if (totalBytes > settings.maxRequestBytes) {
      return {
        kind: "too_large",
        detail: `A request can carry at most ${settings.maxRequestBytes} bytes; got ${totalBytes}.`,
      };
    }
    const validating = state.validatingUntil !== null && new Date(state.validatingUntil) > now;
    if (takeFault(state, "upload:early-submit") || validating) {
      record(state, kind, "403: previous request still being processed");
      return { kind: "validating", busy: validating ? (state.validatingMode ?? "new") : mode };
    }
    if (takeFault(state, "upload:429")) return { kind: "rate_limited" };
    if (takeFault(state, "upload:drop-before-record")) return { kind: "lost" };

    const wasComplete = state.batch ? batchComplete(state.batch) : true;
    // Edge-case keys script their own replies, so they skip the lifecycle.
    const outcomes =
      !settings.lifecycle || edge
        ? parsed.outcomes
        : applyLifecycle(state, mode, parsed.outcomes, takeFault(state, "upload:partial-accept"));
    if (settings.validationSeconds > 0 && outcomes.some((o) => o.accepted)) {
      state.validatingUntil = new Date(now.getTime() + settings.validationSeconds * 1000).toISOString();
      state.validatingMode = mode;
    }
    const nowComplete = state.batch ? batchComplete(state.batch) : true;
    const completed =
      state.batch && !wasComplete && nowComplete && state.webhookUrl
        ? { seq: state.batch.seq, at: now, webhookUrl: state.webhookUrl }
        : null;
    return {
      kind: "processed",
      outcomes,
      loseResponse: takeFault(state, "upload:lose-response"),
      completed,
    };
  });

  if (result.kind === "processed" && result.completed) {
    const { seq, at, webhookUrl } = result.completed;
    const outcome = await deliver(webhookUrl, batchCompletedEvent(seq, at));
    await withAccount(account, (state) => record(state, "webhook", outcome));
  }

  if (result.kind === "too_many" || result.kind === "too_large") {
    const status = result.kind === "too_large" ? 413 : 400;
    logRequest(req, status, start, result.kind);
    return Response.json({ detail: result.detail }, { status });
  }
  if (result.kind === "validating") {
    logRequest(req, 403, start, "validating");
    return Response.json({ message: stillProcessingMessage(result.busy) }, { status: 403 });
  }
  if (result.kind === "rate_limited") {
    logRequest(req, 429, start, "fault=upload:429");
    return retryLater(429, "Too many requests.");
  }
  if (result.kind === "lost") {
    logRequest(req, 504, start, "fault=upload:drop-before-record");
    return Response.json({ message: "Gateway timeout." }, { status: 504 });
  }

  const { outcomes } = result;
  const response = toResponse(mode, outcomes);

  // Record to Postgres when DATABASE_URL is set (no-op otherwise). Persistence
  // failure must not break the emulator's response — log and carry on.
  const sandbox = new URL(req.url).pathname.startsWith("/sandbox");
  let persisted = false;
  try {
    persisted = await persistUpload({ mode, brokerId: config.dataBrokerId, sandbox }, outcomes);
  } catch (e) {
    console.error("[caldrop] persist failed:", (e as Error).message);
  }

  if (result.loseResponse) {
    logRequest(req, 504, start, `mode=${mode} accepted=${response.acceptedCount} fault=upload:lose-response`);
    return Response.json({ message: "Gateway timeout." }, { status: 504 });
  }
  // DROP answers 202 when any file is accepted and 400 when all are rejected.
  const status = response.acceptedCount > 0 ? 202 : 400;
  logRequest(
    req,
    status,
    start,
    `mode=${mode} accepted=${response.acceptedCount} rejected=${response.rejectedCount}` +
      (persisted ? " persisted" : ""),
  );
  return Response.json(response, { status });
}

/** Apply the batch rules to each well-formed file, in request order. */
function applyLifecycle(
  state: AccountState,
  mode: "new" | "amend",
  parsed: FileOutcome[],
  rejectLast: boolean,
): FileOutcome[] {
  const kind = mode === "new" ? "upload" : "amend";
  const lastAccepted = rejectLast ? parsed.map((o) => o.accepted).lastIndexOf(true) : -1;
  return parsed.map((outcome, index): FileOutcome => {
    if (!outcome.accepted) {
      noteSubmittedName(state, outcome.fileName);
      return outcome;
    }
    const check = checkFile(state, mode, outcome.fileName, outcome.rows);
    noteSubmittedName(state, outcome.fileName);
    const error = check.error ?? (index === lastAccepted ? PARTIAL_ACCEPT_MESSAGE : null);
    if (error || !check.list) {
      record(state, kind, `rejected ${outcome.fileName}: ${error}`);
      return { ...outcome, accepted: false, message: error ?? "Rejected.", rows: [] };
    }
    applyFile(state, mode, outcome.fileName, check.list, outcome.rows);
    record(state, kind, `accepted ${outcome.fileName} (${outcome.rows.length} rows)`);
    return outcome;
  });
}

function rejectedOnly(mode: "new" | "amend", fileName: string, message: string): UploadResponse {
  return { mode, acceptedCount: 0, rejectedCount: 1, accepted: [], rejected: [{ fileName, message }] };
}

function toResponse(mode: "new" | "amend", outcomes: FileOutcome[]): UploadResponse {
  const pick = (accepted: boolean): FileResult[] =>
    outcomes
      .filter((o) => o.accepted === accepted)
      .map((o) => ({ fileName: o.fileName, message: o.message }));
  const accepted = pick(true);
  const rejected = pick(false);
  return { mode, acceptedCount: accepted.length, rejectedCount: rejected.length, accepted, rejected };
}
