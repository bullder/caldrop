import { beforeEach, describe, expect, it } from "vitest";
import { POST as configure } from "@/app/emulator/config/route";
import { GET as stateRoute } from "@/app/emulator/state/route";
import { GET as download } from "@/app/data/download/route";
import { POST as amend } from "@/app/data/amend/route";
import { POST as upload } from "@/app/data/upload/route";
import { parseFaults } from "@/lib/faults";
import { authHeaders, csvUpload, responseName, seedTemp } from "./helpers";

const SMALL = "?lists=EMAIL&limit=2";

beforeEach(() => {
  seedTemp();
});

function get(headers: Record<string, string> = {}): Promise<Response> {
  return download(
    new Request(`http://test/data/download${SMALL}`, { headers: { ...authHeaders(), ...headers } }),
  );
}

function post(form: FormData, headers: Record<string, string> = {}): Promise<Response> {
  return upload(
    new Request("http://test/data/upload", {
      method: "POST",
      headers: { ...authHeaders(), ...headers },
      body: form,
    }),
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

const EMAIL_ALL = () => csvUpload(responseName("Email"), "Id,Status\n1,3\n2,5\n");

describe("fault syntax", () => {
  it("parses counts and several faults", () => {
    expect(parseFaults("upload:lose-response; download:building*3")).toEqual({
      "upload:lose-response": 1,
      "download:building": 3,
    });
  });

  it.each(["upload:nope", "download:building*0", "*2"])("rejects '%s'", (raw) => {
    expect(() => parseFaults(raw)).toThrow();
  });

  it("answers 400 for a bad fault header", async () => {
    expect((await get({ "X-Emulator-Fault": "download:nope" })).status).toBe(400);
  });
});

describe("download faults", () => {
  it("building answers 202 for N calls, then serves the batch", async () => {
    await config({ faults: "download:building*2" });
    for (let i = 0; i < 2; i++) {
      const r = await get();
      expect(r.status).toBe(202);
      expect(r.headers.get("retry-after")).toBe("1");
    }
    expect((await get()).status).toBe(200);
  });

  it("429 from the header fires once and does not release a batch", async () => {
    expect((await get({ "X-Emulator-Fault": "download:429" })).status).toBe(429);
    const s = await (await stateRoute(new Request("http://test/emulator/state", { headers: authHeaders() }))).json();
    expect(s.batch).toBeNull();
    expect((await get()).status).toBe(200);
  });
});

describe("lost upload answers", () => {
  beforeEach(async () => {
    await get();
  });

  it("lose-response records the upload, so the next download moves on", async () => {
    const r = await post(EMAIL_ALL(), { "X-Emulator-Fault": "upload:lose-response" });
    expect(r.status).toBe(504);
    expect((await get()).status).toBe(200);
  });

  it("drop-before-record records nothing, so the next download is 409 until a resend", async () => {
    expect((await post(EMAIL_ALL(), { "X-Emulator-Fault": "upload:drop-before-record" })).status).toBe(504);
    expect((await get()).status).toBe(409);
    const resend = await (await post(EMAIL_ALL())).json();
    expect(resend.acceptedCount).toBe(1);
    expect((await get()).status).toBe(200);
  });

  it("a resend after lose-response hits the duplicate-name rule", async () => {
    await post(EMAIL_ALL(), { "X-Emulator-Fault": "upload:lose-response" });
    const resend = await (await post(EMAIL_ALL())).json();
    expect(resend.rejected[0].message).toBe("You already uploaded a file with the same filename for this run.");
  });

  it("429 records nothing", async () => {
    expect((await post(EMAIL_ALL(), { "X-Emulator-Fault": "upload:429" })).status).toBe(429);
    expect((await (await post(EMAIL_ALL())).json()).acceptedCount).toBe(1);
  });
});

describe("validation window", () => {
  beforeEach(async () => {
    await get();
  });

  it("early-submit fault answers 403 still being processed once", async () => {
    const r = await post(EMAIL_ALL(), { "X-Emulator-Fault": "upload:early-submit" });
    expect(r.status).toBe(403);
    expect((await r.json()).message).toBe(
      "Your current upload is still being processed. Wait until processing completes before uploading again.",
    );
    expect((await post(EMAIL_ALL())).status).toBe(202);
  });

  it("validationSeconds blocks the next request until validation ends", async () => {
    await config({ validationSeconds: 60 });
    expect((await post(csvUpload(responseName("Email"), "Id,Status\n1,3\n"))).status).toBe(202);
    expect((await post(csvUpload(responseName("Email", "r1"), "Id,Status\n2,3\n"))).status).toBe(403);
  });

  it("names the endpoint still validating in the 403", async () => {
    await config({ validationSeconds: 60 });
    await post(csvUpload(responseName("Email"), "Id,Status\n1,3\n"));
    await post(csvUpload(responseName("Email", "r1"), "Id,Status\n2,3\n"));
    const busy = await amend(
      new Request("http://test/data/amend", {
        method: "POST",
        headers: authHeaders(),
        body: csvUpload(responseName("Email", "a1"), "Id,Status\n1,5\n"),
      }),
    );
    expect(busy.status).toBe(403);
    expect((await busy.json()).message).toContain("Your current upload is still being processed");
  });
});

describe("partial accept", () => {
  it("rejects the last file of a multi-file request", async () => {
    await download(
      new Request("http://test/data/download?lists=EMAIL,PHONE&limit=1", { headers: authHeaders() }),
    );
    const fd = new FormData();
    fd.append("files", new File(["Id,Status\n1,3\n"], responseName("Email")));
    fd.append("files", new File(["Id,Status\n1,3\n"], responseName("Phone")));
    const body = await (await post(fd, { "X-Emulator-Fault": "upload:partial-accept" })).json();
    expect(body.accepted.map((f: { fileName: string }) => f.fileName)).toEqual([responseName("Email")]);
    expect(body.rejected[0].message).toContain("record-level validation");
  });
});

describe("spec limits", () => {
  beforeEach(async () => {
    await get();
  });

  it("rejects more than 10 files in one request", async () => {
    const fd = new FormData();
    for (let i = 0; i < 11; i++) fd.append("files", new File(["Id,Status\n1,3\n"], responseName("Email", `p${i}`)));
    const r = await post(fd);
    expect(r.status).toBe(400);
    expect((await r.json()).detail).toContain("at most 10 files");
  });

  it("rejects a request over the byte limit with 413", async () => {
    await config({ maxRequestBytes: 10 });
    expect((await post(EMAIL_ALL())).status).toBe(413);
  });

  it("stops accepting files once the batch reaches its file cap", async () => {
    await config({ maxFilesPerBatch: 1 });
    await post(csvUpload(responseName("Email"), "Id,Status\n1,3\n"));
    const body = await (await post(csvUpload(responseName("Email", "r1"), "Id,Status\n2,3\n"))).json();
    expect(body.rejected[0].message).toContain("the limit is 1");
  });

  it("doesn't count files rejected at file level toward the cap", async () => {
    await config({ maxFilesPerBatch: 1 });
    const rejected = await post(csvUpload(responseName("Email"), "Id,Status\n99,3\n"));
    expect(rejected.status).toBe(400);
    const accepted = await (await post(csvUpload(responseName("Email", "r1"), "Id,Status\n1,3\n"))).json();
    expect(accepted.acceptedCount).toBe(1);
  });

  it("answers 202 when any file is accepted and 400 when all are rejected", async () => {
    await download(
      new Request("http://test/data/download?lists=EMAIL,PHONE&limit=1", { headers: authHeaders("mixed-key") }),
    );
    const mixed = new FormData();
    mixed.append("files", new File(["Id,Status\n1,3\n"], responseName("Email")));
    mixed.append("files", new File(["Id,Status\n99,3\n"], responseName("Phone")));
    const r = await upload(
      new Request("http://test/data/upload", { method: "POST", headers: authHeaders("mixed-key"), body: mixed }),
    );
    expect(r.status).toBe(202);
    expect((await r.json()).rejectedCount).toBe(1);
  });
});
