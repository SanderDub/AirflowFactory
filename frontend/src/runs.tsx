// Showing runs: used by the output tab of the editor and by the monitor.

import {
  Button,
  Drawer,
  DrawerBody,
  DrawerHeader,
  DrawerHeaderTitle,
  Spinner,
  Tooltip,
} from "@fluentui/react-components";
import {
  ArrowClockwiseRegular,
  ArrowEnterRegular,
  ArrowExitRegular,
  CheckmarkCircleFilled,
  ClockRegular,
  DismissCircleFilled,
  DismissRegular,
  DocumentTextRegular,
  OpenRegular,
  StopRegular,
  SubtractCircleFilled,
} from "@fluentui/react-icons";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import type { Run, RunRef, TaskData, TaskRun, TaskState } from "./api";
import { client, DEMO } from "./client";

const LABELS: Record<TaskState, string> = {
  waiting: "Wacht",
  queued: "In wachtrij",
  running: "Wordt uitgevoerd",
  retrying: "Nieuwe poging volgt",
  success: "Geslaagd",
  failed: "Mislukt",
  skipped: "Overgeslagen",
};

export const isActive = (run: Run) => run.state === "queued" || run.state === "running";

export function StateIcon({ state }: { state: TaskState }) {
  const icon = {
    waiting: <ClockRegular color="#767676" />,
    queued: <ClockRegular color="#0f6cbd" />,
    running: <Spinner size="extra-tiny" />,
    retrying: <ArrowClockwiseRegular color="#8a5a00" />,
    success: <CheckmarkCircleFilled color="#107c10" />,
    failed: <DismissCircleFilled color="#c50f1f" />,
    skipped: <SubtractCircleFilled color="#767676" />,
  }[state];
  return (
    <span className="state-icon" role="img" aria-label={LABELS[state]} title={LABELS[state]}>
      {icon}
    </span>
  );
}

export function State({ state }: { state: TaskState }) {
  return (
    <span className="state">
      <StateIcon state={state} /> {LABELS[state]}
    </span>
  );
}

export function formatTime(value: string | null): string {
  return value
    ? new Date(value).toLocaleString("nl-NL", { dateStyle: "short", timeStyle: "medium" })
    : "–";
}

