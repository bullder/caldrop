/** Render the persisted upload data (records + audit log) as a standalone HTML page. */

import { ensureSchema, getSql } from "./db";
import { htmlPage } from "./theme";

/** Escape per Python's html.escape(quote=True): & < > " '. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

// Spec StatusCode labels (see README).
const STATUS_LABEL: Record<number, string> = {
  2: "exempt",
  3: "deleted",
  4: "opted out",
  5: "not found",
};

interface RecordRow {
  consumer_id: number;
  status: number;
  source_file: string;
  mode: string;
  sandbox: boolean;
  updated_at: string;
}

interface UploadRow {
  id: number;
  created_at: string;
  mode: string;
  file_name: string;
  sandbox: boolean;
  accepted: boolean;
  row_count: number;
  message: string;
}

function page(title: string, body: string, intro = ""): string {
  const header = `<div class='header'><h1>${escapeHtml(title)}</h1>${intro}</div>`;
  return htmlPage(escapeHtml(title), header + body, { wide: true });
}

function section(heading: string, content: string): string {
  return `<section class='card'><h2>${escapeHtml(heading)}</h2>${content}</section>`;
}

function table(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return "<p class='muted'>No rows.</p>";
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const cells = rows
    .map((r) => "<tr>" + r.join("") + "</tr>")
    .join("");
  return (
    `<table><thead><tr>${head}</tr></thead><tbody>${cells}</tbody></table>` +
    `<p class='muted'>${rows.length} rows</p>`
  );
}

function td(value: string): string {
  return `<td>${escapeHtml(value)}</td>`;
}

function boolCell(v: boolean): string {
  return v ? "<td><span class='tag ok'>yes</span></td>" : "<td><span class='tag bad'>no</span></td>";
}

function statusCell(status: number): string {
  const label = STATUS_LABEL[status] ?? "?";
  const tone = status === 3 || status === 4 ? "ok" : status === 5 ? "warn" : "";
  return `<td><span class='tag ${tone}'>${status} · ${escapeHtml(label)}</span></td>`;
}

function linkCell(text: string, href: string): string {
  return `<td><a href='${escapeHtml(href)}'>${escapeHtml(text)}</a></td>`;
}

/** Build the records view; returns HTML and an HTTP status. */
export async function renderRecords(): Promise<{ html: string; status: number }> {
  const sql = getSql();
  if (!sql) {
    return {
      status: 200,
      html: page(
        "Records",
        "<section class='card'><p class='muted'>No database configured. Set <code>DATABASE_URL</code> " +
          "(Neon) to persist and view uploaded records.</p></section>",
      ),
    };
  }

  await ensureSchema(sql);

  const records = (await sql(
    `SELECT consumer_id, status, source_file, mode, sandbox, updated_at
     FROM records ORDER BY updated_at DESC LIMIT 500`,
  )) as RecordRow[];

  const uploads = (await sql(
    `SELECT id, created_at, mode, file_name, sandbox, accepted, row_count, message
     FROM uploads ORDER BY id DESC LIMIT 200`,
  )) as UploadRow[];

  const recordsTable = table(
    ["Consumer Id", "Status", "Source file", "Mode", "Sandbox", "Updated"],
    records.map((r) => [
      td(String(r.consumer_id)),
      statusCell(r.status),
      td(r.source_file),
      td(r.mode),
      boolCell(r.sandbox),
      td(new Date(r.updated_at).toISOString()),
    ]),
  );

  const uploadsTable = table(
    ["#", "When", "Mode", "File", "Sandbox", "Accepted", "Rows", "Message"],
    uploads.map((u) => [
      linkCell(String(u.id), `/records/${u.id}`),
      td(new Date(u.created_at).toISOString()),
      td(u.mode),
      td(u.file_name),
      boolCell(u.sandbox),
      boolCell(u.accepted),
      td(String(u.row_count)),
      td(u.message),
    ]),
  );

  return {
    status: 200,
    html: page(
      "Records",
      section("Current state per consumer", recordsTable) + section("Upload audit log", uploadsTable),
      "<p>Current consumer state (upserted) and every upload attempt. " +
        "Click an upload <code>#</code> for its rows. " +
        "<a href='/erase_records'>Erase all records</a></p>",
    ),
  };
}

interface UploadRecordRow {
  consumer_id: number;
  status: number;
}

/** Build the detail view for a single upload attempt; 404 if not found. */
export async function renderUpload(
  id: number,
): Promise<{ html: string; status: number }> {
  const sql = getSql();
  if (!sql) {
    return {
      status: 200,
      html: page(
        `Upload #${id}`,
        "<section class='card'><p class='muted'>No database configured. Set <code>DATABASE_URL</code> " +
          "(Neon) to persist and view uploaded records.</p></section>",
      ),
    };
  }

  await ensureSchema(sql);

  const found = (await sql(
    `SELECT id, created_at, mode, file_name, sandbox, accepted, row_count, message
     FROM uploads WHERE id = $1`,
    [id],
  )) as UploadRow[];

  if (found.length === 0) {
    return {
      status: 404,
      html: page(
        `Upload #${id}`,
        `<p class='no'>No upload #${id}.</p><p><a href='/records'>Back to records</a></p>`,
      ),
    };
  }

  const u = found[0];
  const rows = (await sql(
    `SELECT consumer_id, status FROM upload_records
     WHERE upload_id = $1 ORDER BY id`,
    [id],
  )) as UploadRecordRow[];

  const summary = table(
    ["When", "Mode", "File", "Sandbox", "Accepted", "Rows", "Message"],
    [
      [
        td(new Date(u.created_at).toISOString()),
        td(u.mode),
        td(u.file_name),
        boolCell(u.sandbox),
        boolCell(u.accepted),
        td(String(u.row_count)),
        td(u.message),
      ],
    ],
  );

  const rowsTable = table(
    ["Consumer Id", "Status"],
    rows.map((r) => [td(String(r.consumer_id)), statusCell(r.status)]),
  );

  return {
    status: 200,
    html: page(
      `Upload #${id}`,
      section("Upload", summary) + section("Submitted rows", rowsTable),
      "<p><a href='/records'>&larr; Back to records</a></p>",
    ),
  };
}
