// Stands in for Airflow in the static demo. Nothing is executed: a run is a
// timetable, made up front with the same rules the generated DAG follows, and
// its state is read off the clock.

import type { Activity, Case, Pipeline, Run, RunRef, StartOptions, TaskData, TaskRun, TaskState } from "../api";

type Outcome = "success" | "failed" | "skipped" | "blocked"; // blocked: after a failure

interface Slot {
  task_id: string;
  name: string;
  type: string;
  index: number;
  start: number;
  end: number;
  outcome: Outcome;
  attempt: number;
}

interface StoredRun {
  run: Omit<Run, "state" | "end">;
  pipeline: Pipeline;
  taskIds: Record<string, string>;
  options: StartOptions;
  slots: Slot[];
  end: number;
  outcome: "success" | "failed";
  cancelled?: number;
}

const KEY = "airflowfactory-runs";
const read = (): StoredRun[] => JSON.parse(localStorage.getItem(KEY) ?? "[]");
const write = (all: StoredRun[]) => localStorage.setItem(KEY, JSON.stringify(all.slice(0, 50)));

type Situation = Pick<StoredRun, "pipeline" | "taskIds" | "options">;

/** Made-up output, with the column names that the query mentions. */
function sampleOutput(activity: Activity): unknown {
  const { params, type } = activity;
  if (type === "http") return { status: "ok", data: [{ id: 1, naam: "voorbeeld" }] };
  if (type === "python" || type === "bash") return "voorbeeld";
  if (type === "sql") return params.push_result ? [["voorbeeld", 1]] : undefined;
  if (type === "filter") return ["item_1", "item_2"];
  if (type === "variable") {
    const text = String(params.value ?? "");
    if ((params.type ?? "string") === "string" || text.includes("{{")) return text;
    if (params.type === "bool") return text.trim().toLowerCase() === "true";
    return params.type === "int" || params.type === "float" ? Number(text) : JSON.parse(text);
  }
  if (type !== "lookup") return undefined;
  const list = /select\s+(?:distinct\s+)?(.+?)\s+from\s/is.exec(String(params.sql))?.[1] ?? "";
  const names = list.split(",").flatMap((part) => /(\w+)\s*$/.exec(part)?.[1] ?? []);
  const columns = names.length ? names : ["kolom"];
  const row = (n: number) => Object.fromEntries(columns.map((name) => [name, `${name}_${n}`]));
  return (params.first_row ?? true) ? row(1) : [row(1), row(2), row(3)];
}

function sampleItems({ pipeline, taskIds, options }: Situation, loop: Activity): unknown[] {
  const text = String(loop.params.items).trim();
  try {
    const items = JSON.parse(text.replaceAll("'", '"'));
    if (Array.isArray(items)) return items;
  } catch {
    // An expression. Recognise the ones that the editor inserts.
  }
  const parameter = options.parameters[/^\{\{ params\.(\w+) \}\}$/.exec(text)?.[1] ?? ""];
  if (Array.isArray(parameter)) return parameter;
  const source = /^\{\{ ti\.xcom_pull\(task_ids='(\w+)'\) \}\}$/.exec(text)?.[1];
  const activity = pipeline.activities.find((a) => taskIds[a.id] === source);
  const output = activity && sampleOutput(activity);
  return Array.isArray(output) ? output : ["item_1", "item_2", "item_3"];
}

