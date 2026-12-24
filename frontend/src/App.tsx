import { FluentProvider, Spinner } from "@fluentui/react-components";
import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useState } from "react";
import type { ActivityType, Config, Pipeline, PipelineSummary } from "./api";
import { client } from "./client";
import { NameDialog } from "./dialogs";
import { Editor } from "./Editor";
import { theme } from "./theme";

/** A DAG id derived from the name, with a number if it is taken. */
function freeId(name: string, taken: PipelineSummary[]): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = /^[a-z]/.test(slug) ? slug : `pipeline_${slug}`;
  let id = base;
  for (let number = 2; taken.some((p) => p.id === id); number += 1) id = `${base}_${number}`;
  return id;
}

function emptyPipeline(name: string, taken: PipelineSummary[]): Pipeline {
  return {
    version: 1,
    id: freeId(name, taken),
    name,
    description: "",
    schedule: null,
    timezone: "Europe/Amsterdam",
    start_date: new Date().toISOString().slice(0, 10),
    end_date: null,
    catchup: false,
    max_active_runs: 1,
    tags: [],
    parameters: [],
    activities: [],
    dependencies: [],
  };
}

export function App() {
  const [types, setTypes] = useState<ActivityType[]>([]);
  const [config, setConfig] = useState<Config | null>(null);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  // `opened` counts up, so that every opening starts with a fresh editor.
  const [current, setCurrent] = useState({ opened: 0, isNew: true, pipeline: null as Pipeline | null });
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState("");

  const show = useCallback(
    (pipeline: Pipeline, isNew: boolean) =>
      setCurrent((c) => ({ opened: c.opened + 1, isNew, pipeline })),
    [],
  );
  const refresh = useCallback(async () => {
    const list = await client.list();
    setPipelines(list);
    return list;
  }, []);
  const start = useCallback(async () => {
    const list = await refresh();
    if (list.length) show(await client.get(list[0].id), false);
    else show(emptyPipeline("Pipeline1", list), true);
  }, [refresh, show]);
  const attempt = useCallback((action: () => Promise<void>) => {
    action().catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    attempt(async () => {
      setTypes(await client.activityTypes());
      setConfig(await client.config());
      await start();
    });
  }, [attempt, start]);

  return (
    // No className here: Fluent copies it to every portal.
    <FluentProvider theme={theme} style={{ height: "100%" }}>
      <div className="app">
      {error && (
        <div className="field-error" role="alert">
          {error}
        </div>
      )}
      {current.pipeline && config && types.length > 0 ? (
        <ReactFlowProvider key={current.opened}>
          <Editor
            pipeline={current.pipeline}
            isNew={current.isNew}
            types={types}
            config={config}
            pipelines={pipelines}
            onStored={async () => void (await refresh())}
            onOpen={(id) => attempt(async () => show(await client.get(id), false))}
            onNew={() => setNaming(true)}
            onImport={(p) => show({ ...p, id: freeId(p.id, pipelines) }, true)}
            onDelete={(id) =>
              attempt(async () => {
                await client.remove(id);
                await start();
              })
            }
          />
        </ReactFlowProvider>
      ) : (
        !error && <Spinner className="loading" label="Laden…" />
      )}
      {naming && (
        <NameDialog
          title="Nieuwe pipeline"
          action="Maken"
          initial={`Pipeline${pipelines.length + 1}`}
          onClose={() => setNaming(false)}
          onSubmit={(name) => {
            setNaming(false);
            show(emptyPipeline(name, pipelines), true);
          }}
        />
      )}
      </div>
    </FluentProvider>
  );
}
