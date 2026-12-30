import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import {
  Button,
  Checkbox,
  Combobox,
  Dropdown,
  Input,
  InfoLabel,
  Link,
  Option,
  Tooltip,
} from "@fluentui/react-components";
import { AddRegular, ArrowClockwiseRegular, DeleteRegular } from "@fluentui/react-icons";
import CodeMirror from "@uiw/react-codemirror";
import { type FocusEvent, type ReactElement, type ReactNode, useEffect, useState } from "react";
import type { Case, Connection, FieldDef, Parameter, ParamValue } from "./api";
import { client } from "./client";

export const LANGUAGES = { python: [python()], sql: [sql()], text: [] };

/** Label on the left, control on the right. `control` receives the label's accessible name. */
export function Row(props: {
  label: string;
  required?: boolean;
  info?: string;
  error?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`row ${props.wide ? "wide" : ""}`}>
      <InfoLabel info={props.info} required={props.required}>
        {props.label}
      </InfoLabel>
      <div className="control">
        {props.children}
        {props.error && (
          <div className="field-error" role="alert">
            {props.error}
          </div>
        )}
      </div>
    </div>
  );
}

const EXAMPLES: Partial<Record<Parameter["type"], string>> = {
  bool: "true of false",
  array: '["nl", "be"]',
  object: '{"land": "nl"}',
};

const TYPES: Record<Parameter["type"], string> = {
  string: "String",
  int: "Int",
  float: "Float",
  bool: "Bool",
  array: "Array",
  object: "Object",
};