function plan(
  { pipeline, taskIds, options }: Situation,
  begin: number,
  previous: Slot[] = [],
): Pick<StoredRun, "slots" | "end" | "outcome"> {
  const slots: Slot[] = [];
  const add = (a: Activity, index: number, start: number, end: number, outcome: Outcome) => {
    const task_id = taskIds[a.id];
    const before = previous.find((s) => s.task_id === task_id && s.index === index);
    const keep = before?.outcome === "success" && outcome === "success";
    const slot = keep
      ? before
      : {
          task_id, name: a.name, type: a.type, index, start, end, outcome,
          attempt: (before?.attempt ?? 0) + 1,
        };
    slots.push(slot);
    return { end: keep ? start : end, outcome };
  };

  const activity = (a: Activity, start: number, index: number): { end: number; outcome: Outcome } => {
    const inside = (branch: string) =>
      pipeline.activities.filter((o) => o.parent?.id === a.id && o.parent.branch === branch);
    if (a.active && (a.type === "if" || a.type === "switch")) {
      const first = a.type === "if" ? "true" : (a.params.cases as Case[])[0].key;
      const chosen = options.conditions[a.id] ?? first;
      const result = scope(inside(chosen), start + 700, index);
      const others = pipeline.activities.filter(
        (o) => o.parent?.id === a.id && o.parent.branch !== chosen,
      );
      skip(others, start + 700, index);
      return add(a, index, start, result.end + 200, result.outcome);
    }
    if (a.active && a.type === "foreach") {
      let cursor = start + 500;
      let end = cursor;
      let outcome: Outcome = "success";
      const count = sampleItems({ pipeline, taskIds, options }, a).length;
      for (let item = 0; item < count; item += 1) {
        const result = scope(inside("body"), cursor + item * 150, item);
        end = Math.max(end, result.end);
        if (a.params.sequential) cursor = result.end;
        if (result.outcome === "failed") outcome = "failed";
      }
      return add(a, index, start, end + 200, outcome);
    }
    const seconds = a.type === "wait" ? Math.min(Number(a.params.seconds), 5) : 1.2 + Math.random() * 2;
    const failed = a.active && (a.type === "fail" || options.fail.includes(a.id));
    return add(a, index, start, start + (a.active ? seconds * 1000 : 100), failed ? "failed" : "success");
  };

  const skip = (activities: Activity[], at: number, index: number, outcome: Outcome = "skipped") => {
    for (const a of activities) {
      skip(pipeline.activities.filter((o) => o.parent?.id === a.id), at, index);
      add(a, index, at, at, outcome);
    }
  };

  const scope = (activities: Activity[], start: number, index: number) => {
    const ids = new Set(activities.map((a) => a.id));
    const links = pipeline.dependencies.filter((d) => ids.has(d.target));
    const done = new Map<string, { end: number; outcome: Outcome }>();
    while (done.size < activities.length) {
      const next = activities.find(
        (a) => !done.has(a.id) && links.every((d) => d.target !== a.id || done.has(d.source)),
      );
      if (!next) break; // a loop; validation prevents this
      const incoming = links.filter((d) => d.target === next.id);
      const before = incoming.map((d) => done.get(d.source)!);
      const ready = Math.max(start, ...before.map((b) => b.end)) + 150;
      const condition = incoming[0]?.condition ?? "success";
      const allowed = {
        success: before.every((b) => b.outcome === "success"),
        failure: before.every((b) => b.outcome === "failed" || b.outcome === "blocked"),
        completion: before.every((b) => b.outcome !== "skipped"),
      }[condition];
      if (allowed) {
        done.set(next.id, activity(next, ready, index));
      } else {
        const blocked = condition === "success" && before.some((b) => b.outcome === "failed" || b.outcome === "blocked");
        const outcome = blocked ? "blocked" : "skipped";
        skip([next], ready, index, outcome);
        done.set(next.id, { end: ready, outcome });
      }
    }
    // As in Airflow, the last activities decide whether the whole succeeded.
    const last = [...done].filter(([id]) => !pipeline.dependencies.some((d) => d.source === id));
    const failed = last.some(([, r]) => r.outcome === "failed" || r.outcome === "blocked");
    return {
      end: Math.max(start, ...[...done.values()].map((r) => r.end)),
      outcome: failed ? ("failed" as const) : ("success" as const),
    };
  };

  const result = scope(pipeline.activities.filter((a) => !a.parent), begin, -1);
  return { slots, ...result };
}

function toRun(stored: StoredRun): Run {
  const now = Date.now();
  if (stored.cancelled) {
    return { ...stored.run, state: "failed", end: new Date(stored.cancelled).toISOString() };
  }
  if (now < stored.end) return { ...stored.run, state: "running", end: null };
  return { ...stored.run, state: stored.outcome, end: new Date(stored.end).toISOString() };
}

