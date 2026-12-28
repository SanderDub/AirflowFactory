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
  parent: null,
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
  description: "Haalt dagelijks klantgegevens op, laadt ze per land en ververst de rapportage.",
  schedule: "0 6 * * *",
  tags: ["voorbeeld"],
  parameters: [{ name: "dagen", type: "int", value: "7" }],
  activities: [
    activity(
      "s1", "Klanten ophalen", "notebook", 0, 100,
      {
        input: "/opt/airflow/notebooks/klanten_ophalen.ipynb",
        output: "/opt/airflow/notebooks/out/klanten_{{ ds }}.ipynb",
        parameters: [{ name: "dagen", type: "int", value: "{{ params.dagen }}" }],
        kernel: "",
      },
      { retries: 2 },
    ),
    activity("s0", "Landen opzoeken", "lookup", 0, -60, {
      conn_id: "warehouse",
      sql: "SELECT code, naam FROM config.landen\nWHERE actief;",
      first_row: false,
    }),
    activity("s2", "Per land laden", "foreach", 340, 0, {
      items: "{{ ti.xcom_pull(task_ids='landen_opzoeken') }}",
      sequential: false,
      batch_count: 20,
    }),
    activity(
      "s2a", "Land opschonen", "sql", 0, 0,
      {
        conn_id: "warehouse",
        sql: "DELETE FROM staging.klanten\nWHERE land = '{{ item['code'] }}'\n  AND email IS NULL;",
        push_result: false,
      },
      { parent: { id: "s2", branch: "body" } },
    ),
    activity(
      "s2b", "Land samenvoegen", "sql", 340, 0,
      {
        conn_id: "warehouse",
        sql: "INSERT INTO mart.klanten\nSELECT * FROM staging.klanten\nWHERE land = '{{ item['code'] }}';",
        push_result: false,
      },
      { parent: { id: "s2", branch: "body" } },
    ),
    activity("s3", "Volledige verversing?", "if", 680, 0, {
      expression: "{{ params.dagen > 30 }}",
    }),
    activity(
      "s3a", "Alles opnieuw bouwen", "dbt", 0, 0,
      { command: "build", project_dir: "/opt/airflow/dbt", select: "", target: "" },
      { parent: { id: "s3", branch: "true" } },
    ),
    activity(
      "s3b", "Klantmodellen bouwen", "dbt", 0, 0,
      { command: "build", project_dir: "/opt/airflow/dbt", select: "staging.klanten+", target: "" },
      { parent: { id: "s3", branch: "false" } },
    ),
    activity("s4", "Rapportage verversen", "pipeline", 1020, 0, {
      pipeline: "rapportage",
      wait: true,
      parameters: [],
    }),
    activity("s5", "Team waarschuwen", "http", 340, 210, {
      conn_id: "teamchat",
      method: "POST",
      endpoint: "/hooks/data",
      headers: [{ name: "Content-Type", type: "string", value: "application/json" }],
      body: '{"text": "Klanten ophalen is mislukt ({{ run_id }})"}',
    }),
  ],
  dependencies: [
    { source: "s0", target: "s2", condition: "success" },
    { source: "s1", target: "s2", condition: "success" },
    { source: "s2a", target: "s2b", condition: "success" },
    { source: "s2", target: "s3", condition: "success" },
    { source: "s3", target: "s4", condition: "success" },
    { source: "s1", target: "s5", condition: "failure" },
  ],
};
