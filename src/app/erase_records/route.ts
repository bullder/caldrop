import { eraseRecords } from "@/lib/persist";
import { htmlPage } from "@/lib/theme";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Unauthenticated dev helper: drop all previously uploaded data (audit log,
 * history, current state). No-op when DATABASE_URL is unset.
 */
export async function GET(): Promise<Response> {
  try {
    const erased = await eraseRecords();
    const body = erased
      ? "<p><span class='tag ok'>Erased all records.</span></p>"
      : "<p class='muted'>No database configured — nothing to erase.</p>";
    return new Response(
      htmlPage(
        "Erase records",
        "<div class='header'><h1>Erase records</h1></div>" +
          `<section class='card'>${body}<p><a href='/records'>Back to records</a></p></section>`,
      ),
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  } catch (e) {
    return Response.json(
      { detail: `Could not erase records: ${(e as Error).message}` },
      { status: 500 },
    );
  }
}
