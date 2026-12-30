// Mirrors backend/airflowfactory/spec.py and catalog.py.

export type Condition = "success" | "failure" | "completion";
/** A case of a Switch; `key` is the branch of its activities. */
export interface Case {
  key: string;
  value: string;
}

export type ParamValue = string | number | boolean | Parameter[] | Case[];

export interface Parameter {
  name: string;
  type: "string" | "int" | "float" | "bool" | "array" | "object";
  value: string;
}

/** The container an activity sits in, and which of its branches. */
export interface Parent {
  id: string;
  branch: string;
}

export interface Activity {
  id: string;
  name: string;
  type: string;
  description: string;
  active: boolean;
  parent: Parent | null;
  position: { x: number; y: number };
  params: Record<string, ParamValue>;
  retries: number;
  retry_delay_seconds: number;
  timeout_seconds: number | null;
}

export interface Dependency {
  source: string;
  target: string;
  condition: Condition;
}

export interface Settings {
  version: 1;
  id: string;
  name: string;
  description: string;
  schedule: string | null;
  timezone: string;
  start_date: string;
  end_date: string | null;
  catchup: boolean;
  max_active_runs: number;
  tags: string[];
  parameters: Parameter[];
}

export interface Pipeline extends Settings {
  activities: Activity[];
  dependencies: Dependency[];
}

export interface FieldDef {
  name: string;
  label: string;
  kind:
    | "text"
    | "code"
    | "boolean"
    | "number"
    | "parameters"
    | "headers"
    | "select"
    | "pipeline"
    | "connection"
    | "cases";
  required: boolean;
  default: ParamValue;
  help: string;
  language: "sql" | "python" | "text";
  options: string[];
  templated: boolean;
  advanced: boolean;
}

export interface ActivityType {
  type: string;
  label: string;
  category: string;
  icon: string;
  color: string;
  description: string;
  provider: string;
  fields: FieldDef[];
  /** Whether later activities can use a result of this one. */
  has_output: boolean;
  /** Only containers, such as ForEach, have branches. See `branchesOf` in graph.ts. */
  branches: { key: string; label: string }[];
}

export type TaskState =
  | "waiting"
  | "queued"
  | "running"
  | "retrying"
  | "success"
  | "failed"
  | "skipped";

export interface Run {
  id: string;
  pipeline_id: string;
  state: "queued" | "running" | "success" | "failed";
  trigger: "manual" | "scheduled";
  start: string | null;
  end: string | null;
  parameters: Record<string, unknown>;
}

export interface TaskRun {
  task_id: string;
  name: string;
  /** The ForEach iteration, or -1. */
  index: number;
  state: TaskState;
  start: string | null;
  end: string | null;
  log_task_id: string;
  attempt: number;
}

export interface StartOptions {
  parameters: Record<string, unknown>;
  /** Demo only: which activities fail, and which branch each If and Switch chooses, by activity id. */
  fail: string[];
  conditions: Record<string, string>;
}

/** What an activity received and returned. */
export interface TaskData {
  input: Record<string, unknown>;
  output: unknown;
  has_output: boolean;
  /** The output is left out. */
  too_large: boolean;
}

export interface Connection {
  id: string;
  type: string;
  description: string;
}

export interface Config {
  can_run: boolean;
  airflow_url: string | null;
}

export interface Issue {
  message: string;
  activity_id: string | null;
  field: string | null;
}

export interface CheckResult {
  issues: Issue[];
  task_ids: Record<string, string>;
  code: string | null;
}

export interface PipelineSummary {
  id: string;
  name: string;
  published: boolean;
}

export type RunRef = Pick<Run, "id" | "pipeline_id">;

export interface Client {
  /** Can pipelines be published to a DAGs folder? Not in the static demo. */
  canPublish: boolean;
  activityTypes(): Promise<ActivityType[]>;
  list(): Promise<PipelineSummary[]>;
  get(id: string): Promise<Pipeline>;
  save(pipeline: Pipeline): Promise<void>;
  remove(id: string): Promise<void>;
  check(pipeline: Pipeline): Promise<CheckResult>;
  publish(id: string): Promise<void>;
  config(): Promise<Config>;
  /** Null while Airflow has not read the published DAG yet; call again. */
  start(pipeline: Pipeline, taskIds: Record<string, string>, options: StartOptions): Promise<Run | null>;
  runs(): Promise<Run[]>;
  run(run: RunRef): Promise<Run>;
  tasks(run: RunRef): Promise<TaskRun[]>;
  log(run: RunRef, task: TaskRun): Promise<string>;
  data(run: RunRef, task: TaskRun): Promise<TaskData>;
  /** The connections in Airflow, without credentials. */
  connections(): Promise<Connection[]>;
  cancel(run: RunRef): Promise<void>;
  /** Runs the failed activities again, and everything after them. */
  retry(run: RunRef): Promise<void>;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail;
    // `detail` is a text, or a list of issues / FastAPI validation errors.
    const message = Array.isArray(detail)
      ? detail.map((d) => d.message ?? `${d.loc?.slice(1).join(".")}: ${d.msg}`).join(" ")
      : (detail ?? `Serverfout (${response.status})`);
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  const isJson = response.headers.get("Content-Type")?.includes("json");
  return (isJson ? response.json() : response.text()) as Promise<T>;
}

const runPath = (run: RunRef) => `/pipelines/${run.pipeline_id}/runs/${encodeURIComponent(run.id)}`;

export const serverClient: Client = {
  canPublish: true,
  activityTypes: () => request("GET", "/activity-types"),
  list: () => request("GET", "/pipelines"),
  get: (id) => request("GET", `/pipelines/${id}`),
  save: async (p) => void (await request("PUT", `/pipelines/${p.id}`, p)),
  remove: (id) => request("DELETE", `/pipelines/${id}`),
  check: (p) => request("POST", "/validate", p),
  publish: async (id) => void (await request("POST", `/pipelines/${id}/publish`)),
  config: () => request("GET", "/config"),
  start: async (pipeline, _taskIds, { parameters }) =>
    (await request<{ run: Run | null }>("POST", `/pipelines/${pipeline.id}/runs`, { parameters })).run,
  runs: () => request("GET", "/runs"),
  run: (run) => request("GET", runPath(run)),
  tasks: (run) => request("GET", `${runPath(run)}/tasks`),
  log: (run, task) => {
    const query = new URLSearchParams({
      task_id: task.log_task_id,
      index: String(task.index),
      attempt: String(task.attempt),
    });
    return request("GET", `${runPath(run)}/log?${query}`);
  },
  data: (run, task) => {
    const query = new URLSearchParams({ task_id: task.log_task_id, index: String(task.index) });
    return request("GET", `${runPath(run)}/data?${query}`);
  },
  connections: () => request("GET", "/connections"),
  cancel: (run) => request("POST", `${runPath(run)}/cancel`),
  retry: (run) => request("POST", `${runPath(run)}/retry`),
};
