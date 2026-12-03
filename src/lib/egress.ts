/**
 * Where the emulator may send webhooks. Deployed (on Vercel) it is reachable
 * by anyone, so a webhook must be https and resolve only to public addresses;
 * otherwise a caller could make the server POST to loopback, the private
 * network or a cloud metadata service. Run locally (no VERCEL env), or with
 * CALDROP_ALLOW_PRIVATE_WEBHOOKS=1, private destinations are allowed so a
 * client on the same machine can receive them.
 */

import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// Separate lists: BlockList also tests IPv4 addresses against IPv4-mapped
// IPv6 rules, so one list would block every public IPv4 address.
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  BLOCKED_V4.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  // IPv4-compatible and IPv4-mapped forms embed an IPv4 address; URL parsing
  // rewrites [::ffff:127.0.0.1] as [::ffff:7f00:1], so block the whole ranges
  // rather than matching a dotted spelling.
  ["::", 96],
  ["::ffff:0:0", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED_V6.addSubnet(net, prefix, "ipv6");
}

export function privateWebhooksAllowed(): boolean {
  return process.env.CALDROP_ALLOW_PRIVATE_WEBHOOKS === "1" || !process.env.VERCEL;
}

/** True for any address that isn't publicly routable. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return family === 4 ? BLOCKED_V4.check(address, "ipv4") : BLOCKED_V6.check(address, "ipv6");
}

/** Check a webhook URL when it is configured; throws with the reason. */
export function checkWebhookUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.username || url.password) throw new Error("Webhook URL must not carry credentials.");
  if (privateWebhooksAllowed()) {
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Webhook URL must be http or https.");
    }
    return url;
  }
  if (url.protocol !== "https:") throw new Error("Webhook URL must be https.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new Error("Webhook URL must point at a public host.");
  }
  if (isIP(host) && isPrivateAddress(host)) throw new Error("Webhook URL must point at a public address.");
  return url;
}

/**
 * Resolve the host right before sending and refuse any private address, so a
 * name configured while public can't later point inside the network.
 */
export async function assertPublicDestination(url: URL): Promise<void> {
  if (privateWebhooksAllowed()) return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error(`${host} resolves to a private address`);
  }
}
