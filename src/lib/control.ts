/**
 * Control endpoints for tests and operators: inspect, reset and configure an
 * account (one API key on the live or sandbox surface; `?sandbox=1` selects
 * sandbox). Dev-only, like the rest of the emulator.
 */

import { requireApiKey } from "./auth";
import { batchComplete } from "./batch";
import { parseInstant } from "./clock";
import { checkWebhookUrl } from "./egress";
import { armFaults, parseFaults } from "./faults";
import {
  type AccountState,
  accountKey,
  readAccount,
  record,
  resetAccount,
  withAccount,
} from "./state";

export function describeState(account: string, state: AccountState) {
  const batch = state.batch;
  return {
    account,
    settings: state.settings,
    batch: batch && {
      seq: batch.seq,
      releasedAt: batch.releasedAt,
      deadline: batch.deadline,
      slaDays: batch.slaDays,
      complete: batchComplete(batch),
      files: batch.files.map((f) => ({
        list: f.list,
        fileName: f.fileName,
        ranges: f.ranges,
        answered: f.answered.length,
        total: f.ranges.reduce((n, [a, b]) => n + (b - a + 1), 0),
      })),
      submittedNames: batch.submittedNames,
    },
    statuses: Object.keys(state.statuses).length,
    faults: state.faults,
    clock: state.clock,
    webhookUrl: state.webhookUrl,
    history: state.history,
  };
}

export async function handleState(req: Request): Promise<Response> {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;
  const account = accountKey(req);
  return Response.json(describeState(account, await readAccount(account)));
}

export async function handleReset(req: Request): Promise<Response> {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;
  const account = accountKey(req);
  await resetAccount(account);
  return Response.json({ account, reset: true });
}

interface ConfigBody {
  lifecycle?: boolean;
  autoRelease?: boolean;
  pendingBatches?: number;
  validationSeconds?: number;
  maxFilesPerRequest?: number;
  maxRequestBytes?: number;
  maxFilesPerBatch?: number;
  capCountsRejected?: boolean;
  /** Fault syntax, e.g. "upload:lose-response;download:building*3". */
  faults?: string;
  /** Drop every armed fault before arming `faults`. */
  clearFaults?: boolean;
  /** Fixed emulator time (ISO 8601); null returns to the real clock. */
  clock?: string | null;
  /** Where to POST drp.batch.completed; null stops notifications. */
  webhookUrl?: string | null;
}

const BOOLEAN_SETTINGS = ["lifecycle", "autoRelease", "capCountsRejected"] as const;
const COUNT_SETTINGS = [
  "pendingBatches",
  "validationSeconds",
  "maxFilesPerRequest",
  "maxRequestBytes",
  "maxFilesPerBatch",
] as const;

export async function handleConfig(req: Request): Promise<Response> {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;
  let body: ConfigBody;
  try {
    body = (await req.json()) as ConfigBody;
  } catch {
    return Response.json({ detail: "Body must be JSON." }, { status: 400 });
  }
  let faults: Record<string, number> = {};
  try {
    faults = body.faults ? parseFaults(body.faults) : {};
  } catch (e) {
    return Response.json({ detail: (e as Error).message }, { status: 400 });
  }
  let clock: string | null | undefined;
  try {
    clock = typeof body.clock === "string" ? parseInstant(body.clock).toISOString() : body.clock;
    if (typeof body.webhookUrl === "string") checkWebhookUrl(body.webhookUrl);
  } catch (e) {
    return Response.json({ detail: (e as Error).message }, { status: 400 });
  }
  const account = accountKey(req);
  const state = await withAccount(account, (s) => {
    if (clock !== undefined) s.clock = clock;
    if (body.webhookUrl !== undefined) s.webhookUrl = body.webhookUrl;
    for (const key of BOOLEAN_SETTINGS) {
      const value = body[key];
      if (typeof value === "boolean") s.settings[key] = value;
    }
    for (const key of COUNT_SETTINGS) {
      const value = body[key];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) s.settings[key] = value;
    }
    if (body.clearFaults) s.faults = {};
    armFaults(s, faults);
    record(s, "control", `settings ${JSON.stringify(s.settings)}`);
    return s;
  });
  return Response.json(describeState(account, state));
}
