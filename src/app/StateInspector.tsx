"use client";

import { useCallback, useState } from "react";

interface BatchFileView {
  list: string;
  fileName: string;
  answered: number;
  total: number;
}

interface StateView {
  account: string;
  settings: Record<string, boolean | number>;
  batch: {
    seq: number;
    releasedAt: string;
    deadline: string;
    slaDays: number;
    complete: boolean;
    files: BatchFileView[];
  } | null;
  statuses: number;
  faults: Record<string, number>;
  clock: string | null;
  webhookUrl: string | null;
  history: { at: string; kind: string; summary: string }[];
}

async function call(path: string, apiKey: string, sandbox: boolean, init?: RequestInit) {
  const url = `${path}${sandbox ? "?sandbox=1" : ""}`;
  const res = await fetch(url, {
    ...init,
    headers: { "X-API-KEY": apiKey, "content-type": "application/json", ...init?.headers },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.detail ?? `HTTP ${res.status}`);
  return body;
}

export function StateInspector() {
  const [apiKey, setApiKey] = useState("dev-key-123");
  const [sandbox, setSandbox] = useState(false);
  const [faults, setFaults] = useState("");
  const [state, setState] = useState<StateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (path: string, init?: RequestInit) => {
      setBusy(true);
      setError(null);
      try {
        if (path !== "/emulator/state") await call(path, apiKey, sandbox, init);
        setState(await call("/emulator/state", apiKey, sandbox));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [apiKey, sandbox],
  );

  const batch = state?.batch;
  return (
    <section className="card">
      <h2>Account state</h2>
      <p className="muted">
        Each API key has its own batches, faults and clock, separately on the live and sandbox surfaces.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          aria-label="API key"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="X-API-KEY"
        />
        <select aria-label="Surface" value={sandbox ? "sandbox" : "live"} onChange={(e) => setSandbox(e.target.value === "sandbox")}>
          <option value="live">/data</option>
          <option value="sandbox">/sandbox/data</option>
        </select>
        <button type="button" disabled={busy} onClick={() => run("/emulator/state")}>
          Load
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => run("/emulator/reset", { method: "POST" })}
        >
          Reset
        </button>
      </div>
      <div className="row" style={{ marginBottom: 16 }}>
        <input
          aria-label="Faults"
          style={{ flex: 1, minWidth: 240 }}
          value={faults}
          onChange={(e) => setFaults(e.target.value)}
          placeholder="upload:lose-response;download:building*3"
        />
        <button
          type="button"
          className="secondary"
          disabled={busy || !faults}
          onClick={() => run("/emulator/config", { method: "POST", body: JSON.stringify({ faults }) })}
        >
          Arm faults
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => run("/emulator/config", { method: "POST", body: JSON.stringify({ clearFaults: true }) })}
        >
          Clear faults
        </button>
      </div>
      {error && <p className="no">{error}</p>}
      {state && (
        <>
          <div className="stats">
            <Stat label="Batch" value={batch ? `#${batch.seq}` : "none"} />
            <Stat
              label="Status"
              value={batch ? (batch.complete ? "complete" : "open") : "—"}
              tone={batch ? (batch.complete ? "ok" : "warn") : undefined}
            />
            <Stat label="Window" value={batch ? `${batch.slaDays} days` : "—"} />
            <Stat label="Deadline" value={batch ? batch.deadline.slice(0, 10) : "—"} />
            <Stat label="Statuses held" value={String(state.statuses)} />
          </div>
          {batch && (
            <table style={{ marginBottom: 16 }}>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Answered</th>
                  <th style={{ width: "35%" }}>Progress</th>
                </tr>
              </thead>
              <tbody>
                {batch.files.map((f) => (
                  <tr key={f.fileName}>
                    <td className="mono">{f.fileName}</td>
                    <td>
                      {f.answered} / {f.total}
                    </td>
                    <td>
                      <div className="bar">
                        <span style={{ width: `${f.total ? (100 * f.answered) / f.total : 100}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row" style={{ marginBottom: 16 }}>
            {Object.entries(state.faults).map(([name, n]) => (
              <span key={name} className="tag warn">
                {name} ×{n}
              </span>
            ))}
            {state.clock && <span className="tag">clock {state.clock}</span>}
            {state.webhookUrl && <span className="tag">webhook on</span>}
          </div>
          <h2>History</h2>
          {state.history.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <table>
              <tbody>
                {state.history.slice(0, 15).map((h) => (
                  <tr key={`${h.at}-${h.summary}`}>
                    <td className="muted mono" style={{ whiteSpace: "nowrap" }}>
                      {h.at.slice(11, 19)}
                    </td>
                    <td>
                      <span className="tag">{h.kind}</span>
                    </td>
                    <td>{h.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value ${tone === "ok" ? "yes" : ""}`} style={tone === "warn" ? { color: "var(--warning)" } : undefined}>
        {value}
      </div>
    </div>
  );
}
