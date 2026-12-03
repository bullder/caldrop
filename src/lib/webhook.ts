/**
 * `drp.batch.completed` notification, sent once every Id of a batch has an
 * accepted status. The payload shape is this emulator's reading of spec 1.3.0;
 * DROP's exact field names are not pinned by a published example.
 */

import { config } from "./config";
import { assertPublicDestination, checkWebhookUrl } from "./egress";

export interface BatchCompletedEvent {
  eventType: "drp.batch.completed";
  dataBrokerId: string;
  batchId: string;
  completedAt: string;
}

export function batchCompletedEvent(seq: number, at: Date): BatchCompletedEvent {
  return {
    eventType: "drp.batch.completed",
    dataBrokerId: config.dataBrokerId,
    batchId: String(seq),
    completedAt: at.toISOString(),
  };
}

const TIMEOUT_MS = 3000;

/** POST the event; resolves to a one-line outcome for the history. */
export async function deliver(url: string, event: BatchCompletedEvent): Promise<string> {
  try {
    const target = checkWebhookUrl(url);
    await assertPublicDestination(target);
    const res = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      // A redirect could lead anywhere, including a private address.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return `${event.eventType} batch ${event.batchId} -> ${res.status}`;
  } catch (e) {
    return `${event.eventType} batch ${event.batchId} failed: ${(e as Error).message}`;
  }
}
