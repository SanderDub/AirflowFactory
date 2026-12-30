import {
  Button,
  Checkbox,
  Input,
  Radio,
  RadioGroup,
  Tab,
  TabList,
  Textarea,
  Tooltip,
} from "@fluentui/react-components";
import {
  ChevronDownRegular,
  ChevronRightRegular,
  ChevronUpRegular,
  EditRegular,
} from "@fluentui/react-icons";
import { type ReactNode, useContext, useEffect, useState } from "react";
import type { Issue, Settings } from "./api";
import { EditorContext } from "./ActivityNode";
import { DurationInput, FieldInput, IntegerInput, ParameterTable, Row } from "./fields";
import { type ActivityData, type ActivityNode, branchesOf } from "./graph";

const MIN_HEIGHT = 120;

export type OpenExpression = (value: string, apply: (value: string) => void) => void;

/** Resizable, collapsible pane with tabs, below the canvas. */
function Pane(props: {
  /** Opens this tab when it changes, for instance to show a new run. */
  show?: { tab: string; key: string };
  tabs: { id: string; label: string; errors: number; content: ReactNode }[];
}) {
  const [height, setHeight] = useState(() => Math.round(window.innerHeight * 0.4));
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 700);
  const [tab, setTab] = useState(props.tabs[0].id);
  const showKey = props.show?.key;
  const showTab = props.show?.tab;
  useEffect(() => {
    if (!showKey || !showTab) return;
    setTab(showTab);
    setCollapsed(false);
  }, [showKey, showTab]);
  const current = props.tabs.find((t) => t.id === tab) ?? props.tabs[0];
  const resize = (value: number) => {
    setCollapsed(false);
    setHeight(Math.min(window.innerHeight - 260, Math.max(MIN_HEIGHT, value)));
  };
  return (
    <div className="pane" style={{ height: collapsed ? 50 : height }}>
      <div
        className="resizer"
        role="separator"
        aria-label="Hoogte van het paneel"
        aria-orientation="horizontal"
        aria-valuenow={height}
        tabIndex={0}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) =>
          e.currentTarget.hasPointerCapture(e.pointerId) && resize(window.innerHeight - e.clientY)
        }
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") resize(height + 30);
          if (e.key === "ArrowDown") resize(height - 30);
        }}
      />
      <div className="pane-tabs">
        <TabList
          selectedValue={current.id}
          onTabSelect={(_, d) => {
            setTab(d.value as string);
            setCollapsed(false);
          }}
        >
          {props.tabs.map((t) => (
            <Tab key={t.id} value={t.id}>
              {t.label}
              {t.errors > 0 && (
                <sup className="tab-errors" title={`${t.errors} aandachtspunt(en)`}>
                  {t.errors}
                </sup>
              )}
            </Tab>
          ))}
        </TabList>
        <Tooltip content={collapsed ? "Uitvouwen" : "Samenvouwen"} relationship="label">
          <Button
            appearance="subtle"
            icon={collapsed ? <ChevronUpRegular /> : <ChevronDownRegular />}
            onClick={() => setCollapsed(!collapsed)}
          />
        </Tooltip>
      </div>
      {!collapsed && <div className="pane-content">{current.content}</div>}
    </div>
  );
}

const GENERAL_FIELDS = new Set(["name"]);

