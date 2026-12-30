// The side panels that slide in from the right.

import {
  Button,
  Checkbox,
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
  DrawerHeaderTitle,
  Dropdown,
  Field,
  Input,
  Label,
  Option,
  Radio,
  RadioGroup,
  Textarea,
} from "@fluentui/react-components";
import {
  ArrowDownloadRegular,
  CheckmarkCircleFilled,
  CopyRegular,
  DismissRegular,
  ErrorCircleFilled,
} from "@fluentui/react-icons";
import CodeMirror from "@uiw/react-codemirror";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { CheckResult, RunRef, Settings } from "./api";
import { LANGUAGES } from "./fields";
import type { ActivityNode } from "./graph";
import { useSamples, ValueTree } from "./values";

function Panel(props: {
  title: string;
  size?: "medium" | "large";
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Drawer
      type="overlay"
      position="end"
      size={props.size ?? "medium"}
      open
      onOpenChange={(_, d) => !d.open && props.onClose()}
    >
      <DrawerHeader>
        <DrawerHeaderTitle
          action={
            <Button
              appearance="subtle"
              aria-label="Sluiten"
              icon={<DismissRegular />}
              onClick={props.onClose}
            />
          }
        >
          {props.title}
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody className="panel-body">{props.children}</DrawerBody>
      {props.footer && <DrawerFooter>{props.footer}</DrawerFooter>}
    </Drawer>
  );
}

