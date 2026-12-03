/**
 * Control endpoints for tests and operators: inspect, reset and configure an
 * account (one API key on the live or sandbox surface; `?sandbox=1` selects
 * sandbox). Dev-only, like the rest of the emulator.
 */

import { requireApiKey } from "./auth";
import { batchComplete } from "./batch";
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
}

export async function handleConfig(req: Request): Promise<Response> {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;
  let body: ConfigBody;
  try {
    body = (await req.json()) as ConfigBody;
  } catch {
    return Response.json({ detail: "Body must be JSON." }, { status: 400 });
  }
  const account = accountKey(req);
  const state = await withAccount(account, (s) => {
    if (typeof body.lifecycle === "boolean") s.settings.lifecycle = body.lifecycle;
    if (typeof body.autoRelease === "boolean") s.settings.autoRelease = body.autoRelease;
    if (Number.isInteger(body.pendingBatches) && (body.pendingBatches ?? 0) >= 0) {
      s.settings.pendingBatches = body.pendingBatches ?? 0;
    }
    record(s, "control", `settings ${JSON.stringify(s.settings)}`);
    return s;
  });
  return Response.json(describeState(account, state));
}
