import type { Activity, Pipeline } from "./api";

const activity = (
  id: string,
  name: string,
  type: string,
  x: number,
  y: number,
  params: Activity["params"],
  extra: Partial<Activity> = {},
): Activity => ({
  id,
  name,
  type,
  description: "",
  active: true,
  position: { x, y },
  params,
  retries: 0,
  retry_delay_seconds: 30,
  timeout_seconds: 12 * 3600,
  ...extra,
});

export const SAMPLE: Pick<
  Pipeline,
  "description" | "schedule" | "parameters" | "tags" | "activities" | "dependencies"
> = {
  description: "Haalt dagelijks klantgegevens op, schoont ze op en ververst de rapportage.",
  schedule: "0 6 * * *",
  tags: ["voorbeeld"],
  parameters: [{ name: "dagen", type: "int", value: "7" }],
  activities: [
    activity(
      "s1", "Klanten ophalen", "notebook", 0, 144,
      {
        input: "/opt/airflow/notebooks/klanten_ophalen.ipynb",
        output: "/opt/airflow/notebooks/out/klanten_{{ ds }}.ipynb",
        parameters: [{ name: "dagen", type: "int", value: "{{ params.dagen }}" }],
        kernel: "",
      },
      { retries: 2 },
    ),
    activity("s2", "Klanten opschonen", "sql", 340, 72, {
      conn_id: "warehouse",
      sql: "DELETE FROM staging.klanten\nWHERE email IS NULL\n   OR geladen_op < DATE '{{ ds }}';",
      push_result: false,
    }),
    activity("s3", "Modellen bouwen", "dbt", 680, 72, {
      command: "build",
      project_dir: "/opt/airflow/dbt",
      select: "staging.klanten+",
      target: "",
    }),
    activity("s4", "Rapportage verversen", "pipeline", 1020, 72, {
      pipeline: "rapportage",
      wait: true,
      parameters: [],
    }),
    activity("s5", "Team waarschuwen", "http", 340, 216, {
      conn_id: "teamchat",
      method: "POST",
      endpoint: "/hooks/data",
      headers: [{ name: "Content-Type", type: "string", value: "application/json" }],
      body: '{"text": "Klanten ophalen is mislukt ({{ run_id }})"}',
    }),
  ],
  dependencies: [
    { source: "s1", target: "s2", condition: "success" },
    { source: "s2", target: "s3", condition: "success" },
    { source: "s3", target: "s4", condition: "success" },
    { source: "s1", target: "s5", condition: "failure" },
  ],
};