export function ActivityPane(props: {
  node: ActivityNode;
  issues: Issue[];
  pipelines: { id: string; name: string }[];
  onChange: (change: Partial<ActivityData>) => void;
  onDynamic: OpenExpression;
}) {
  const { node, onChange } = props;
  const { data } = node;
  const { types, contents, enter } = useContext(EditorContext);
  const [advanced, setAdvanced] = useState(false);
  const definition = types.get(data.type);
  const isContainer = Boolean(definition?.branches.length);
  const own = props.issues.filter((i) => i.activity_id === node.id);
  const error = (field: string) => own.find((i) => i.field === field)?.message;
  const inGeneral = (i: Issue) => !i.field || GENERAL_FIELDS.has(i.field);

  const general = (
    <>
      {own
        .filter((i) => !i.field)
        .map((i) => (
          <div key={i.message} className="field-error" role="alert">
            {i.message}
          </div>
        ))}
      <Row label="Naam" required error={error("name")}>
        <Input
          aria-label="Naam"
          value={data.name}
          maxLength={200}
          onChange={(_, d) => onChange({ name: d.value })}
        />
      </Row>
      <Row label="Beschrijving">
        <Textarea
          aria-label="Beschrijving"
          rows={3}
          resize="vertical"
          value={data.description}
          onChange={(_, d) => onChange({ description: d.value })}
        />
      </Row>
      <Row
        label="Activiteitstatus"
        info="Een gedeactiveerde activiteit wordt overgeslagen en telt als geslaagd."
      >
        <RadioGroup
          aria-label="Activiteitstatus"
          layout="horizontal"
          value={data.active ? "on" : "off"}
          onChange={(_, d) => onChange({ active: d.value === "on" })}
        >
          <Radio value="on" label="Geactiveerd" />
          <Radio value="off" label="Gedeactiveerd" />
        </RadioGroup>
      </Row>
      {!isContainer && (
        <>
          <Row label="Time-out" info="Maximale looptijd als d.uu:mm:ss. Leeg is geen limiet.">
            <DurationInput
              value={data.timeout_seconds}
              onChange={(timeout_seconds) => onChange({ timeout_seconds })}
            />
          </Row>
          <Row
            label="Nieuwe pogingen inschakelen"
            info="Probeer het opnieuw als de activiteit mislukt."
          >
            <Checkbox
              aria-label="Nieuwe pogingen inschakelen"
              checked={data.retries > 0}
              onChange={(_, d) => onChange({ retries: d.checked === true ? 1 : 0 })}
            />
          </Row>
          {data.retries > 0 && (
            <>
              <Row label="Aantal pogingen">
                <IntegerInput
                  label="Aantal pogingen"
                  min={1}
                  max={100}
                  value={data.retries}
                  onChange={(retries) => onChange({ retries })}
                />
              </Row>
              <Row label="Interval (sec)" info="Wachttijd tussen twee pogingen.">
                <IntegerInput
                  label="Interval (sec)"
                  min={0}
                  max={86400}
                  value={data.retry_delay_seconds}
                  onChange={(retry_delay_seconds) => onChange({ retry_delay_seconds })}
                />
              </Row>
            </>
          )}
        </>
      )}
    </>
  );

  const renderFields = (isAdvanced: boolean) =>
    definition?.fields
      .filter((f) => f.advanced === isAdvanced)
      .map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={data.params[field.name] ?? field.default}
          error={error(field.name)}
          pipelines={props.pipelines}
          onChange={(value) => onChange({ params: { ...data.params, [field.name]: value } })}
          onDynamic={props.onDynamic}
        />
      ));
  const settings = (
    <>
      <p className="hint">
        {definition?.description} Vereist <code>{definition?.provider}</code> in Airflow.
      </p>
      {renderFields(false)}
      {definition?.fields.some((f) => f.advanced) && (
        <>
          <Button
            appearance="transparent"
            className="expander"
            aria-expanded={advanced}
            icon={advanced ? <ChevronDownRegular /> : <ChevronRightRegular />}
            onClick={() => setAdvanced(!advanced)}
          >
            Geavanceerd
          </Button>
          {advanced && renderFields(true)}
        </>
      )}
    </>
  );

  const branches = branchesOf(definition, data.params).map(({ key, label }) => {
    const inside = contents({ id: node.id, branch: key });
    return (
      <Row key={key} label={label}>
        <Button icon={<EditRegular />} onClick={() => enter({ id: node.id, branch: key })}>
          {inside.length === 1 ? "1 activiteit" : `${inside.length} activiteiten`} bewerken
        </Button>
      </Row>
    );
  });

  return (
    <Pane
      tabs={[
        {
          id: "general",
          label: "Algemeen",
          errors: own.filter(inGeneral).length,
          content: general,
        },
        {
          id: "settings",
          label: "Instellingen",
          errors: own.filter((i) => !inGeneral(i)).length,
          content: settings,
        },
        ...(isContainer
          ? [{ id: "activities", label: "Activiteiten", errors: 0, content: branches }]
          : []),
      ]}
    />
  );
}

export function PipelinePane(props: {
  /** The run to show in the output tab. */
  output: ReactNode;
  runKey: string;
  settings: Settings;
  issues: Issue[];
  onChange: (change: Partial<Settings>) => void;
}) {
  const { settings, onChange } = props;
  const own = props.issues.filter((i) => !i.activity_id);
  const error = (field: string) => own.find((i) => i.field === field)?.message;
  const count = (...fields: string[]) =>
    own.filter((i) => i.field && fields.includes(i.field)).length;
  return (
    <Pane
      show={{ tab: "output", key: props.runKey }}
      tabs={[
        {
          id: "parameters",
          label: "Parameters",
          errors: count("parameters"),
          content: (
            <>
              <p className="hint">
                Waarden die je per run kunt aanpassen. Gebruik ze in activiteiten via "Dynamische
                inhoud toevoegen".
              </p>
              <ParameterTable
                label="Parameters"
                valueLabel="Standaardwaarde"
                items={settings.parameters}
                onChange={(parameters) => onChange({ parameters })}
              />
              {error("parameters") && <div className="field-error">{error("parameters")}</div>}
            </>
          ),
        },
        {
          id: "settings",
          label: "Instellingen",
          errors: count("tags", "max_active_runs"),
          content: (
            <>
              <Row
                label="DAG-ID"
                info="De vaste naam in Airflow. Hernoemen wijzigt alleen de weergavenaam."
              >
                <Input aria-label="DAG-ID" readOnly value={settings.id} />
              </Row>
              <Row label="Beschrijving">
                <Textarea
                  aria-label="Beschrijving"
                  rows={3}
                  value={settings.description}
                  onChange={(_, d) => onChange({ description: d.value })}
                />
              </Row>
              <Row
                label="Gelijktijdigheid"
                info="Hoeveel runs er tegelijk mogen lopen."
                error={error("max_active_runs")}
              >
                <IntegerInput
                  label="Gelijktijdigheid"
                  min={1}
                  max={1000}
                  value={settings.max_active_runs}
                  onChange={(max_active_runs) => onChange({ max_active_runs })}
                />
              </Row>
              <Row label="Tags" info="Gescheiden door komma's." error={error("tags")}>
                <Input
                  aria-label="Tags"
                  defaultValue={settings.tags.join(", ")}
                  onChange={(_, d) =>
                    onChange({
                      tags: [...new Set(d.value.split(",").map((t) => t.trim()))].filter(Boolean),
                    })
                  }
                />
              </Row>
            </>
          ),
        },
        { id: "output", label: "Uitvoer", errors: 0, content: props.output },
      ]}
    />
  );
}
