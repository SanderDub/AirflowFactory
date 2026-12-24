import type { Edge } from "@xyflow/react";
import type { ActivityType, Condition, Issue, Settings } from "./api";
import { FieldInput, KeyValue, Row } from "./fields";
import { type ActivityData, type ActivityNode, CONDITIONS } from "./graph";

const integer = (text: string, fallback: number) => {
  const value = Number.parseInt(text, 10);
  return Number.isNaN(value) ? fallback : value;
};

export function ActivityProperties(props: {
  node: ActivityNode;
  definition?: ActivityType;
  issues: Issue[];
  pipelineIds: string[];
  onChange: (change: Partial<ActivityData>) => void;
}) {
  const { node, definition, onChange } = props;
  const { data } = node;
  const own = props.issues.filter((i) => i.activity_id === node.id);
  const error = (field: string) => own.find((i) => i.field === field)?.message;
  return (
    <div className="columns">
      <section>
        <h3>Algemeen</h3>
        <Row label="Naam" required error={error("name")} htmlFor="activity-name">
          <input
            id="activity-name"
            value={data.name}
            onChange={(e) =>
              onChange({ name: e.target.value.toLowerCase().replace(/[\s-]/g, "_") })
            }
          />
        </Row>
        <Row label="Nieuwe pogingen" htmlFor="activity-retries">
          <input
            id="activity-retries"
            type="number"
            min={0}
            max={100}
            value={data.retries}
            onChange={(e) =>
              onChange({ retries: Math.min(100, Math.max(0, integer(e.target.value, 0))) })
            }
          />
        </Row>
        {data.retries > 0 && (
          <Row label="Tussenpoos (minuten)" htmlFor="activity-delay">
            <input
              id="activity-delay"
              type="number"
              min={0}
              max={1440}
              value={data.retry_delay_minutes}
              onChange={(e) =>
                onChange({
                  retry_delay_minutes: Math.min(1440, Math.max(0, integer(e.target.value, 0))),
                })
              }
            />
          </Row>
        )}
        <Row label="Time-out (minuten)" help="Leeg = geen limiet" htmlFor="activity-timeout">
          <input
            id="activity-timeout"
            type="number"
            min={1}
            value={data.timeout_minutes ?? ""}
            onChange={(e) => {
              const value = integer(e.target.value, 0);
              onChange({ timeout_minutes: value >= 1 ? value : null });
            }}
          />
        </Row>
        {own
          .filter((i) => !i.field)
          .map((i) => (
            <div key={i.message} className="field-error">
              {i.message}
            </div>
          ))}
      </section>
      <section className="wide">
        <h3>{definition?.label ?? data.type}</h3>
        <p className="help">
          {definition?.description} {definition && <code>{definition.provider}</code>}
        </p>
        {definition?.fields.map((field) => (
          <FieldInput
            key={field.name}
            field={field}
            value={data.params[field.name] ?? field.default}
            error={error(field.name)}
            pipelineIds={props.pipelineIds}
            onChange={(value) => onChange({ params: { ...data.params, [field.name]: value } })}
          />
        ))}
      </section>
    </div>
  );
}

export function EdgeProperties(props: {
  edge: Edge;
  onChange: (condition: Condition) => void;
}) {
  return (
    <section>
      <h3>Verbinding</h3>
      <Row
        label="Voorwaarde"
        htmlFor="edge-condition"
        help="Alle verbindingen naar dezelfde activiteit moeten dezelfde voorwaarde hebben."
      >
        <select
          id="edge-condition"
          value={props.edge.sourceHandle ?? "success"}
          onChange={(e) => props.onChange(e.target.value as Condition)}
        >
          {Object.entries(CONDITIONS).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Row>
    </section>
  );
}

export function PipelineProperties(props: {
  settings: Settings;
  issues: Issue[];
  onChange: (change: Partial<Settings>) => void;
}) {
  const { settings, onChange } = props;
  const error = (field: string) =>
    props.issues.find((i) => !i.activity_id && i.field === field)?.message;
  return (
    <div className="columns">
      <section>
        <h3>Pipeline: {settings.id}</h3>
        <Row label="Omschrijving" htmlFor="p-description">
          <input
            id="p-description"
            value={settings.description}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </Row>
        <Row label="Tags" help="Gescheiden door komma's" error={error("tags")} htmlFor="p-tags">
          <input
            id="p-tags"
            key={settings.id}
            defaultValue={settings.tags.join(", ")}
            onChange={(e) =>
              onChange({
                tags: [...new Set(e.target.value.split(",").map((t) => t.trim()))].filter(Boolean),
              })
            }
          />
        </Row>
        <Row
          label="Parameters"
          error={error("parameters")}
          help="Gebruik ze als {{ params.naam }}"
        >
          <KeyValue
            key={settings.id}
            label="Parameters"
            value={settings.parameters}
            onChange={(parameters) => onChange({ parameters })}
          />
        </Row>
      </section>
      <section>
        <h3>Planning</h3>
        <Row
          label="Schema"
          error={error("schedule")}
          help="Cron (0 6 * * *) of @daily. Leeg = alleen handmatig"
          htmlFor="p-schedule"
        >
          <input
            id="p-schedule"
            value={settings.schedule ?? ""}
            onChange={(e) => onChange({ schedule: e.target.value || null })}
          />
        </Row>
        <Row label="Tijdzone" error={error("timezone")} htmlFor="p-timezone">
          <input
            id="p-timezone"
            value={settings.timezone}
            onChange={(e) => onChange({ timezone: e.target.value })}
          />
        </Row>
        <Row label="Startdatum" htmlFor="p-start">
          <input
            id="p-start"
            type="date"
            value={settings.start_date}
            onChange={(e) => e.target.value && onChange({ start_date: e.target.value })}
          />
        </Row>
        <Row
          label="Inhalen (catchup)"
          help="Voert gemiste runs sinds de startdatum alsnog uit"
          htmlFor="p-catchup"
        >
          <input
            id="p-catchup"
            type="checkbox"
            checked={settings.catchup}
            onChange={(e) => onChange({ catchup: e.target.checked })}
          />
        </Row>
        <Row
          label="Gelijktijdige runs"
          error={error("max_active_runs")}
          htmlFor="p-runs"
        >
          <input
            id="p-runs"
            type="number"
            min={1}
            max={1000}
            value={settings.max_active_runs}
            onChange={(e) =>
              onChange({
                max_active_runs: Math.min(1000, Math.max(1, integer(e.target.value, 1))),
              })
            }
          />
        </Row>
      </section>
    </div>
  );
}
