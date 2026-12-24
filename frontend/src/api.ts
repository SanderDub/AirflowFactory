// Mirrors backend/airflowfactory/spec.py and catalog.py.

export type Condition = "success" | "failure" | "completion";
export type ParamValue = string | number | boolean | Record<string, string>;

export interface Activity {
  id: string;
  name: string;
  type: string;
  position: { x: number; y: number };
  params: Record<string, ParamValue>;
  retries: number;
  retry_delay_minutes: number;
  timeout_minutes: number | null;
}

export interface Dependency {
  source: string;
  target: string;
  condition: Condition;
}

export interface Settings {
  version: 1;
  id: string;
  description: string;
  schedule: string | null;
  timezone: string;
  start_date: string;
  catchup: boolean;
  max_active_runs: number;
  tags: string[];
  parameters: Record<string, string>;
}

export interface Pipeline extends Settings {
  activities: Activity[];
  dependencies: Dependency[];
}

export interface FieldDef {
  name: string;
  label: string;
  kind: "text" | "code" | "boolean" | "number" | "keyvalue" | "select" | "pipeline";
  required: boolean;
  default: ParamValue;
  help: string;
  language: "sql" | "python" | "text";
  options: string[];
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

export interface ValidationResult {
  issues: Issue[];
  code: string | null;
}

export interface PipelineSummary {
  id: string;
  published: boolean;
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

export const api = {
  activityTypes: () => request<ActivityType[]>("GET", "/activity-types"),
  list: () => request<PipelineSummary[]>("GET", "/pipelines"),
  get: (id: string) => request<Pipeline>("GET", `/pipelines/${id}`),
  save: (p: Pipeline) => request<Pipeline>("PUT", `/pipelines/${p.id}`, p),
  remove: (id: string) => request<void>("DELETE", `/pipelines/${id}`),
  validate: (p: Pipeline) => request<ValidationResult>("POST", "/validate", p),
  publish: (id: string) => request<ValidationResult>("POST", `/pipelines/${id}/publish`),
};
