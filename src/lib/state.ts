/**
 * Per-account emulator state (batches, accepted statuses, settings, faults).
 *
 * An account is one API key on one surface (live `/data/*` or `/sandbox/data/*`),
 * so tests and tenants sharing the deployed emulator don't trip over each
 * other. State lives in memory, or in Postgres when `DATABASE_URL` is set so it
 * survives serverless cold starts. Writes use an optimistic version check and
 * retry, so two concurrent requests for one account can't lose an update.
 */

import { ensureSchema, getSql } from "./db";
import type { ListType } from "./lists";

/** Inclusive Id range served in one list file. */
export type IdRange = [number, number];

export interface BatchFile {
  list: ListType;
  fileName: string;
  ranges: IdRange[];
  /** Ids that have an accepted status from `/data/upload` in this batch. */
  answered: number[];
}

export interface Batch {
  seq: number;
  releasedAt: string;
  /** releasedAt plus the processing window in force on its Pacific date. */
  deadline: string;
  slaDays: number;
  files: BatchFile[];
  /** Every filename submitted (either endpoint) while this batch was open. */
  submittedNames: string[];
  /** Filenames accepted while this batch was open. */
  acceptedNames: string[];
}

export interface Settings {
  /** Enforce the batch lifecycle (409 until every Id is answered). */
  lifecycle: boolean;
  /** Release a new batch whenever the previous one is complete. */
  autoRelease: boolean;
  /** Batches still queued when `autoRelease` is off. */
  pendingBatches: number;
  /** Seconds each accepted upload request spends in validation (0 = instant). */
  validationSeconds: number;
  /** Files per upload request (spec: 10). */
  maxFilesPerRequest: number;
  /** Bytes per upload request (spec: 100 MB). */
  maxRequestBytes: number;
  /** Files per download batch (spec: 100). */
  maxFilesPerBatch: number;
  /** Whether rejected files count toward `maxFilesPerBatch` (unconfirmed by DROP). */
  capCountsRejected: boolean;
}

export interface HistoryEntry {
  at: string;
  kind: "download" | "upload" | "amend" | "fault" | "webhook" | "control";
  summary: string;
}

export interface AccountState {
  version: number;
  settings: Settings;
  batchSeq: number;
  batch: Batch | null;
  /** Accepted status per `${list}:${id}`, across every batch. */
  statuses: Record<string, number>;
  /** Faults queued by `X-Emulator-Fault` with a count, keyed by fault name. */
  faults: Record<string, number>;
  /** Upload requests still being validated: ISO time each finishes. */
  validatingUntil: string | null;
  /** Fixed emulator clock (ISO); null uses the real clock. */
  clock: string | null;
  /** Webhook URL for `drp.batch.completed`; null disables it. */
  webhookUrl: string | null;
  history: HistoryEntry[];
}

const HISTORY_LIMIT = 100;

export function defaultState(): AccountState {
  return {
    version: 0,
    settings: {
      lifecycle: true,
      autoRelease: true,
      pendingBatches: 0,
      validationSeconds: 0,
      maxFilesPerRequest: 10,
      maxRequestBytes: 100 * 1024 * 1024,
      maxFilesPerBatch: 100,
      capCountsRejected: false,
    },
    batchSeq: 0,
    batch: null,
    statuses: {},
    faults: {},
    validatingUntil: null,
    clock: null,
    webhookUrl: null,
    history: [],
  };
}

/** Fill fields added since a stored state was written. */
function withDefaults(stored: Partial<AccountState>): AccountState {
  const base = defaultState();
  return { ...base, ...stored, settings: { ...base.settings, ...stored.settings } };
}

export function accountKey(req: Request): string {
  const sandbox = new URL(req.url).pathname.startsWith("/sandbox") ||
    new URL(req.url).searchParams.get("sandbox") === "1";
  const apiKey = req.headers.get("x-api-key") ?? "";
  return `${sandbox ? "sandbox" : "live"}:${apiKey}`;
}

