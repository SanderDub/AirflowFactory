import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useState } from "react";
import { type ActivityType, api, type Pipeline, type PipelineSummary } from "./api";
import { Editor } from "./Editor";

const DISCARD = "Er zijn niet-opgeslagen wijzigingen. Toch doorgaan?";

function emptyPipeline(id: string): Pipeline {
  return {
    version: 1,
    id,
    description: "",
    schedule: null,
    timezone: "Europe/Amsterdam",
    start_date: new Date().toISOString().slice(0, 10),
    catchup: false,
    max_active_runs: 1,
    tags: [],
    parameters: {},
    activities: [],
    dependencies: [],
  };
}

export function App() {
  const [types, setTypes] = useState<ActivityType[]>([]);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [current, setCurrent] = useState<Pipeline | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");

  const attempt = useCallback(async (action: () => Promise<void>) => {
    try {
      setError("");
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const refresh = useCallback(
    () => attempt(async () => setPipelines(await api.list())),
    [attempt],
  );

  useEffect(() => {
    attempt(async () => setTypes(await api.activityTypes()));
    refresh();
  }, [attempt, refresh]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const open = (id: string) => {
    if (id === current?.id || (dirty && !confirm(DISCARD))) return;
    attempt(async () => setCurrent(await api.get(id)));
  };
  const create = () => {
    if (dirty && !confirm(DISCARD)) return;
    const id = prompt("Naam van de pipeline (kleine letters, cijfers en _):")
      ?.trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    if (!id) return;
    attempt(async () => {
      if (pipelines.some((p) => p.id === id)) throw new Error(`'${id}' bestaat al.`);
      setCurrent(await api.save(emptyPipeline(id)));
      await refresh();
    });
  };
  const remove = (id: string) => {
    if (!confirm(`Pipeline '${id}' en de gepubliceerde DAG verwijderen?`)) return;
    attempt(async () => {
      await api.remove(id);
      setCurrent(null);
      setDirty(false);
      await refresh();
    });
  };

  return (
    <div className="app">
      <nav>
        <h1>AirflowFactory</h1>
        <button type="button" className="primary" onClick={create}>
          + Nieuwe pipeline
        </button>
        {error && <div className="field-error">{error}</div>}
        <ul>
          {pipelines.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={p.id === current?.id}
                onClick={() => open(p.id)}
              >
                {p.id}
                {p.published && <span className="badge">live</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {current && types.length > 0 ? (
        <ReactFlowProvider key={current.id}>
          <Editor
            pipeline={current}
            types={types}
            pipelines={pipelines}
            onDirty={setDirty}
            onStored={refresh}
            onDelete={() => remove(current.id)}
          />
        </ReactFlowProvider>
      ) : (
        <div className="welcome">Open een pipeline of maak een nieuwe.</div>
      )}
    </div>
  );
}
