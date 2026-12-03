import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as configure } from "@/app/emulator/config/route";
import { POST as reset } from "@/app/emulator/reset/route";
import { GET as stateRoute } from "@/app/emulator/state/route";
import { POST as amend } from "@/app/data/amend/route";
import { GET as download } from "@/app/data/download/route";
import { POST as upload } from "@/app/data/upload/route";
import { GET as sandboxDownload } from "@/app/sandbox/data/download/route";
import { DUPLICATE_NAME_MESSAGE } from "@/lib/batch";
import { parseCsv } from "@/lib/csv";
import { authHeaders, csvUpload, responseName, seedTemp } from "./helpers";

// Two lists, two seeded rows each: a batch is four Ids to answer.
const SMALL = "?lists=EMAIL,PHONE&limit=2";

beforeEach(() => {
  seedTemp();
});

function get(query = SMALL, key?: string): Promise<Response> {
  return download(new Request(`http://test/data/download${query}`, { headers: authHeaders(key) }));
}

async function send(
  mode: "new" | "amend",
  name: string,
  body: string,
  key?: string,
): Promise<{ acceptedCount: number; rejected: { message: string }[] }> {
  const handler = mode === "new" ? upload : amend;
  const r = await handler(
    new Request(`http://test/data/${mode === "new" ? "upload" : "amend"}`, {
      method: "POST",
      headers: authHeaders(key),
      body: csvUpload(name, body),
    }),
  );
  return r.json();
}

/** Ids per file label in a download ZIP. */
async function idsByFile(r: Response): Promise<Record<string, number[]>> {
  const entries = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const out: Record<string, number[]> = {};
  for (const [name, bytes] of Object.entries(entries)) {
    out[name] = parseCsv(new TextDecoder().decode(bytes)).slice(1).map((row) => Number(row[0]));
  }
  return out;
}

async function answerAll(ids: Record<string, number[]>, status = 3): Promise<void> {
  for (const [name, list] of Object.entries(ids)) {
    const body = `Id,Status\n${list.map((id) => `${id},${status}`).join("\n")}\n`;
    const res = await send("new", name, body);
    expect(res.acceptedCount).toBe(1);
  }
}

async function state(key?: string) {
  const r = await stateRoute(new Request("http://test/emulator/state", { headers: authHeaders(key) }));
  return r.json();
}

describe("batch release", () => {
  it("answers 409 until every Id of the batch has an accepted status", async () => {
    const first = await get();
    expect(first.status).toBe(200);
    const ids = await idsByFile(first);
    expect(ids[responseName("Email")]).toEqual([1, 2]);

    expect((await get()).status).toBe(409);
    await send("new", responseName("Email"), "Id,Status\n1,3\n2,5\n");
    expect((await get()).status).toBe(409);
    await send("new", responseName("Phone"), "Id,Status\n1,3\n");
    expect((await get()).status).toBe(409);
    await send("new", responseName("Phone", "retry01"), "Id,Status\n2,5\n");

    const next = await get();
    expect(next.status).toBe(200);
    expect((await idsByFile(next))[responseName("Email")]).toEqual([1_000_001, 1_000_002]);
  });

  it("answers no new data when nothing is queued", async () => {
    await configure(
      new Request("http://test/emulator/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ autoRelease: false, pendingBatches: 0 }),
      }),
    );
    await answerAll(await idsByFile(await get()));
    const r = await get();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ message: "No new data available for this download." });
  });

  it("releases a queued batch when auto-release is off", async () => {
    await configure(
      new Request("http://test/emulator/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ autoRelease: false, pendingBatches: 1 }),
      }),
    );
    await answerAll(await idsByFile(await get()));
    expect((await get()).headers.get("content-type")).toBe("application/zip");
  });

  it("keeps accounts apart by API key and by surface", async () => {
    await get();
    expect((await get(SMALL, "other-key")).status).toBe(200);
    const sandbox = await sandboxDownload(
      new Request(`http://test/sandbox/data/download${SMALL}`, { headers: authHeaders() }),
    );
    expect(sandbox.status).toBe(200);
    expect((await get()).status).toBe(409);
  });
});