export function formatElapsed(start: string | null, end: string | null): string {
  if (!start) return "–";
  const total = Math.max(0, (end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000;
  if (total < 60) return `${total.toFixed(1).replace(".", ",")} s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours ? `${hours} u ` : ""}${minutes} min ${Math.floor(total % 60)} s`;
}

/** One state for an activity that ran several times in a ForEach. */
export function combine(states: TaskState[]): TaskState {
  const order: TaskState[] = ["failed", "retrying", "running", "queued", "waiting", "success"];
  const found = order.find((state) => states.includes(state));
  // Some iterations done, others not started yet: still busy.
  return found === "waiting" && states.includes("success") ? "running" : (found ?? "skipped");
}

/** Follows a run until it ends. `refresh` resumes, for instance after a retry. */
export function useRun(ref: RunRef | null) {
  const [data, setData] = useState<{ run: Run; tasks: TaskRun[] } | null>(null);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const id = ref?.id;
  const pipelineId = ref?.pipeline_id;
  useEffect(() => {
    if (!id || !pipelineId) {
      setData(null);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const target = { id, pipeline_id: pipelineId };
        // The run first: once it has ended, the tasks read after it are final.
        const run = await client.run(target);
        const tasks = await client.tasks(target);
        if (stopped) return;
        setData({ run, tasks });
        setError("");
        if (!isActive(run)) return;
      } catch (e) {
        if (stopped) return;
        setError((e as Error).message);
      }
      timer = setTimeout(poll, DEMO ? 250 : 2000);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, pipelineId, round]);
  const refresh = useCallback(() => setRound((r) => r + 1), []);
  return { data: data?.run.id === id ? data : null, error, refresh };
}

type View = "input" | "output" | "log";
const VIEWS: Record<View, string> = { input: "Invoer", output: "Uitvoer", log: "Logboek" };
const VIEW_ICONS: Record<View, ReactElement> = {
  input: <ArrowEnterRegular />,
  output: <ArrowExitRegular />,
  log: <DocumentTextRegular />,
};

function format(view: "input" | "output", data: TaskData): string {
  if (view === "input") return JSON.stringify(data.input, null, 2);
  if (data.too_large) return "De uitvoer is te groot om hier te tonen.";
  return data.has_output
    ? JSON.stringify(data.output, null, 2)
    : "Deze activiteit heeft geen uitvoer doorgegeven.";
}

function TaskPanel(props: { run: RunRef; task: TaskRun; view: View; onClose: () => void }) {
  const { task, view } = props;
  const [text, setText] = useState<string | null>(null);
  const target = useRef(props); // as it was when opened
  useEffect(() => {
    const { run, task, view } = target.current;
    const load =
      view === "log" ? client.log(run, task) : client.data(run, task).then((d) => format(view, d));
    load.then(setText, (e: Error) => setText(e.message));
  }, []);
  return (
    <Drawer
      type="overlay"
      position="end"
      size="large"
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
          {VIEWS[view]}: {task.name}
          {task.index >= 0 && ` [${task.index + 1}]`}
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        {text === null ? (
          <Spinner label="Laden…" />
        ) : (
          <pre className="log">{text || "Het logboek is leeg."}</pre>
        )}
      </DrawerBody>
    </Drawer>
  );
}

export function RunDetails(props: {
  target: RunRef;
  airflowUrl: string | null;
  onError: (message: string) => void;
  /** The run became active again. */
  onRestart?: () => void;
}) {
  const { target } = props;
  const { data, error, refresh } = useRun(target);
  const [opened, setOpened] = useState<{ task: TaskRun; view: View } | null>(null);
  if (!data) return error ? <div className="field-error">{error}</div> : <Spinner label="Laden…" />;
  const { run, tasks } = data;
  const act = (action: (run: RunRef) => Promise<void>) =>
    action(target).then(
      () => {
        refresh();
        props.onRestart?.();
      },
      (e: Error) => props.onError(e.message),
    );

  const begin = run.start ? Date.parse(run.start) : Date.now();
  const total = Math.max(1, (run.end ? Date.parse(run.end) : Date.now()) - begin);
  const percent = (value: number) => `${Math.min(100, Math.max(0, (value / total) * 100))}%`;
  return (
    <div className="run">
      <div className="run-summary">
        <State state={run.state} />
        {DEMO && <strong className="simulated">Simulatie</strong>}
        <span>
          Run-ID: <code>{run.id}</code>
        </span>
        <span>Gestart: {formatTime(run.start)}</span>
        <span>Duur: {formatElapsed(run.start, run.end)}</span>
        <span className="spacer" />
        {isActive(run) && (
          <Button size="small" icon={<StopRegular />} onClick={() => act(client.cancel)}>
            Annuleren
          </Button>
        )}
        {run.state === "failed" && (
          <Button size="small" icon={<ArrowClockwiseRegular />} onClick={() => act(client.retry)}>
            Opnieuw vanaf mislukte activiteit
          </Button>
        )}
        {props.airflowUrl && (
          <Button
            as="a"
            size="small"
            appearance="subtle"
            icon={<OpenRegular />}
            target="_blank"
            rel="noreferrer"
            href={`${props.airflowUrl}/dags/${run.pipeline_id}/runs/${encodeURIComponent(run.id)}`}
          >
            Airflow
          </Button>
        )}
      </div>
      {error && <div className="field-error">{error}</div>}
      <table className="list">
        <thead>
          <tr>
            <th>Activiteit</th>
            <th>Status</th>
            <th>Gestart</th>
            <th>Duur</th>
            <th className="timeline">Tijdlijn</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const started = task.start ? Date.parse(task.start) - begin : null;
            const ended = task.end ? Date.parse(task.end) - begin : total;
            return (
              <tr key={`${task.task_id}:${task.index}`}>
                <td>
                  {task.name}
                  {task.index >= 0 && <span className="iteration"> [{task.index + 1}]</span>}
                </td>
                <td>
                  <State state={task.state} />
                </td>
                <td>{task.start ? new Date(task.start).toLocaleTimeString("nl-NL") : "–"}</td>
                <td>{formatElapsed(task.start, task.end)}</td>
                <td className="timeline">
                  {started !== null && (
                    <div
                      className={`bar ${task.state}`}
                      style={{
                        marginLeft: percent(started),
                        width: `max(3px, ${percent(ended - started)})`,
                      }}
                    />
                  )}
                </td>
                <td>
                  {task.start && (
                    <>
                      {(Object.keys(VIEWS) as View[]).map((view) => (
                        <Tooltip key={view} content={VIEWS[view]} relationship="label">
                          <Button
                            size="small"
                            appearance="subtle"
                            disabled={view === "output" && !task.end}
                            icon={VIEW_ICONS[view]}
                            onClick={() => setOpened({ task, view })}
                          />
                        </Tooltip>
                      ))}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {opened && <TaskPanel run={target} {...opened} onClose={() => setOpened(null)} />}
    </div>
  );
}