export function record(state: AccountState, kind: HistoryEntry["kind"], summary: string): void {
  state.history.unshift({ at: new Date().toISOString(), kind, summary });
  state.history.length = Math.min(state.history.length, HISTORY_LIMIT);
}

// --- Stores --------------------------------------------------------------------

interface Store {
  load(account: string): Promise<AccountState>;
  /** Save unless someone else saved first; returns false on a version clash. */
  save(account: string, state: AccountState, expectedVersion: number): Promise<boolean>;
  remove(account: string): Promise<void>;
  accounts(): Promise<string[]>;
}

// On globalThis because Next bundles each route separately: a module-level Map
// would give every route its own copy of the state.
const shared = globalThis as typeof globalThis & { __caldropState?: Map<string, AccountState> };
shared.__caldropState ??= new Map<string, AccountState>();
const memory = shared.__caldropState;

const memoryStore: Store = {
  async load(account) {
    const found = memory.get(account);
    return found ? withDefaults(structuredClone(found)) : defaultState();
  },
  async save(account, state, expectedVersion) {
    const current = memory.get(account)?.version ?? 0;
    if (current !== expectedVersion) return false;
    memory.set(account, structuredClone({ ...state, version: expectedVersion + 1 }));
    return true;
  },
  async remove(account) {
    memory.delete(account);
  },
  async accounts() {
    return [...memory.keys()];
  },
};

const STATE_DDL = `CREATE TABLE IF NOT EXISTS emulator_state (
  account    TEXT PRIMARY KEY,
  version    INTEGER     NOT NULL,
  state      JSONB       NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

function postgresStore(): Store | null {
  const sql = getSql();
  if (!sql) return null;
  const ready = async () => {
    await ensureSchema(sql);
    await sql(STATE_DDL);
  };
  return {
    async load(account) {
      await ready();
      const rows = await sql("SELECT version, state FROM emulator_state WHERE account = $1", [account]);
      if (rows.length === 0) return defaultState();
      return { ...withDefaults(rows[0].state as Partial<AccountState>), version: rows[0].version as number };
    },
    async save(account, state, expectedVersion) {
      await ready();
      const next = { ...state, version: expectedVersion + 1 };
      const rows = expectedVersion === 0
        ? await sql(
            `INSERT INTO emulator_state (account, version, state) VALUES ($1, 1, $2)
             ON CONFLICT (account) DO NOTHING RETURNING account`,
            [account, JSON.stringify(next)],
          )
        : await sql(
            `UPDATE emulator_state SET version = version + 1, state = $2, updated_at = now()
             WHERE account = $1 AND version = $3 RETURNING account`,
            [account, JSON.stringify(next), expectedVersion],
          );
      return rows.length === 1;
    },
    async remove(account) {
      await ready();
      await sql("DELETE FROM emulator_state WHERE account = $1", [account]);
    },
    async accounts() {
      await ready();
      const rows = await sql("SELECT account FROM emulator_state ORDER BY updated_at DESC");
      return rows.map((r) => r.account as string);
    },
  };
}

function store(): Store {
  return postgresStore() ?? memoryStore;
}

/** Read an account's state without changing it. */
export function readAccount(account: string): Promise<AccountState> {
  return store().load(account);
}

/**
 * Run `fn` against the account's state and save what it leaves behind. Retries
 * from a fresh read when another request saved in between.
 */
export async function withAccount<T>(
  account: string,
  fn: (state: AccountState) => T | Promise<T>,
): Promise<T> {
  const s = store();
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await s.load(account);
    const version = state.version;
    const result = await fn(state);
    if (await s.save(account, state, version)) return result;
  }
  throw new Error(`Emulator state for ${account} kept changing; try again.`);
}

export function resetAccount(account: string): Promise<void> {
  return store().remove(account);
}

export function listAccounts(): Promise<string[]> {
  return store().accounts();
}

/** Test-only: forget every in-memory account. */
export function resetMemoryState(): void {
  memory.clear();
}
