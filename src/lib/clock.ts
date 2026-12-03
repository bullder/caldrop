/**
 * Emulator clock and the processing deadline it implies.
 *
 * The time comes from the `X-Emulator-Now` header, else the account's fixed
 * clock (`POST /emulator/config {"clock": ...}`), else the real clock. It
 * dates each released batch, names its files and runs the validation window,
 * so a client can be tested on either side of the 2027 deadline change.
 */

/** From this Pacific date, brokers get 30 days instead of 45 (AB 883). */
export const SLA_CUTOVER = "2027-01-01";

const PACIFIC_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function pacificDate(at: Date): string {
  return PACIFIC_DATE.format(at);
}

/** Days to process a batch downloaded at `at`. */
export function slaDays(at: Date): number {
  return pacificDate(at) >= SLA_CUTOVER ? 30 : 45;
}

export function deadlineFor(releasedAt: Date): Date {
  return new Date(releasedAt.getTime() + slaDays(releasedAt) * 24 * 60 * 60 * 1000);
}

/** YYYYMMDD of the Pacific date, as DROP file names carry it. */
export function fileDateFor(at: Date): string {
  return pacificDate(at).replaceAll("-", "");
}

/** Parse an ISO time; throws on anything Date can't read. */
export function parseInstant(raw: string): Date {
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error(`Not a valid time: '${raw}'`);
  return at;
}

export function nowFor(req: Request, clock: string | null): Date {
  const header = req.headers.get("x-emulator-now");
  if (header) return parseInstant(header);
  return clock ? new Date(clock) : new Date();
}
