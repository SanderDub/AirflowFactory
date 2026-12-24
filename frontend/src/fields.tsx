import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import CodeMirror from "@uiw/react-codemirror";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { FieldDef, ParamValue } from "./api";

export const LANGUAGES = { python: [python()], sql: [sql()], text: [] };

export function Row(props: {
  label: string;
  required?: boolean;
  help?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="row">
      <label htmlFor={props.htmlFor}>
        {props.label}
        {props.required && <span className="required"> *</span>}
      </label>
      <div>
        {props.children}
        {props.error && <div className="field-error">{props.error}</div>}
        {props.help && <div className="help">{props.help}</div>}
      </div>
    </div>
  );
}

/** Edits a name -> value mapping; keeps its own rows so names can be typed freely. */
export function KeyValue(props: {
  label: string;
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
}) {
  const [rows, setRows] = useState(() => Object.entries(props.value));
  useEffect(() => {
    // Follow changes from outside, but not the echo of our own edits.
    setRows((current) =>
      JSON.stringify(Object.fromEntries(current)) === JSON.stringify(props.value)
        ? current
        : Object.entries(props.value),
    );
  }, [props.value]);
  const update = (next: [string, string][]) => {
    setRows(next);
    props.onChange(Object.fromEntries(next));
  };
  const edit = (index: number, row: [string, string]) =>
    update(rows.map((r, i) => (i === index ? row : r)));
  return (
    <div className="keyvalue">
      {rows.map(([key, value], index) => (
        <div key={index}>
          <input
            aria-label={`${props.label}: naam ${index + 1}`}
            placeholder="naam"
            value={key}
            onChange={(e) => edit(index, [e.target.value, value])}
          />
          <input
            aria-label={`${props.label}: waarde ${index + 1}`}
            placeholder="waarde"
            value={value}
            onChange={(e) => edit(index, [key, e.target.value])}
          />
          <button
            type="button"
            aria-label={`${props.label}: verwijder regel ${index + 1}`}
            onClick={() => update(rows.filter((_, i) => i !== index))}
          >
            ✕
          </button>
        </div>
      ))}
      <button type="button" onClick={() => update([...rows, ["", ""]])}>
        + Toevoegen
      </button>
    </div>
  );
}

/** One activity setting, rendered from its catalog definition. */
export function FieldInput(props: {
  field: FieldDef;
  value: ParamValue;
  error?: string;
  pipelineIds: string[];
  onChange: (value: ParamValue) => void;
}) {
  const { field, value, onChange } = props;
  const id = useId();
  return (
    <Row
      label={field.label}
      required={field.required}
      help={field.help}
      error={props.error}
      htmlFor={id}
    >
      {field.kind === "code" ? (
        <CodeMirror
          value={String(value)}
          extensions={LANGUAGES[field.language]}
          minHeight="110px"
          maxHeight="320px"
          aria-label={field.label}
          onChange={onChange}
        />
      ) : field.kind === "boolean" ? (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      ) : field.kind === "keyvalue" ? (
        <KeyValue
          label={field.label}
          value={value as Record<string, string>}
          onChange={onChange}
        />
      ) : field.kind === "select" ? (
        <select id={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      ) : field.kind === "number" ? (
        <input
          id={id}
          type="number"
          min={0}
          value={String(value)}
          onChange={(e) =>
            onChange(e.target.value === "" ? "" : Number(e.target.value))
          }
        />
      ) : (
        <>
          <input
            id={id}
            value={String(value)}
            list={field.kind === "pipeline" ? `${id}-list` : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {field.kind === "pipeline" && (
            <datalist id={`${id}-list`}>
              {props.pipelineIds.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          )}
        </>
      )}
    </Row>
  );
}
