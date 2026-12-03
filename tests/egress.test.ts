import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) =>
    host === "rebound.example" ? [{ address: "169.254.169.254", family: 4 }] : [{ address: "93.184.216.34", family: 4 }],
  ),
}));

const { assertPublicDestination, checkWebhookUrl, isPrivateAddress } = await import("@/lib/egress");
const { POST: configure } = await import("@/app/emulator/config/route");
const { seedTemp } = await import("./helpers");

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "::7f00:1",
    "::ffff:0:a00:1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows %s", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe("deployed (VERCEL set)", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("CALDROP_ALLOW_PRIVATE_WEBHOOKS", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["http://hooks.example/x", "https"],
    ["https://127.0.0.1/x", "public address"],
    ["https://[::1]/x", "public address"],
    ["https://[::ffff:127.0.0.1]/x", "public address"],
    ["https://[::ffff:169.254.169.254]/x", "public address"],
    ["https://[::ffff:8.8.8.8]/x", "public address"],
    ["https://169.254.169.254/latest/meta-data", "public address"],
    ["https://localhost/x", "public host"],
    ["https://metadata.google.internal/x", "public host"],
    ["https://user:pw@hooks.example/x", "credentials"],
  ])("rejects %s", (url, reason) => {
    expect(() => checkWebhookUrl(url)).toThrow(reason);
  });

  it("accepts a public https URL", () => {
    expect(checkWebhookUrl("https://hooks.example/drop").hostname).toBe("hooks.example");
  });

  it("refuses a name that resolves to a private address at send time", async () => {
    await expect(assertPublicDestination(new URL("https://rebound.example/x"))).rejects.toThrow(
      "private address",
    );
    await expect(assertPublicDestination(new URL("https://hooks.example/x"))).resolves.toBeUndefined();
  });

  it("config answers 400 for a private webhook", async () => {
    seedTemp();
    const r = await configure(
      new Request("http://test/emulator/config", {
        method: "POST",
        body: JSON.stringify({ webhookUrl: "https://10.0.0.5/hook" }),
      }),
    );
    expect(r.status).toBe(400);
  });
});

describe("local (no VERCEL)", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows a loopback http receiver", async () => {
    expect(checkWebhookUrl("http://127.0.0.1:8080/hook").port).toBe("8080");
    await expect(assertPublicDestination(new URL("https://rebound.example/x"))).resolves.toBeUndefined();
  });

  it("still refuses non-http schemes", () => {
    expect(() => checkWebhookUrl("file:///etc/passwd")).toThrow("http or https");
  });
});