export function ValidationPanel(props: {
  result: CheckResult;
  nodes: ActivityNode[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const { issues } = props.result;
  return (
    <Panel title="Uitvoer van pipelinevalidatie" onClose={props.onClose}>
      {issues.length === 0 ? (
        <p className="validation-ok">
          <CheckmarkCircleFilled /> De pipeline is gevalideerd. Er zijn geen fouten gevonden.
        </p>
      ) : (
        <ul className="issues">
          {issues.map((issue, index) => {
            const node = props.nodes.find((n) => n.id === issue.activity_id);
            return (
              <li key={index}>
                <ErrorCircleFilled />
                <div>
                  {node && (
                    <Button
                      appearance="transparent"
                      size="small"
                      onClick={() => props.onSelect(node.id)}
                    >
                      {node.data.name || "(geen naam)"}
                    </Button>
                  )}
                  <div>{issue.message}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function CodePanel(props: {
  fileName: string;
  result: CheckResult;
  onDownload: () => void;
  onClose: () => void;
}) {
  const { code, issues } = props.result;
  const [copied, setCopied] = useState(false);
  return (
    <Panel
      title={props.fileName}
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button
            appearance="primary"
            icon={<ArrowDownloadRegular />}
            disabled={!code}
            onClick={props.onDownload}
          >
            DAG downloaden
          </Button>
          <Button
            icon={<CopyRegular />}
            disabled={!code}
            onClick={async () => {
              await navigator.clipboard.writeText(code!);
              setCopied(true);
            }}
          >
            {copied ? "Gekopieerd" : "Kopiëren"}
          </Button>
        </>
      }
    >
      {code ? (
        <CodeMirror value={code} extensions={LANGUAGES.python} readOnly />
      ) : (
        <p>De code verschijnt zodra alle fouten zijn opgelost ({issues.length}). Kies Valideren voor de lijst.</p>
      )}
    </Panel>
  );
}

/** The expression builder behind "Dynamische inhoud toevoegen". */
export function ExpressionPanel(props: {
  value: string;
  pipelineId: string;
  /** The run on screen, preferred for example values. */
  run: RunRef | null;
  parameters: string[];
  /** `sameItem`: runs in the same ForEach, so use the output for the current item. */
  upstream: { name: string; taskId: string; sameItem: boolean }[];
  /** In the condition of a Filter, `item` is the item being judged. */
  isFilter: boolean;
  /** Task id of the ForEach around the activity. */
  loop: string | null;
  onApply: (value: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(props.value);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const end = area.current?.value.length ?? 0;
    area.current?.setSelectionRange(end, end); // insert after the existing text by default
  }, []);
  const insert = (expression: string) => {
    const start = area.current?.selectionStart ?? text.length;
    const end = area.current?.selectionEnd ?? text.length;
    const snippet = `{{ ${expression} }}`;
    setText(text.slice(0, start) + snippet + text.slice(end));
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };
  const { samples, loading } = useSamples(props.pipelineId, props.run, [
    ...props.upstream.map((u) => u.taskId),
    ...(props.loop ? [props.loop] : []),
  ]);
  const items = props.loop && samples.get(props.loop);
  const item = Array.isArray(items) ? items[0] : undefined;
  const groups: { title: string; empty?: string; items: [string, string][] }[] = [
    {
      title: "Parameters",
      empty: "Deze pipeline heeft nog geen parameters.",
      items: props.parameters.map((name) => [
        name,
        /^[A-Za-z_]\w*$/.test(name) ? `params.${name}` : `params[${JSON.stringify(name)}]`,
      ]),
    },
    {
      title: "Systeemvariabelen",
      items: [
        ["Datum van de run (JJJJ-MM-DD)", "ds"],
        ["Tijdstip van de run", "ts"],
        ["Run-ID", "run_id"],
        ["DAG-ID", "dag.dag_id"],
        ["Begin van het data-interval", "data_interval_start"],
        ["Einde van het data-interval", "data_interval_end"],
      ],
    },
  ];
  return (
    <Panel
      title="Expressiebouwer"
      onClose={props.onClose}
      footer={
        <>
          <Button appearance="primary" onClick={() => props.onApply(text)}>
            OK
          </Button>
          <Button onClick={props.onClose}>Annuleren</Button>
        </>
      }
    >
      <Field label="Waarde" hint="Airflow vult alles tussen {{ en }} in tijdens de run.">
        <Textarea
          ref={area}
          rows={5}
          className="expression"
          value={text}
          onChange={(_, d) => setText(d.value)}
        />
      </Field>
      {props.isFilter && (
        <section>
          <h3>Filter</h3>
          <ValueTree
            label="Item uit de lijst (alleen in Voorwaarde)"
            value={undefined}
            expression="item"
            onPick={insert}
          />
        </section>
      )}
      {props.loop && (
        <section>
          <h3>ForEach</h3>
          <ValueTree
            key={String(item !== undefined)}
            open
            label="Huidig item"
            value={item}
            expression="item"
            onPick={insert}
          />
        </section>
      )}
      <section>
        <h3>Uitvoer van eerdere activiteiten</h3>
        {props.upstream.length === 0 && (
          <p className="hint">Verbind eerst een voorgaande activiteit die iets doorgeeft.</p>
        )}
        {props.upstream.map((u) => (
          <ValueTree
            key={`${u.taskId}:${samples.has(u.taskId)}`}
            open
            label={u.name}
            value={samples.get(u.taskId)}
            expression={`ti.xcom_pull(task_ids='${u.taskId}'${u.sameItem ? ", map_indexes=ti.map_index" : ""})`}
            onPick={insert}
          />
        ))}
        {!loading && props.upstream.some((u) => !samples.has(u.taskId)) && (
          <p className="hint">
            Voer de pipeline een keer uit om hier ook de velden te kunnen kiezen.
          </p>
        )}
      </section>
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.items.length === 0 && <p className="hint">{group.empty}</p>}
          {group.items.map(([label, expression]) => (
            <button
              type="button"
              key={expression}
              className="expression-item"
              onClick={() => insert(expression)}
            >
              <span>{label}</span>
              <code>{expression}</code>
            </button>
          ))}
        </section>
      ))}
    </Panel>
  );
}

const REPEAT = {
  minute: "Per minuut",
  hour: "Per uur",
  day: "Dagelijks",
  week: "Wekelijks",
  month: "Maandelijks",
  cron: "Aangepast (cron)",
};
type Repeat = keyof typeof REPEAT;
const WEEKDAYS = ["zo", "ma", "di", "wo", "do", "vr", "za"];

interface Plan {
  repeat: Repeat;
  interval: string;
  time: string;
  days: string[];
  monthDay: string;
  cron: string;
}

/** Reads a cron expression back into the form; anything unusual becomes "custom". */
function toPlan(cron: string | null): Plan {
  const plan: Plan = {
    repeat: "day", interval: "15", time: "06:00", days: ["1"], monthDay: "1", cron: cron ?? "0 6 * * *",
  };
  if (!cron) return plan;
  let match = /^\*\/(5|10|15|20|30) \* \* \* \*$/.exec(cron);
  if (match) return { ...plan, repeat: "minute", interval: match[1] };
  match = /^0 \*\/(1|2|3|4|6|8|12) \* \* \*$/.exec(cron);
  if (match) return { ...plan, repeat: "hour", interval: match[1] };
  match = /^([0-5]?\d) (1?\d|2[0-3]) (\*|[12]?\d|3[01]) \* (\*|[0-6](?:,[0-6])*)$/.exec(cron);
  if (match) {
    const [, minute, hour, monthDay, days] = match;
    const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
    if (monthDay === "*" && days === "*") return { ...plan, repeat: "day", time };
    if (monthDay === "*") return { ...plan, repeat: "week", time, days: days.split(",") };
    if (days === "*") return { ...plan, repeat: "month", time, monthDay };
  }
  return { ...plan, repeat: "cron" };
}

function toCron(plan: Plan): string {
  const [hour, minute] = plan.time.split(":").map(Number);
  switch (plan.repeat) {
    case "minute":
      return `*/${plan.interval} * * * *`;
    case "hour":
      return `0 */${plan.interval} * * *`;
    case "day":
      return `${minute} ${hour} * * *`;
    case "week":
      return `${minute} ${hour} * * ${[...plan.days].sort().join(",")}`;
    case "month":
      return `${minute} ${hour} ${plan.monthDay} * *`;
    case "cron":
      return plan.cron.trim();
  }
}

const TIMEZONES = [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])];

export function SchedulePanel(props: {
  settings: Settings;
  onApply: (change: Partial<Settings>) => void;
  onClose: () => void;
}) {
  const { settings } = props;
  const [enabled, setEnabled] = useState(settings.schedule !== null);
  const [plan, setPlan] = useState(() => toPlan(settings.schedule));
  const [start, setStart] = useState(settings.start_date);
  const [end, setEnd] = useState(settings.end_date ?? "");
  const [timezone, setTimezone] = useState(settings.timezone);
  const [catchup, setCatchup] = useState(settings.catchup);
  const change = (part: Partial<Plan>) => setPlan((current) => ({ ...current, ...part }));
  const { repeat } = plan;
  const intervals = repeat === "minute" ? ["5", "10", "15", "20", "30"] : ["1", "2", "3", "4", "6", "8", "12"];
  const problem =
    enabled &&
    ((repeat === "week" && plan.days.length === 0 && "Kies minstens één dag.") ||
      (["day", "week", "month"].includes(repeat) && !plan.time && "Vul een tijd in.") ||
      (repeat === "cron" && !plan.cron.trim() && "Vul een cron-expressie in.") ||
      (!start && "Vul een startdatum in.") ||
      (end && end < start && "De einddatum ligt voor de startdatum."));
  return (
    <Panel
      title="Planning"
      onClose={props.onClose}
      footer={
        <>
          <Button
            appearance="primary"
            disabled={Boolean(problem)}
            onClick={() =>
              props.onApply(
                enabled
                  ? { schedule: toCron(plan), start_date: start, end_date: end || null, timezone, catchup }
                  : { schedule: null },
              )
            }
          >
            Toepassen
          </Button>
          <Button onClick={props.onClose}>Annuleren</Button>
        </>
      }
    >
      <Field label="Geplande uitvoering">
        <RadioGroup
          layout="horizontal"
          value={enabled ? "on" : "off"}
          onChange={(_, d) => setEnabled(d.value === "on")}
        >
          <Radio value="on" label="Aan" />
          <Radio value="off" label="Uit (alleen handmatig)" />
        </RadioGroup>
      </Field>
      {enabled && (
        <>
          <Field label="Herhalen">
            <Dropdown
              value={REPEAT[repeat]}
              selectedOptions={[repeat]}
              onOptionSelect={(_, d) => {
                const next = d.optionValue as Repeat;
                change({
                  repeat: next,
                  interval: next === "minute" ? "15" : "1",
                  cron: repeat === "cron" ? plan.cron : toCron(plan),
                });
              }}
            >
              {Object.entries(REPEAT).map(([value, label]) => (
                <Option key={value} value={value}>
                  {label}
                </Option>
              ))}
            </Dropdown>
          </Field>
          {(repeat === "minute" || repeat === "hour") && (
            <Field label={repeat === "minute" ? "Interval (minuten)" : "Interval (uren)"}>
              <Dropdown
                value={plan.interval}
                selectedOptions={[plan.interval]}
                onOptionSelect={(_, d) => change({ interval: d.optionValue! })}
              >
                {intervals.map((i) => (
                  <Option key={i}>{i}</Option>
                ))}
              </Dropdown>
            </Field>
          )}
          {repeat === "week" && (
            // Not a Field: that would give all checkboxes the same id.
            <div role="group" aria-labelledby="schedule-days">
              <Label id="schedule-days">Dagen</Label>
              <div>
                {["1", "2", "3", "4", "5", "6", "0"].map((day) => (
                  <Checkbox
                    key={day}
                    label={WEEKDAYS[Number(day)]}
                    checked={plan.days.includes(day)}
                    onChange={(_, d) =>
                      change({
                        days: d.checked
                          ? [...plan.days, day]
                          : plan.days.filter((other) => other !== day),
                      })
                    }
                  />
                ))}
              </div>
            </div>
          )}
          {repeat === "month" && (
            <Field label="Dag van de maand" hint="In kortere maanden vervalt de run op dag 29 t/m 31.">
              <Dropdown
                value={plan.monthDay}
                selectedOptions={[plan.monthDay]}
                onOptionSelect={(_, d) => change({ monthDay: d.optionValue! })}
              >
                {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((day) => (
                  <Option key={day}>{day}</Option>
                ))}
              </Dropdown>
            </Field>
          )}
          {(repeat === "day" || repeat === "week" || repeat === "month") && (
            <Field label="Tijd">
              <Input type="time" value={plan.time} onChange={(_, d) => change({ time: d.value })} />
            </Field>
          )}
          {repeat === "cron" && (
            <Field label="Cron-expressie" hint="Minuut, uur, dag, maand, weekdag. @daily mag ook.">
              <Input value={plan.cron} onChange={(_, d) => change({ cron: d.value })} />
            </Field>
          )}
          <div className="side-by-side">
            <Field label="Startdatum">
              <Input type="date" value={start} onChange={(_, d) => setStart(d.value)} />
            </Field>
            <Field label="Einddatum (optioneel)">
              <Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} />
            </Field>
          </div>
          <Field label="Tijdzone">
            <select
              className="native-select"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {!TIMEZONES.includes(timezone) && <option>{timezone}</option>}
              {TIMEZONES.map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </Field>
          <Checkbox
            label="Gemiste runs sinds de startdatum alsnog uitvoeren (catchup)"
            checked={catchup}
            onChange={(_, d) => setCatchup(d.checked === true)}
          />
          {problem && <div className="field-error">{problem}</div>}
        </>
      )}
    </Panel>
  );
}
