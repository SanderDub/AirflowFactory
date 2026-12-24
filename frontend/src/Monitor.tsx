import { Button, Dropdown, Option, Spinner } from "@fluentui/react-components";
import { ArrowClockwiseRegular, DismissRegular } from "@fluentui/react-icons";
import { useCallback, useEffect, useState } from "react";
import type { PipelineSummary, Run } from "./api";
import { client, DEMO } from "./client";
import { formatElapsed, formatTime, isActive, RunDetails, State } from "./runs";

const STATES: Record<string, string> = {
  all: "Alle statussen",
  active: "Actief",
  success: "Geslaagd",
  failed: "Mislukt",
};

/** All runs of all pipelines, with the details of the selected one. */
export function Monitor(props: {
  pipelines: PipelineSummary[];
  /** Show only this pipeline at first. */
  initial: string | null;
  airflowUrl: string | null;
  onOpenPipeline: (id: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState("");
  const [pipeline, setPipeline] = useState(props.initial ?? "all");
  const [state, setState] = useState("all");
  const [selected, setSelected] = useState<Run | null>(null);

  const load = useCallback(
    () =>
      client.runs().then(
        (list) => {
          setRuns(list);
          setError("");
        },
        (e: Error) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, DEMO ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [load]);

  const nameOf = (id: string) => props.pipelines.find((p) => p.id === id)?.name ?? id;
  const shown = (runs ?? []).filter(
    (r) =>
      (pipeline === "all" || r.pipeline_id === pipeline) &&
      (state === "all" || (state === "active" ? isActive(r) : r.state === state)),
  );
  return (
    <div className="monitor" role="region" aria-label="Monitoren">
      <div className="monitor-bar">
        <h2>Monitoren</h2>
        <Dropdown
          aria-label="Pipeline"
          value={pipeline === "all" ? "Alle pipelines" : nameOf(pipeline)}
          selectedOptions={[pipeline]}
          onOptionSelect={(_, d) => setPipeline(d.optionValue!)}
        >
          {[{ id: "all", name: "Alle pipelines" }, ...props.pipelines].map((p) => (
            <Option key={p.id} value={p.id}>
              {p.name}
            </Option>
          ))}
        </Dropdown>
        <Dropdown
          aria-label="Status"
          value={STATES[state]}
          selectedOptions={[state]}
          onOptionSelect={(_, d) => setState(d.optionValue!)}
        >
          {Object.entries(STATES).map(([value, label]) => (
            <Option key={value} value={value}>
              {label}
            </Option>
          ))}
        </Dropdown>
        <Button appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={load}>
          Vernieuwen
        </Button>
        <span className="spacer" />
        <Button icon={<DismissRegular />} onClick={props.onClose}>
          Terug naar de editor
        </Button>
      </div>
      {error && <div className="field-error">{error}</div>}
      <div className="monitor-runs">
        {!runs && !error && <Spinner label="Laden…" />}
        {runs && shown.length === 0 && (
          <p className="hint">Geen runs gevonden. Start er een met Uitvoeren in de editor.</p>
        )}
        {shown.length > 0 && (
          <table className="list selectable">
            <thead>
              <tr>
                <th>Pipeline</th>
                <th>Status</th>
                <th>Type</th>
                <th>Gestart</th>
                <th>Duur</th>
                <th>Run-ID</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={`${r.pipeline_id}/${r.id}`}
                  aria-selected={selected?.id === r.id && selected.pipeline_id === r.pipeline_id}
                  onClick={() => setSelected(r)}
                >
                  <td>
                    <button type="button" onClick={() => setSelected(r)}>
                      {nameOf(r.pipeline_id)}
                    </button>
                  </td>
                  <td>
                    <State state={r.state} />
                  </td>
                  <td>{r.trigger === "manual" ? "Handmatig" : "Gepland"}</td>
                  <td>{formatTime(r.start)}</td>
                  <td>{formatElapsed(r.start, r.end)}</td>
                  <td>
                    <code>{r.id}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {selected && (
        <div className="monitor-details">
          <div className="monitor-bar">
            <h3>{nameOf(selected.pipeline_id)}</h3>
            <Button size="small" onClick={() => props.onOpenPipeline(selected.pipeline_id)}>
              Pipeline openen
            </Button>
            <span className="spacer" />
            <Button
              size="small"
              appearance="subtle"
              aria-label="Details sluiten"
              icon={<DismissRegular />}
              onClick={() => setSelected(null)}
            />
          </div>
          <RunDetails
            key={`${selected.pipeline_id}/${selected.id}`}
            target={selected}
            airflowUrl={props.airflowUrl}
            onError={props.onError}
          />
        </div>
      )}
    </div>
  );
}
