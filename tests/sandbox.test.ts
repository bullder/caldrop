import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as sandboxDownload } from "@/app/sandbox/data/download/route";
import { POST as sandboxAmend } from "@/app/sandbox/data/amend/route";
import { POST as sandboxUpload } from "@/app/sandbox/data/upload/route";
import { LIST_TYPES } from "@/lib/lists";
import { authHeaders, csvUpload, seedTemp } from "./helpers";

beforeEach(() => {
  seedTemp();
});

describe("sandbox download", () => {
  it("mirrors /data/download under the /sandbox prefix", async () => {
    const r = await sandboxDownload(
      new Request("http://test/sandbox/data/download", { headers: authHeaders() }),
    );
    expect(r.status).toBe(200);
    const names = Object.keys(unzipSync(new Uint8Array(await r.arrayBuffer())));
    expect(names.length).toBe(LIST_TYPES.length);
    expect(names).toContain("20260312_4821_Email.csv");
  });

  it("accepts a missing key; rejects INVALID-KEY", async () => {
    const ok = await sandboxDownload(new Request("http://test/sandbox/data/download"));
    expect(ok.status).toBe(200);
    const bad = await sandboxDownload(
      new Request("http://test/sandbox/data/download", { headers: { "X-API-KEY": "INVALID-KEY" } }),
    );
    expect(bad.status).toBe(401);
  });
});

describe("sandbox upload / amend", () => {
  beforeEach(async () => {
    await sandboxDownload(
      new Request("http://test/sandbox/data/download", { headers: authHeaders() }),
    );
  });

  it("upload accepts a valid file (mode new)", async () => {
    const r = await sandboxUpload(
      new Request("http://test/sandbox/data/upload", {
        method: "POST",
        headers: authHeaders(),
        body: csvUpload("20260312_4821_Email.csv", "Id,Status\n1,2\n"),
      }),
    );
    const body = await r.json();
    expect(body.mode).toBe("new");
    expect(body.acceptedCount).toBe(1);
  });

  it("amend reports mode amend", async () => {
    await sandboxUpload(
      new Request("http://test/sandbox/data/upload", {
        method: "POST",
        headers: authHeaders(),
        body: csvUpload("20260312_4821_Email.csv", "Id,Status\n1,5\n"),
      }),
    );
    const r = await sandboxAmend(
      new Request("http://test/sandbox/data/amend", {
        method: "POST",
        headers: authHeaders(),
        body: csvUpload("20260312_4821_Email_amend01.csv", "Id,Status\n1,3\n"),
      }),
    );
    expect((await r.json()).mode).toBe("amend");
  });
});
