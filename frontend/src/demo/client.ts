// Client for the static demo: pipelines live in localStorage and the real
// Python generator runs in the browser (see worker.ts).

import * as simulation from "./simulation";
import type { CheckResult, Client, Pipeline } from "../api";

const PREFIX = "airflowfactory:";
const base = new URL(import.meta.env.BASE_URL, location.href);

let worker: Worker | undefined;
let sequence = 0;
const waiting = new Map<
  number,
  { resolve: (result: CheckResult) => void; reject: (error: Error) => void }
>();

function engine(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.postMessage({ base: new URL("engine/", base).href });
  worker.onmessage = ({ data }) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(JSON.parse(data.result));
  };
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(new Error("De DAG-generator is gestopt."));
    waiting.clear();
    worker = undefined;
  };
  return worker;
}

function read(id: string): Pipeline {
  const stored = localStorage.getItem(PREFIX + id);
  if (!stored) throw new Error("Pipeline niet gevonden.");
  return JSON.parse(stored);
}

export const demoClient: Client = {
  canPublish: false,
  activityTypes: async () => {
    engine(); // start loading in the background, while the user looks around
    return (await fetch(new URL("engine/catalog.json", base))).json();
  },
  list: async () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => read(key.slice(PREFIX.length)))
      .map(({ id, name }) => ({ id, name: name || id, published: false }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  get: async (id) => read(id),
  save: async (pipeline) =>
    localStorage.setItem(PREFIX + pipeline.id, JSON.stringify(pipeline)),
  remove: async (id) => {
    localStorage.removeItem(PREFIX + id);
    simulation.forget(id);
  },
  check: (pipeline) =>
    new Promise((resolve, reject) => {
      sequence += 1;
      waiting.set(sequence, { resolve, reject });
      engine().postMessage({ id: sequence, pipeline: JSON.stringify(pipeline) });
    }),
  config: async () => ({ can_run: true, airflow_url: null }),
  start: async (pipeline, taskIds, options) => simulation.start(pipeline, taskIds, options),
  runs: async () => simulation.runs(),
  run: async (run) => simulation.run(run),
  tasks: async (run) => simulation.tasks(run),
  log: async (run, task) => simulation.log(run, task),
  data: async (run, task) => simulation.data(run, task),
  connections: async () => [
    { id: "teamchat", type: "http", description: "Voorbeeld: berichten naar het team" },
    { id: "warehouse", type: "postgres", description: "Voorbeeld: datawarehouse" },
  ],
  cancel: async (run) => simulation.cancel(run),
  retry: async (run) => simulation.retry(run),
  publish: async () => {
    throw new Error("Publiceren kan niet in de demo.");
  },
};