export function ParameterTable(props: {
  label: string;
  typed?: boolean;
  valueLabel?: string;
  items: Parameter[];
  onChange: (items: Parameter[]) => void;
  onDynamic?: (value: string, apply: (value: string) => void) => void;
}) {
  const { items, onChange, typed = true } = props;
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [focused, setFocused] = useState<number | null>(null);
  const edit = (index: number, change: Partial<Parameter>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...change } : item)));
  return (
    <div className="parameters">
      <div>
        <Button
          appearance="subtle"
          icon={<AddRegular />}
          onClick={() => onChange([...items, { name: "", type: "string", value: "" }])}
        >
          Nieuw
        </Button>
        <Button
          appearance="subtle"
          icon={<DeleteRegular />}
          disabled={checked.size === 0}
          onClick={() => {
            onChange(items.filter((_, i) => !checked.has(i)));
            setChecked(new Set());
          }}
        >
          Verwijderen
        </Button>
      </div>
      {items.length > 0 && (
        <table aria-label={props.label}>
          <thead>
            <tr>
              <th>
                <Checkbox
                  aria-label="Alles selecteren"
                  checked={checked.size === items.length ? true : checked.size ? "mixed" : false}
                  onChange={(_, d) =>
                    setChecked(new Set(d.checked === true ? items.keys() : []))
                  }
                />
              </th>
              <th>Naam</th>
              {typed && <th>Type</th>}
              <th>{props.valueLabel ?? "Waarde"}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={index}>
                <td>
                  <Checkbox
                    aria-label={`Rij ${index + 1} selecteren`}
                    checked={checked.has(index)}
                    onChange={() => {
                      const next = new Set(checked);
                      if (!next.delete(index)) next.add(index);
                      setChecked(next);
                    }}
                  />
                </td>
                <td>
                  <Input
                    aria-label={`Naam ${index + 1}`}
                    value={item.name}
                    onChange={(_, d) => edit(index, { name: d.value })}
                  />
                </td>
                {typed && (
                  <td>
                    <Dropdown
                      aria-label={`Type ${index + 1}`}
                      style={{ minWidth: 110 }}
                      value={TYPES[item.type]}
                      selectedOptions={[item.type]}
                      onOptionSelect={(_, d) =>
                        edit(index, { type: d.optionValue as Parameter["type"] })
                      }
                    >
                      {Object.entries(TYPES).map(([value, label]) => (
                        <Option key={value} value={value}>
                          {label}
                        </Option>
                      ))}
                    </Dropdown>
                  </td>
                )}
                <td onFocus={() => setFocused(index)} onBlur={(e) => onLeave(e, () => setFocused((f) => (f === index ? null : f)))}>
                  <Input
                    aria-label={`${props.valueLabel ?? "Waarde"} ${index + 1}`}
                    placeholder={EXAMPLES[item.type]}
                    value={item.value}
                    onChange={(_, d) => edit(index, { value: d.value })}
                  />
                  {props.onDynamic && focused === index && (
                    <DynamicLink
                      onClick={() =>
                        props.onDynamic!(item.value, (value) => edit(index, { value }))
                      }
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

let pressed = false;
addEventListener("pointerdown", () => (pressed = true), true);
for (const type of ["pointerup", "pointercancel"])
  addEventListener(type, () => (pressed = false), true);

/**
 * Calls `hide` once the focus has left the element of the handler. While the
 * mouse button is down it waits: hiding something then would move the page
 * under the pointer, and the click would miss its target.
 */
function onLeave(e: FocusEvent, hide: () => void) {
  const element = e.currentTarget;
  if (element.contains(e.relatedTarget)) return;
  const check = () => {
    if (pressed) setTimeout(check, 50);
    else if (!element.contains(document.activeElement)) hide();
  };
  setTimeout(check);
}

function DynamicLink({ onClick }: { onClick: () => void }) {
  return (
    <div>
      {/* Keep the focus in the field, or this link would vanish before the click. */}
      <Link as="button" onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
        Dynamische inhoud toevoegen
      </Link>
    </div>
  );
}

/** One activity setting, rendered from its catalog definition. */
export function FieldInput(props: {
  field: FieldDef;
  value: ParamValue;
  error?: string;
  pipelines: { id: string; name: string }[];
  onChange: (value: ParamValue) => void;
  onDynamic: (value: string, apply: (value: string) => void) => void;
}) {
  const { field, value, onChange } = props;
  const [focused, setFocused] = useState(false);
  const text = String(value);
  const label = field.label;

  let control: ReactElement;
  if (field.kind === "code") {
    control = (
      <CodeMirror
        className="code-input"
        value={text}
        extensions={LANGUAGES[field.language]}
        minHeight="120px"
        maxHeight="360px"
        aria-label={label}
        basicSetup={{ foldGutter: false }}
        onChange={onChange}
      />
    );
  } else if (field.kind === "boolean") {
    control = (
      <Checkbox
        aria-label={label}
        checked={value === true}
        onChange={(_, d) => onChange(d.checked === true)}
      />
    );
  } else if (field.kind === "parameters" || field.kind === "headers") {
    control = (
      <ParameterTable
        label={label}
        typed={field.kind === "parameters"}
        items={value as Parameter[]}
        onChange={onChange}
        onDynamic={field.templated ? props.onDynamic : undefined}
      />
    );
  } else if (field.kind === "select") {
    control = (
      <Dropdown
        aria-label={label}
        value={text}
        selectedOptions={[text]}
        onOptionSelect={(_, d) => onChange(d.optionValue ?? "")}
      >
        {field.options.map((option) => (
          <Option key={option}>{option}</Option>
        ))}
      </Dropdown>
    );
  } else if (field.kind === "pipeline") {
    control = (
      <PipelinePicker label={label} value={text} pipelines={props.pipelines} onChange={onChange} />
    );
  } else if (field.kind === "cases") {
    control = <CaseList cases={value as Case[]} onChange={onChange} />;
  } else if (field.kind === "connection") {
    control = <ConnectionPicker label={label} value={text} onChange={onChange} />;
  } else {
    control = (
      <Input
        aria-label={label}
        type={field.kind === "number" ? "number" : "text"}
        min={0}
        value={text}
        onChange={(_, d) =>
          onChange(field.kind === "number" && d.value !== "" ? Number(d.value) : d.value)
        }
      />
    );
  }
  const isTable = field.kind === "parameters" || field.kind === "headers";
  return (
    <Row
      label={label}
      required={field.required}
      info={field.help || undefined}
      error={props.error}
      wide={field.kind === "code" || isTable}
    >
      <div onFocus={() => setFocused(true)} onBlur={(e) => onLeave(e, () => setFocused(false))}>
        {control}
        {focused && field.templated && !isTable && (
          <DynamicLink onClick={() => props.onDynamic(text, onChange)} />
        )}
      </div>
    </Row>
  );
}

function PipelinePicker(props: {
  label: string;
  value: string;
  pipelines: { id: string; name: string }[];
  onChange: (value: string) => void;
}) {
  const shown = props.pipelines.find((p) => p.id === props.value)?.name ?? props.value;
  const [query, setQuery] = useState(shown);
  useEffect(() => setQuery(shown), [shown]);
  const matches = props.pipelines.filter(
    (p) => query === shown || p.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Combobox
      aria-label={props.label}
      freeform
      positioning="above" // keeps the link for dynamic content, below the field, in reach
      placeholder="Kies een pipeline of typ een DAG-ID"
      value={query}
      selectedOptions={[props.value]}
      onChange={(e) => setQuery(e.target.value)}
      onOptionSelect={(_, d) => props.onChange(d.optionValue ?? "")}
      onBlur={() => query !== shown && props.onChange(query.trim())}
    >
      {matches.map((p) => (
        <Option key={p.id} value={p.id}>
          {p.name}
        </Option>
      ))}
    </Combobox>
  );
}

function CaseList(props: { cases: Case[]; onChange: (cases: Case[]) => void }) {
  const { cases, onChange } = props;
  return (
    <div className="cases">
      {cases.map((item, index) => (
        <div key={item.key} className="with-button">
          <Input
            aria-label={`Case ${index + 1}`}
            value={item.value}
            onChange={(_, d) =>
              onChange(cases.map((c) => (c === item ? { ...c, value: d.value } : c)))
            }
          />
          <Tooltip content="Case met activiteiten verwijderen" relationship="label">
            <Button
              appearance="subtle"
              icon={<DeleteRegular />}
              onClick={() => onChange(cases.filter((c) => c !== item))}
            />
          </Tooltip>
        </div>
      ))}
      <Button
        appearance="subtle"
        icon={<AddRegular />}
        onClick={() =>
          onChange([...cases, { key: `case_${crypto.randomUUID().slice(0, 8)}`, value: "" }])
        }
      >
        Case toevoegen
      </Button>
    </div>
  );
}

/** Fetched when a field is first used, and again after five minutes or an error. */
let connections: { at: number; list: Promise<Connection[]> } | undefined;
function loadConnections(force = false): Promise<Connection[]> {
  if (force || !connections || Date.now() - connections.at > 300_000) {
    const list = client.config().then((c) => (c.can_run ? client.connections() : []));
    connections = { at: Date.now(), list };
    list.catch(() => (connections = undefined));
  }
  return connections.list;
}

function ConnectionPicker(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { value } = props;
  const [list, setList] = useState<Connection[]>([]);
  const [note, setNote] = useState("");
  const [filtering, setFiltering] = useState(false);
  const load = (force = false) =>
    loadConnections(force).then(
      (found) => {
        setList(found);
        setNote("");
      },
      (e: Error) => setNote(`De connecties zijn niet opgehaald: ${e.message}`),
    );
  useEffect(() => void load(), []);
  const matches = list.filter(
    (c) => !filtering || `${c.id} ${c.type}`.toLowerCase().includes(value.toLowerCase()),
  );
  // Connections from environment variables or a vault are not listed by Airflow.
  const unknown = list.length > 0 && value && !value.includes("{{") && !list.some((c) => c.id === value);
  return (
    <>
      <div className="with-button">
        <Combobox
          aria-label={props.label}
          freeform
          positioning="above" // keeps the link for dynamic content, below the field, in reach
          placeholder={list.length ? "Kies een connectie" : "Naam van de connectie in Airflow"}
          value={value}
          selectedOptions={value ? [value] : []}
          onChange={(e) => {
            setFiltering(true);
            props.onChange(e.target.value);
          }}
          onOpenChange={(_, d) => d.open && setFiltering(false)}
          // Typing also clears the selection, which arrives here without a value.
          onOptionSelect={(_, d) => d.optionValue !== undefined && props.onChange(d.optionValue)}
        >
          {matches.map((c) => (
            <Option key={c.id} value={c.id} text={c.id}>
              <span className="connection">
                <span>{c.id}</span>
                <span>{[c.type, c.description].filter(Boolean).join(" · ")}</span>
              </span>
            </Option>
          ))}
        </Combobox>
        <Tooltip content="Connecties vernieuwen" relationship="label">
          <Button appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={() => load(true)} />
        </Tooltip>
      </div>
      {note && <div className="hint">{note}</div>}
      {unknown && (
        <div className="hint">
          Niet gevonden in de lijst van Airflow. Dat kan kloppen als de connectie uit een
          omgevingsvariabele of kluis komt.
        </div>
      )}
    </>
  );
}

/** A duration as d.hh:mm:ss, the notation Data Factory uses. */
export function formatDuration(seconds: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = [Math.floor((seconds % 86400) / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  return `${Math.floor(seconds / 86400)}.${time.map(pad).join(":")}`;
}

export function parseDuration(text: string): number | null {
  const match = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return total >= 1 && total <= 604800 ? total : null;
}

export function DurationInput(props: { value: number | null; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(props.value === null ? "" : formatDuration(props.value));
  const invalid = text.trim() !== "" && parseDuration(text) === null;
  return (
    <>
      <Input
        aria-label="Time-out"
        value={text}
        onChange={(_, d) => {
          setText(d.value);
          const seconds = parseDuration(d.value);
          if (seconds !== null || d.value.trim() === "") props.onChange(seconds);
        }}
        onBlur={() => setText(props.value === null ? "" : formatDuration(props.value))}
      />
      {invalid && <div className="field-error">Gebruik d.uu:mm:ss, van 1 seconde tot 7 dagen.</div>}
    </>
  );
}

export function IntegerInput(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(props.value));
  return (
    <Input
      aria-label={props.label}
      type="number"
      min={props.min}
      max={props.max}
      value={text}
      onChange={(_, d) => {
        setText(d.value);
        const value = Number.parseInt(d.value, 10);
        if (value >= props.min && value <= props.max) props.onChange(value);
      }}
      onBlur={() => setText(String(props.value))}
    />
  );
}
