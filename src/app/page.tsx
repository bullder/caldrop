import { FAULTS } from "@/lib/faults";
import { StateInspector } from "./StateInspector";

const DATA_ENDPOINTS: [string, string, string][] = [
  ["GET", "/data/download", "ZIP of hashed consumer CSVs for the next batch. ?lists, ?limit, ?missing, ?removed"],
  ["POST", "/data/upload", "First status for Ids in the open batch (mode new)"],
  ["POST", "/data/amend", "Change an Id that already has an accepted status (mode amend)"],
];

const CONTROL_ENDPOINTS: [string, string, string][] = [
  ["GET", "/emulator/state", "Batch, answered counts, deadline, faults, history"],
  ["POST", "/emulator/reset", "Forget the account's state"],
  ["POST", "/emulator/config", "Lifecycle, limits, clock, webhookUrl, faults"],
];

const PAGES: [string, string][] = [
  ["/preview", "Seeded personas and their spec 1.3.0 hashes"],
  ["/records", "Persisted uploads and current status per consumer"],
];

function Endpoints({ rows }: { rows: [string, string, string][] }) {
  return (
    <table>
      <tbody>
        {rows.map(([method, path, what]) => (
          <tr key={path}>
            <td style={{ width: 64 }}>
              <span className={`tag ${method.toLowerCase()}`}>{method}</span>
            </td>
            <td className="mono" style={{ whiteSpace: "nowrap" }}>
              {path}
            </td>
            <td className="muted">{what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Home() {
  return (
    <>
      <div className="header">
        <h1>DROP Data Broker API</h1>
        <p>
          Dev emulator of the California Delete Act DROP API, spec 1.3.0. Every surface is also mounted under{" "}
          <code>/sandbox</code>. Auth with <code>X-API-KEY</code>; <code>INVALID-KEY</code> gets 401.
        </p>
      </div>

      <div className="grid" style={{ marginBottom: 16 }}>
        <section className="card">
          <h2>DROP endpoints</h2>
          <Endpoints rows={DATA_ENDPOINTS} />
        </section>
        <section className="card">
          <h2>Emulator control</h2>
          <Endpoints rows={CONTROL_ENDPOINTS} />
          <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
            Add <code>?sandbox=1</code> to target the sandbox account.
          </p>
        </section>
      </div>

      <StateInspector />

      <div className="grid">
        <section className="card">
          <h2>Faults</h2>
          <p className="muted">
            Arm with the <code>X-Emulator-Fault</code> header or <code>/emulator/config</code>. Syntax:{" "}
            <code>name*N;name</code>.
          </p>
          <table>
            <tbody>
              {Object.entries(FAULTS).map(([name, what]) => (
                <tr key={name}>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>
                    {name}
                  </td>
                  <td className="muted">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Batch lifecycle</h2>
          <p>
            A download releases the next batch only once every Id of the previous one has an accepted upload;
            until then it answers <code>409</code>. Batch N serves Ids from <code>(N-1)·1,000,000 + 1</code>.
          </p>
          <p>
            Rejected records go back through <code>/data/upload</code> under a new filename suffix. A filename
            is single-use per download. Batches downloaded on or after January 1, 2027 (Pacific) get 30 days,
            earlier ones 45.
          </p>
          <h2 style={{ marginTop: 16 }}>Pages</h2>
          <table>
            <tbody>
              {PAGES.map(([href, what]) => (
                <tr key={href}>
                  <td className="mono">
                    <a href={href}>{href}</a>
                  </td>
                  <td className="muted">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
