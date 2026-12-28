// Showing the input and output of activities, and turning a place in an
// output into an expression.

import { Button } from "@fluentui/react-components";
import { ChevronDownRegular, ChevronRightRegular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import type { RunRef } from "./api";
import { client } from "./client";

const MAX_CHILDREN = 50;

/** A Python string literal, as Jinja reads it. */
const quote = (text: string) =>
  `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;

function preview(value: unknown): string {
  if (Array.isArray(value)) return value.length === 1 ? "1 item" : `${value.length} items`;
  if (value !== null && typeof value === "object") return `${Object.keys(value).length} velden`;
  const text = JSON.stringify(value) ?? "";
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

/** One line per field of a value; choosing a line gives its expression. */
export function ValueTree(props: {
  label: string;
  value: unknown;
  expression: string;
  onPick: (expression: string) => void;
  open?: boolean;
}) {
  const { label, value, expression } = props;
  const [open, setOpen] = useState(props.open ?? false);
  const children: [string, unknown, string][] = Array.isArray(value)
    ? value.slice(0, MAX_CHILDREN).map((v, i) => [`[${i}]`, v, `${expression}[${i}]`])
    : value !== null && typeof value === "object"
      ? Object.entries(value)
          .slice(0, MAX_CHILDREN)
          .map(([k, v]) => [k, v, `${expression}[${quote(k)}]`])
      : [];
  return (
    <div className="tree">
      <div className="tree-line">
        {children.length > 0 ? (
          <Button
            size="small"
            appearance="transparent"
            aria-label={`${label} ${open ? "inklappen" : "uitklappen"}`}
            aria-expanded={open}
            icon={open ? <ChevronDownRegular /> : <ChevronRightRegular />}
            onClick={() => setOpen(!open)}
          />
        ) : (
          <span className="tree-gap" />
        )}
        <button type="button" title={expression} onClick={() => props.onPick(expression)}>
          <span>{label}</span>
          {value !== undefined && <span className="tree-preview">{preview(value)}</span>}
        </button>
      </div>
      {open &&
        children.map(([name, child, path]) => (
          <ValueTree key={path} label={name} value={child} expression={path} onPick={props.onPick} />
        ))}
    </div>
  );
}

/**
 * Example outputs per task id, from the latest run in which each activity
 * succeeded. Only used to show which fields there are, so failures stay silent.
 */
export function useSamples(pipelineId: string, preferred: RunRef | null, taskIds: string[]) {
  const [samples, setSamples] = useState<Map<string, unknown>>(new Map());
  const [loading, setLoading] = useState(true);
  const key = taskIds.join();
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      const wanted = new Set(key ? key.split(",") : []);
      if (!wanted.size || !(await client.config()).can_run) return;
      const runs: RunRef[] = (await client.runs()).filter((r) => r.pipeline_id === pipelineId);
      const first = runs.find((r) => r.id === preferred?.id);
      for (const run of [...(first ? [first] : []), ...runs.filter((r) => r !== first)].slice(0, 5)) {
        const tasks = await client.tasks(run);
        await Promise.all(
          [...wanted].map(async (id) => {
            // A ForEach counts as soon as it has its items, even if one of them failed.
            const task = tasks.find(
              (t) => t.task_id === id && (t.state === "success" || (t.start && t.log_task_id !== id)),
            );
            if (!task) return;
            const data = await client.data(run, task);
            if (stopped || !data.has_output || data.too_large) return;
            wanted.delete(id);
            setSamples((all) => new Map(all).set(id, data.output));
          }),
        );
        if (stopped || !wanted.size) return;
      }
    };
    load()
      .catch(() => {})
      .finally(() => !stopped && setLoading(false));
    return () => {
      stopped = true;
    };
  }, [pipelineId, preferred?.id, key]);
  return { samples, loading };
}
