// Mirrors backend/airflowfactory/spec.py and catalog.py.

export type Condition = "success" | "failure" | "completion";
export type ParamValue = string | number | boolean | Parameter[];

export interface Parameter {
  name: string;
  type: "string" | "int" | "float" | "bool";
  value: string;
}

export interface Activity {
  id: string;
  name: string;
  type: string;
  description: string;
  active: boolean;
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
  kind: "text" | "code" | "boolean" | "number" | "parameters" | "headers" | "select" | "pipeline";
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
  return response.status === 204 ? (undefined as T) : response.json();
}

export const serverClient: Client = {
  canPublish: true,
  activityTypes: () => request("GET", "/activity-types"),
  list: () => request("GET", "/pipelines"),
  get: (id) => request("GET", `/pipelines/${id}`),
  save: async (p) => void (await request("PUT", `/pipelines/${p.id}`, p)),
  remove: (id) => request("DELETE", `/pipelines/${id}`),
  check: (p) => request("POST", "/validate", p),
  publish: async (id) => void (await request("POST", `/pipelines/${id}/publish`)),
};
