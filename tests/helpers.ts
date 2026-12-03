import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "@/lib/config";
import { seed } from "@/lib/seed";
import { resetMemoryState } from "@/lib/state";
import { resetEdgeCaseState } from "@/lib/testBehaviors";

export const API_KEY = "dev-key-123";

// Small seed for tests instead of the production default (200).
// buildPeople(SEED_COUNT) reproduces this exact prefix.
export const SEED_COUNT = 25;

/** Point config at a fresh temp dir, pin the file date, and seed it. */
export function seedTemp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "caldrop-"));
  config.dataDir = dir;
  config.personalCsv = path.join(dir, "personal.csv");
  config.fileDate = "20260312";
  seed(SEED_COUNT);
  resetMemoryState();
  resetEdgeCaseState();
  return dir;
}

export function authHeaders(key: string = API_KEY): Record<string, string> {
  return { "X-API-KEY": key };
}

export function csvUpload(name: string, body: string): FormData {
  const fd = new FormData();
  fd.append("files", new File([body], name, { type: "text/csv" }));
  return fd;
}

/** Response CSV name for a list label, with an optional retry suffix. */
export function responseName(label: string, suffix = ""): string {
  return `20260312_4821_${label}${suffix ? `_${suffix}` : ""}.csv`;
}
