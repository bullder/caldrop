/**
 * Fault injection. A fault is armed for the next N matching requests of one
 * account, either per request with the `X-Emulator-Fault` header or ahead of
 * time with `POST /emulator/config {"faults": "..."}` (for clients, like the
 * fidesplus connector, that can't add headers).
 *
 * Syntax: `name` or `name*N`, several joined by `;`, e.g.
 * `upload:lose-response;download:building*3`.
 */

import { type AccountState, record } from "./state";

export const FAULTS = {
  /** 202 + Retry-After instead of the archive. */
  "download:building": "Archive still building (202)",
  /** 429 + Retry-After. */
  "download:429": "Rate limited (429)",
  /** Validate and record the upload, then answer 504: the reply is lost. */
  "upload:lose-response": "Upload recorded, reply lost (504)",
  /** Answer 504 without recording anything. */
  "upload:drop-before-record": "Upload never reached DROP (504)",
  /** 429 + Retry-After without recording anything. */
  "upload:429": "Rate limited (429)",
  /** 403: the previous request is still being processed. */
  "upload:early-submit": "Previous request still being processed (403)",
  /** Reject the last file of the request at record-level validation. */
  "upload:partial-accept": "Last file rejected by record-level validation",
} as const;

export type FaultName = keyof typeof FAULTS;

const SPEC = /^([a-z0-9:-]+)(?:\*(\d+))?$/;

/** Parse fault syntax; throws on an unknown name or a bad count. */
export function parseFaults(raw: string): Record<FaultName, number> {
  const out = {} as Record<FaultName, number>;
  for (const token of raw.split(";").map((t) => t.trim()).filter(Boolean)) {
    const match = SPEC.exec(token);
    if (!match || !(match[1] in FAULTS)) {
      throw new Error(`Unknown fault '${token}'. Valid: ${Object.keys(FAULTS).join(", ")}`);
    }
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count < 1 || count > 1000) throw new Error(`Fault count must be 1-1000: '${token}'`);
    out[match[1] as FaultName] = count;
  }
  return out;
}

export function armFaults(state: AccountState, faults: Record<string, number>): void {
  for (const [name, count] of Object.entries(faults)) {
    state.faults[name] = (state.faults[name] ?? 0) + count;
    record(state, "fault", `armed ${name} x${count}`);
  }
}

/** Use one armed instance of a fault; false when none is armed. */
export function takeFault(state: AccountState, name: FaultName): boolean {
  const left = state.faults[name] ?? 0;
  if (left <= 0) return false;
  if (left === 1) delete state.faults[name];
  else state.faults[name] = left - 1;
  record(state, "fault", `fired ${name}`);
  return true;
}