function find(all: StoredRun[], ref: RunRef): StoredRun {
  const found = all.find((s) => s.run.id === ref.id && s.run.pipeline_id === ref.pipeline_id);
  if (!found) throw new Error("Deze run bestaat niet meer.");
  return found;
}

export function start(pipeline: Pipeline, taskIds: Record<string, string>, options: StartOptions): Run {
  const now = Date.now();
  const base = { pipeline, taskIds, options };
  const stored: StoredRun = {
    ...base,
    ...plan(base, now + 300),
    run: {
      id: `simulatie__${new Date(now).toISOString()}`,
      pipeline_id: pipeline.id,
      trigger: "manual",
      start: new Date(now).toISOString(),
      parameters: options.parameters,
    },
  };
  write([stored, ...read()]);
  return toRun(stored);
}

export const runs = () => read().map(toRun);
export const run = (ref: RunRef) => toRun(find(read(), ref));
export const forget = (pipelineId: string) =>
  write(read().filter((s) => s.run.pipeline_id !== pipelineId));

export function tasks(ref: RunRef): TaskRun[] {
  const stored = find(read(), ref);
  const now = stored.cancelled ?? Date.now();
  const time = (value: number) => new Date(value).toISOString();
  return [...stored.slots]
    .sort((a, b) => a.start - b.start || b.end - a.end || a.index - b.index)
    .map((slot) => {
      const base = {
        task_id: slot.task_id, name: slot.name, index: slot.index,
        log_task_id: slot.task_id, attempt: slot.attempt,
      };
      if (now < slot.start) {
        const state: TaskState = stored.cancelled ? "skipped" : "waiting";
        return { ...base, state, start: null, end: null };
      }
      if (now < slot.end) {
        return stored.cancelled
          ? { ...base, state: "failed", start: time(slot.start), end: time(now) }
          : { ...base, state: "running", start: time(slot.start), end: null };
      }
      if (slot.outcome === "skipped" || slot.outcome === "blocked") {
        return { ...base, state: "skipped", start: null, end: null };
      }
      return { ...base, state: slot.outcome, start: time(slot.start), end: time(slot.end) };
    });
}

export function log(_: RunRef, task: TaskRun): string {
  const time = (value: string | null) => (value ? new Date(value).toLocaleTimeString("nl-NL") : "");
  const lines = ["SIMULATIE: in de demo wordt niets echt uitgevoerd."];
  if (task.start) lines.push(`${time(task.start)} INFO '${task.name}' gestart (poging ${task.attempt})`);
  if (task.state === "failed") {
    lines.push(`${time(task.end)} ERROR '${task.name}' is mislukt (gesimuleerde fout of annulering)`);
  } else if (task.end) {
    lines.push(`${time(task.end)} INFO '${task.name}' is geslaagd`);
  }
  return lines.join("\n");
}

export function data(ref: RunRef, task: TaskRun): TaskData {
  const stored = find(read(), ref);
  const activity = stored.pipeline.activities.find((a) => stored.taskIds[a.id] === task.task_id)!;
  let output: unknown;
  if (activity.type === "foreach") output = sampleItems(stored, activity);
  else if (task.state === "success") output = sampleOutput(activity);
  return { input: activity.params, output, has_output: output !== undefined, too_large: false };
}

export function cancel(ref: RunRef): void {
  const all = read();
  find(all, ref).cancelled = Date.now();
  write(all);
}

export function retry(ref: RunRef): void {
  const all = read();
  const stored = find(all, ref);
  // Whatever had not finished before a cancellation has to run again.
  const finished = stored.slots.filter((s) => !stored.cancelled || s.end <= stored.cancelled);
  stored.options = { ...stored.options, fail: [] };
  Object.assign(stored, plan(stored, Date.now() + 300, finished));
  delete stored.cancelled;
  write(all);
}
