import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as configure } from "@/app/emulator/config/route";
import { GET as stateRoute } from "@/app/emulator/state/route";
import { GET as download } from "@/app/data/download/route";
import { POST as upload } from "@/app/data/upload/route";
import { slaDays } from "@/lib/clock";
import { parseCsv } from "@/lib/csv";
import { authHeaders, csvUpload, responseName, seedTemp } from "./helpers";

beforeEach(() => {
  seedTemp();
});

function get(query = "?lists=EMAIL&limit=2", headers: Record<string, string> = {}): Promise<Response> {
  return download(
    new Request(`http://test/data/download${query}`, { headers: { ...authHeaders(), ...headers } }),
  );
}

function config(body: object): Promise<Response> {
  return configure(
    new Request("http://test/emulator/config", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(body),
    }),
  );
}

async function state() {
  return (await stateRoute(new Request("http://test/emulator/state", { headers: authHeaders() }))).json();
}

async function answer(name: string, body: string) {
  return (
    await upload(
      new Request("http://test/data/upload", {
        method: "POST",
        headers: authHeaders(),
        body: csvUpload(name, body),
      }),
    )
  ).json();
}

describe("processing deadline", () => {
  it.each([
    // Pacific date decides: 07:59Z on Jan 1 is still Dec 31 in California.
    ["2026-12-31T12:00:00Z", 45],
    ["2027-01-01T07:59:00Z", 45],
    ["2027-01-01T08:00:00Z", 30],
    ["2027-02-01T00:00:00Z", 30],
  ])("download at %s gets %d days", (at, days) => {
    expect(slaDays(new Date(at))).toBe(days);
  });

  it("dates the batch and its file names by the emulator clock", async () => {
    await config({ clock: "2027-01-05T17:00:00Z" });
    const r = await get();
    const names = Object.keys(unzipSync(new Uint8Array(await r.arrayBuffer())));
    expect(names).toEqual(["20270105_4821_Email.csv"]);
    const s = await state();
    expect(s.batch.slaDays).toBe(30);
    expect(s.batch.deadline).toBe("2027-02-04T17:00:00.000Z");
  });

  it("X-Emulator-Now overrides the account clock for one request", async () => {
    await config({ clock: "2027-01-05T17:00:00Z" });
    await get(undefined, { "X-Emulator-Now": "2026-12-20T17:00:00Z" });
    expect((await state()).batch.slaDays).toBe(45);
  });

  it("rejects a clock that isn't a time", async () => {
    expect((await config({ clock: "tomorrow-ish" })).status).toBe(400);
    expect((await get(undefined, { "X-Emulator-Now": "nope" })).status).toBe(400);
  });
});

describe("removed identifiers", () => {
  it("lists Ids from the previous batch with their hash and list type", async () => {
    const first = unzipSync(new Uint8Array(await (await get()).arrayBuffer()));
    const firstRows = parseCsv(new TextDecoder().decode(first["20260312_4821_Email.csv"])).slice(1);
    await answer(responseName("Email"), "Id,Status\n1,3\n2,3\n");

    const second = unzipSync(new Uint8Array(await (await get("?lists=EMAIL&limit=2&removed=1")).arrayBuffer()));
    const removed = parseCsv(new TextDecoder().decode(second["20260312_4821_RemovedIdentifiers.csv"]));
    expect(removed).toEqual([
      ["Id", "Hash", "ListType"],
      [firstRows[0][0], firstRows[0][1], "EMAIL"],
    ]);
  });

  it("reports the previous batch's lists, not the ones requested now", async () => {
    await get("?lists=EMAIL&limit=2");
    await answer(responseName("Email"), "Id,Status\n1,3\n2,3\n");
    const zip = unzipSync(new Uint8Array(await (await get("?lists=PHONE&limit=5&removed=4")).arrayBuffer()));
    const removed = parseCsv(new TextDecoder().decode(zip["20260312_4821_RemovedIdentifiers.csv"])).slice(1);
    expect(removed.map((r) => [r[0], r[2]])).toEqual([
      ["1", "EMAIL"],
      ["2", "EMAIL"],
    ]);
  });

  it("is header-only on the first batch and doesn't need an answer", async () => {
    const zip = unzipSync(new Uint8Array(await (await get("?lists=EMAIL&limit=2&removed=3")).arrayBuffer()));
    expect(new TextDecoder().decode(zip["20260312_4821_RemovedIdentifiers.csv"])).toBe("Id,Hash,ListType\n");
    await answer(responseName("Email"), "Id,Status\n1,3\n2,3\n");
    expect((await get()).status).toBe(200);
  });
});

describe("batch completed webhook", () => {
  let server: Server;
  let url: string;
  const received: unknown[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received.push(JSON.parse(body));
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    received.length = 0;
  });

  it("fires once, when the last Id is answered", async () => {
    await config({ webhookUrl: url, clock: "2027-01-05T17:00:00Z" });
    await get();
    await answer(responseName("Email"), "Id,Status\n1,3\n");
    expect(received).toEqual([]);
    await answer(responseName("Email", "r1"), "Id,Status\n2,5\n");
    expect(received).toEqual([
      {
        eventType: "drp.batch.completed",
        dataBrokerId: "4821",
        batchId: "1",
        completedAt: "2027-01-05T17:00:00.000Z",
      },
    ]);
    expect((await state()).history[0]).toMatchObject({ kind: "webhook", summary: "drp.batch.completed batch 1 -> 204" });
  });

  it("records a delivery failure without failing the upload", async () => {
    await config({ webhookUrl: "http://127.0.0.1:1/unreachable" });
    await get();
    const res = await answer(responseName("Email"), "Id,Status\n1,3\n2,3\n");
    expect(res.acceptedCount).toBe(1);
    expect((await state()).history[0].summary).toContain("failed");
  });
});