describe("upload rules", () => {
  beforeEach(async () => {
    await get();
  });

  it("rejects an upload before any download", async () => {
    const res = await send("new", responseName("Email"), "Id,Status\n1,3\n", "fresh-key");
    expect(res.rejected[0].message).toBe("No download is open. Call /data/download first.");
  });

  it("rejects an Id the download did not serve", async () => {
    const res = await send("new", responseName("Email"), "Id,Status\n1,3\n99,5\n");
    expect(res.rejected[0].message).toBe("Row 3: Id 99 is not in the current download.");
  });

  it("rejects a second upload for an answered Id and points at amend", async () => {
    await send("new", responseName("Email"), "Id,Status\n1,5\n");
    const res = await send("new", responseName("Email", "retry01"), "Id,Status\n1,3\n");
    expect(res.rejected[0].message).toContain("use /data/amend");
  });

  it("rejects a filename already used for this download, even a rejected one", async () => {
    const bad = await send("new", responseName("Email"), "Id,Status\n99,3\n");
    expect(bad.acceptedCount).toBe(0);
    const again = await send("new", responseName("Email"), "Id,Status\n1,3\n");
    expect(again.rejected[0].message).toBe(DUPLICATE_NAME_MESSAGE);
    const renamed = await send("new", responseName("Email", "retry01"), "Id,Status\n1,3\n");
    expect(renamed.acceptedCount).toBe(1);
  });

  it("rejects a list the download did not include", async () => {
    const res = await send("new", responseName("MAID"), "Id,Status\n1,3\n");
    expect(res.rejected[0].message).toBe("The current download has no MAID file.");
  });

  it("accepts the NVIN wire token for NameVIN", async () => {
    const r = await download(
      new Request("http://test/data/download?lists=NVIN&limit=1", { headers: authHeaders("nvin-key") }),
    );
    expect(r.status).toBe(200);
    const res = await send("new", "20260312_4821_NVIN_retry01.csv", "Id,Status\n1,3\n", "nvin-key");
    expect(res.acceptedCount).toBe(1);
  });

  it("rejects a filename that names no list", async () => {
    const res = await send("new", "response.csv", "Id,Status\n1,3\n");
    expect(res.rejected[0].message).toContain("<YYYYMMDD>_<DataBrokerId>_<ListType>");
  });
});

describe("amend rules", () => {
  it("rejects an Id with no accepted status", async () => {
    await get();
    const res = await send("amend", responseName("Email", "amend01"), "Id,Status\n1,3\n");
    expect(res.rejected[0].message).toBe(
      "Row 2: Id 1 has no accepted status to amend; send it with /data/upload.",
    );
  });

  it("amends a Not found from an earlier batch to Deleted", async () => {
    const first = await idsByFile(await get());
    await answerAll(first, 5);
    await get();
    const res = await send("amend", responseName("Email", "amend01"), "Id,Status\n1,3\n");
    expect(res.acceptedCount).toBe(1);
    expect((await state()).history[0].summary).toContain("accepted 20260312_4821_Email_amend01.csv");
  });
});

describe("control endpoints", () => {
  it("state reports answered counts per file", async () => {
    await get();
    await send("new", responseName("Email"), "Id,Status\n1,3\n");
    const s = await state();
    expect(s.batch.seq).toBe(1);
    expect(s.batch.complete).toBe(false);
    expect(s.batch.files.map((f: { answered: number; total: number }) => [f.answered, f.total])).toEqual([
      [1, 2],
      [0, 2],
    ]);
  });

  it("reset forgets the open batch", async () => {
    await get();
    await reset(new Request("http://test/emulator/reset", { method: "POST", headers: authHeaders() }));
    expect((await get()).status).toBe(200);
  });

  it("lifecycle off accepts any well-formed file", async () => {
    await configure(
      new Request("http://test/emulator/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ lifecycle: false }),
      }),
    );
    expect((await send("new", "anything.csv", "Id,Status\n7,3\n")).acceptedCount).toBe(1);
    await get();
    expect((await get()).status).toBe(200);
  });
});
