import {
  Badge,
  Button,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Spinner,
  Toast,
  Toaster,
  ToastTitle,
  Tooltip,
  useId,
  useToastController,
} from "@fluentui/react-components";
import {
  AddRegular,
  BeakerRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  DeleteRegular,
  PipelineFilled,
  RenameRegular,
} from "@fluentui/react-icons";
import {
  Background,
  BackgroundVariant,
  type Connection,
  type Edge,
  type FinalConnectionState,
  MiniMap,
  ReactFlow,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityMenuItems,
  ActivityNodeView,
  EditorContext,
  type EditorState,
} from "./ActivityNode";
import type {
  ActivityType,
  CheckResult,
  Condition,
  Config,
  Parent,
  Pipeline,
  PipelineSummary,
  RunRef,
  Settings,
  StartOptions,
} from "./api";
import { ActivityPane, PipelinePane } from "./BottomPane";
import { CanvasControls, MAX_ZOOM, MIN_ZOOM } from "./CanvasControls";
import { client, DEMO } from "./client";
import { DeleteDialog, NameDialog, UnsavedDialog } from "./dialogs";
import {
  type ActivityData,
  type ActivityNode,
  autoLayout,
  branchesOf,
  CONDITION_KEYS,
  containers,
  CONDITIONS,
  DRAG_TYPE,
  duplicate,
  freeSpot,
  newNode,
  NODE_HEIGHT,
  NODE_WIDTH,
  type Point,
  reachable,
  sameParent,
  toActivity,
  toDependency,
  toEdge,
  toNode,
  withDescendants,
} from "./graph";

import { CodePanel, ExpressionPanel, SchedulePanel, ValidationPanel } from "./panels";
import { Monitor } from "./Monitor";
import { PointMenu, Ribbon } from "./Ribbon";
import { RunPanel } from "./RunPanel";
import { combine, RunDetails, useRun } from "./runs";
import { SAMPLE } from "./sample";
import { useHistory } from "./useHistory";

const NODE_TYPES = { activity: ActivityNodeView };
const EMPTY: CheckResult = { issues: [], task_ids: {}, code: null };

type Panel =
  | { kind: "validation" | "code" | "schedule" | "run" }
  | { kind: "expression"; value: string; apply: (value: string) => void };
type OpenMenu =
  | { kind: "next"; at: Point; source: string; condition: Condition }
  | { kind: "edge"; at: Point; edge: string };
type OpenDialog = { kind: "rename" | "delete" } | { kind: "unsaved"; then: () => void };

function download(name: string, content: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function settingsOf(pipeline: Pipeline): Settings {
  const { activities: _activities, dependencies: _dependencies, ...settings } = pipeline;
  return settings;
}

export function Editor(props: {
  pipeline: Pipeline;
  /** Not stored yet: counts as an unsaved change once something is added. */
  isNew: boolean;
  types: ActivityType[];
  config: Config;
  pipelines: PipelineSummary[];
  onStored: () => Promise<void>;
  onOpen: (id: string) => void;
  onNew: () => void;
  onImport: (pipeline: Pipeline) => void;
  onDelete: (id: string) => void;
}) {
  const { types, pipelines } = props;
  const [settings, setSettings] = useState<Settings>(() => settingsOf(props.pipeline));
  const [nodes, setNodes, onNodesChange] = useNodesState(props.pipeline.activities.map(toNode));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    props.pipeline.dependencies.map(toEdge),
  );
  const [result, setResult] = useState<CheckResult>(EMPTY);
  const [engine, setEngine] = useState<"loading" | "ready" | "failed">("loading");
  const [stored, setStored] = useState(!props.isNew);
  const [busy, setBusy] = useState(false);
  const [miniMap, setMiniMap] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [scope, setScope] = useState<Parent | null>(null); // the container being edited
  const [monitor, setMonitor] = useState<{ pipeline: string | null } | null>(null);
  const [runRef, setRunRef] = useState<RunRef | null>(null);
  const [starting, setStarting] = useState(false); // waiting for Airflow to read the DAG
  const startToken = useRef(0);
  const { data: runData, refresh: followRun } = useRun(runRef);
  const [revision, setRevision] = useState(0); // remounts the pane after undo
  const clipboard = useRef<{ chosen: ActivityNode[]; nodes: ActivityNode[]; edges: Edge[] } | null>(
    null,
  );
  const canvas = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const flow = useReactFlow<ActivityNode, Edge>();
  const toaster = useId("toaster");
  const { dispatchToast } = useToastController(toaster);
  const notify = (text: string, intent: "success" | "error" | "info" = "success") =>
    dispatchToast(
      <Toast>
        <ToastTitle>{text}</ToastTitle>
      </Toast>,
      { intent, timeout: intent === "error" ? 8000 : 3000 },
    );

  // A string, so that selecting or measuring nodes does not count as a change.
  const snapshot = useMemo(
    () =>
      JSON.stringify({
        ...settings,
        activities: nodes.map(toActivity),
        dependencies: edges.map(toDependency),
      } satisfies Pipeline),
    [settings, nodes, edges],
  );
  const [saved, setSaved] = useState(snapshot);
  const dirty = snapshot !== saved;

  const restore = useCallback(
    (text: string) => {
      const pipeline: Pipeline = JSON.parse(text);
      setSettings(settingsOf(pipeline));
      setNodes((current) =>
        pipeline.activities.map((activity) => ({
          ...current.find((n) => n.id === activity.id),
          ...toNode(activity),
        })),
      );
      setEdges(pipeline.dependencies.map(toEdge));
      setRevision((r) => r + 1);
    },
    [setNodes, setEdges],
  );
  const history = useHistory(snapshot, restore);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () =>
        client.check(JSON.parse(snapshot)).then(
          (r) => {
            if (stale) return;
            setResult(r);
            setEngine("ready");
          },
          () => !stale && setEngine("failed"),
        ),
      250,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [snapshot]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Stop waiting for Airflow when this editor closes.
  useEffect(() => () => void (startToken.current += 1), []);

  // --- Canvas editing ---

  const typeMap = useMemo(() => new Map(types.map((t) => [t.type, t])), [types]);
  // An undo can remove the container that is being edited.
  const holder = scope && nodes.find((n) => n.id === scope.id)?.data;
  const current =
    holder &&
    branchesOf(typeMap.get(holder.type), holder.params).some((b) => b.key === scope.branch)
      ? scope
      : null;
  const visible = useMemo(
    () => nodes.filter((n) => sameParent(n.data.parent, current)),
    [nodes, current],
  );
  const visibleEdges = useMemo(() => {
    const ids = new Set(visible.map((n) => n.id));
    return edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  }, [edges, visible]);
  const enter = (parent: Parent | null) => {
    select(null);
    setScope(parent);
    setTimeout(() => flow.fitView({ maxZoom: 1, padding: 0.2 }), 50);
  };

  const select = (id: string | null) => {
    setNodes((all) => all.map((n) => ({ ...n, selected: n.id === id })));
    setEdges((all) => all.map((e) => ({ ...e, selected: false })));
  };
  const reveal = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    setScope(node.data.parent);
    select(id);
    flow.setCenter(node.position.x + NODE_WIDTH / 2, node.position.y + NODE_HEIGHT / 2, {
      zoom: flow.getZoom(),
      duration: 250,
    });
  };
  const fit = () => flow.fitView({ maxZoom: 1, padding: 0.2, duration: 250 });

  /** Pans just far enough to show a whole card, clear of the canvas controls. */
  const scrollIntoView = (position: Point) => {
    const { x, y, zoom } = flow.getViewport();
    const box = canvas.current!.getBoundingClientRect();
    const shift = (start: number, size: number, room: number) =>
      start < 20 ? 20 - start : Math.min(0, room - start - size);
    const dx = shift(position.x * zoom + x, NODE_WIDTH * zoom, box.width - 90);
    const dy = shift(position.y * zoom + y, NODE_HEIGHT * zoom, box.height - 20);
    if (dx || dy) flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: 200 });
  };

  const add = (type: string, at?: Point, from?: { source: string; condition: Condition }) => {
    const definition = types.find((t) => t.type === type);
    if (!definition) return;
    const around = containers(current, nodes);
    if (type === "foreach" && around.some((n) => n.data.type === "foreach")) {
      notify("Een ForEach kan niet in een andere ForEach staan.", "error");
      return;
    }
    let position = at;
    if (!position) {
      const box = canvas.current!.getBoundingClientRect();
      const corner = flow.screenToFlowPosition({ x: box.left + 60, y: box.top + 60 });
      const selected = visible.find((n) => n.selected);
      position = freeSpot(
        selected ? { x: selected.position.x + NODE_WIDTH + 100, y: selected.position.y } : corner,
        visible,
      );
    }
    const node = newNode(definition, position, nodes, current);
    setNodes((all) => [
      ...all.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    scrollIntoView(position);
    if (from) setEdges((all) => [...all, toEdge({ ...from, target: node.id })]);
  };
  const remove = (chosen: string[]) => {
    const ids = withDescendants(chosen, nodes);
    setNodes((all) => all.filter((n) => !ids.has(n.id)));
    setEdges((all) => all.filter((e) => !ids.has(e.source) && !ids.has(e.target)));
  };
  const paste = (chosen: ActivityNode[], source: { nodes: ActivityNode[]; edges: Edge[] }) => {
    const copy = duplicate(chosen, source, nodes, current);
    setNodes((all) => [...all.map((n) => ({ ...n, selected: false })), ...copy.nodes]);
    setEdges((all) => [...all, ...copy.edges]);
    return copy;
  };
  // One edge per pair: connecting again replaces the condition.
  const connect = (c: Connection) => {
    const edge = toEdge(toDependency({ ...c, id: "" }));
    setEdges((all) => [...all.filter((e) => e.id !== edge.id), edge]);
  };
  const connectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || !state.fromNode) return;
    if (state.toNode) {
      if (state.toNode.id !== state.fromNode.id) {
        notify("Deze verbinding zou een lus maken.", "error");
      }
      return;
    }
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    const next: OpenMenu = {
      kind: "next",
      at: { x: point.clientX, y: point.clientY },
      source: state.fromNode.id,
      condition: (state.fromHandle?.id ?? "success") as Condition,
    };
    setTimeout(() => setMenu(next)); // after the click that ends the drag, which closes menus
  };
  const align = () => {
    const placed = new Map(autoLayout(visible, visibleEdges).map((n) => [n.id, n]));
    setNodes((all) => all.map((n) => placed.get(n.id) ?? n));
    setTimeout(fit, 50);
  };
  const changeNode = (id: string, change: Partial<ActivityData>) => {
    const changed = nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...change } } : n));
    // Deleting a case of a Switch deletes the activities in it.
    const container = changed.find((n) => n.id === id)!.data;
    const keys = branchesOf(typeMap.get(container.type), container.params).map((b) => b.key);
    const orphans = changed.filter(
      (n) => n.data.parent?.id === id && !keys.includes(n.data.parent.branch),
    );
    const gone = withDescendants(orphans.map((n) => n.id), changed);
    setNodes(gone.size ? changed.filter((n) => !gone.has(n.id)) : changed);
    if (gone.size) setEdges((all) => all.filter((e) => !gone.has(e.source) && !gone.has(e.target)));
  };

  // --- Commands ---

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const store = async () => {
    await client.save(JSON.parse(snapshot));
    setSaved(snapshot);
    setStored(true);
    await props.onStored();
  };
  const save = () =>
    run(async () => {
      await store();
      notify(DEMO ? "Opgeslagen in deze browser" : "Opgeslagen");
    });
  /** Runs `action` with the DAG code, or shows what is wrong. */
  const withCode = (action: (code: string) => Promise<void> | void) =>
    run(async () => {
      const fresh = await client.check(JSON.parse(snapshot));
      setResult(fresh);
      if (fresh.code) await action(fresh.code);
      else setPanel({ kind: "validation" });
    });
  const downloadDag = () =>
    withCode((code) => {
      download(`${settings.id}.py`, code, "text/x-python");
      notify(`${settings.id}.py is gedownload`);
    });
  const publish = () =>
    withCode(async () => {
      await store();
      await client.publish(settings.id);
      await props.onStored();
      notify("Gepubliceerd: Airflow pakt de DAG bij de volgende scan op");
    });
  const importFile = (file: File) =>
    run(async () => {
      let pipeline: Pipeline;
      try {
        pipeline = JSON.parse(await file.text());
        await client.check(pipeline); // rejects anything that is not a pipeline
      } catch {
        throw new Error(`${file.name} is geen geldige pipeline.`);
      }
      leave(() => props.onImport(pipeline));
    });
  const leave = (then: () => void) => (dirty ? setDialog({ kind: "unsaved", then }) : then());
  const runBlocked = props.config.can_run
    ? null
    : "Er is geen Airflow gekoppeld (stel AIRFLOWFACTORY_AIRFLOW_URL in)";
  const openRun = () =>
    withCode(() => {
      const nothingToAsk = !DEMO && !dirty && !settings.schedule && !settings.parameters.length;
      if (nothingToAsk) start({ parameters: {}, fail: [], conditions: {} });
      else setPanel({ kind: "run" });
    });
  const start = (options: StartOptions) =>
    run(async () => {
      setPanel(null);
      const pipeline: Pipeline = JSON.parse(snapshot);
      const { task_ids } = await client.check(pipeline);
      await store();
      if (client.canPublish) {
        await client.publish(settings.id);
        await props.onStored();
      }
      startToken.current += 1;
      const token = startToken.current;
      setStarting(true);
      try {
        // New DAG files show up when Airflow scans its folder, which can take minutes.
        const deadline = Date.now() + 10 * 60_000;
        for (;;) {
          const started = await client.start(pipeline, task_ids, options);
          if (startToken.current !== token) return;
          if (started) {
            select(null);
            setRunRef({ id: started.id, pipeline_id: started.pipeline_id });
            return;
          }
          if (Date.now() > deadline) {
            throw new Error("Airflow heeft de DAG na 10 minuten nog niet ingelezen.");
          }
          await new Promise((resolve) => setTimeout(resolve, 2000));
          if (startToken.current !== token) return;
        }
      } finally {
        if (startToken.current === token) setStarting(false);
      }
    });
  const loadSample = () => {
    restore(JSON.stringify({ ...settings, ...SAMPLE }));
    setScope(null);
    setTimeout(fit, 100);
  };

  // --- Keyboard ---

  const shortcuts = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || panel || dialog || monitor) return;
    const key = e.key.toLowerCase();
    if (key === "s") {
      e.preventDefault();
      if (dirty && !busy) save();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable=true]")) return;
    if (key === "z" || key === "y") {
      e.preventDefault();
      if (key === "y" || e.shiftKey) history.redo();
      else history.undo();
    } else if (key === "c" && !window.getSelection()?.toString()) {
      const chosen = visible.filter((n) => n.selected);
      if (chosen.length) clipboard.current = { chosen, nodes, edges };
    } else if (key === "v" && clipboard.current) {
      // Pasting again continues from the last copy, so copies do not stack up.
      const copy = paste(clipboard.current.chosen, clipboard.current);
      clipboard.current = { ...copy, chosen: copy.nodes.filter((n) => n.selected) };
    } else if (key === "a") {
      e.preventDefault();
      const ids = new Set(visible.map((n) => n.id));
      setNodes((all) => all.map((n) => ({ ...n, selected: ids.has(n.id) })));
    }
  };
  const shortcutsRef = useRef(shortcuts);
  shortcutsRef.current = shortcuts;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => shortcutsRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // --- Rendering ---

  const states = useMemo(() => {
    const byTask = Map.groupBy(runData?.tasks ?? [], (t) => t.task_id);
    return new Map(
      nodes.flatMap((n) => {
        const rows = byTask.get(result.task_ids[n.id]);
        return rows ? [[n.id, combine(rows.map((r) => r.state))] as const] : [];
      }),
    );
  }, [runData, nodes, result.task_ids]);
  const context: EditorState = {
    types: typeMap,
    issues: result.issues,
    connected: new Set(edges.map((e) => `${e.source}:${e.sourceHandle}`)),
    states,
    contents: (parent) => nodes.filter((n) => sameParent(n.data.parent, parent)),
    issuesInside: (id) => {
      const inside = withDescendants([id], nodes);
      return result.issues.filter(
        (i) => i.activity_id && i.activity_id !== id && inside.has(i.activity_id),
      );
    },
    enter,
    remove: (id) => remove([id]),
    copy: (id) =>
      paste(
        nodes.filter((n) => n.id === id),
        { nodes, edges },
      ),
    showCode: () => setPanel({ kind: "code" }),
    addAfter: (id, type) => {
      const source = nodes.find((n) => n.id === id)!;
      const beside = { x: source.position.x + NODE_WIDTH + 100, y: source.position.y };
      add(type, freeSpot(beside, visible), { source: id, condition: "success" });
    },
  };
  const selection = visible.filter((n) => n.selected);
  const node = selection.length === 1 ? selection[0] : undefined;
  const name = settings.name || settings.id;
  const otherPipelines = pipelines.filter((p) => p.id !== settings.id);
  const around = node ? containers(node.data.parent, nodes) : [];
  const upstream = new Set(
    [node, ...around].flatMap((n) => (n ? [...reachable(edges, n.id, "up")] : [])),
  );
  const loop = around.find((n) => n.data.type === "foreach");
  const inLoop = loop ? withDescendants([loop.id], nodes) : new Set<string>();
  const path = [...containers(current, nodes)].reverse();
  const openExpression = (value: string, apply: (value: string) => void) =>
    setPanel({ kind: "expression", value, apply });

  return (
    <EditorContext value={context}>
      <div className="titlebar">
        <PipelineFilled className="logo" />
        <span className="product">AirflowFactory</span>
        <Menu>
          <MenuTrigger>
            <Button appearance="subtle" icon={<ChevronDownRegular />} iconPosition="after">
              {name}
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<AddRegular />} onClick={() => leave(props.onNew)}>
                Nieuwe pipeline
              </MenuItem>
              <MenuItem icon={<RenameRegular />} onClick={() => setDialog({ kind: "rename" })}>
                Naam wijzigen
              </MenuItem>
              <MenuItem
                icon={<DeleteRegular />}
                disabled={!stored}
                onClick={() => setDialog({ kind: "delete" })}
              >
                Verwijderen
              </MenuItem>
              {otherPipelines.length > 0 && <MenuDivider />}
              {otherPipelines.map((p) => (
                <MenuItem
                  key={p.id}
                  icon={<PipelineFilled className="logo" />}
                  onClick={() => leave(() => props.onOpen(p.id))}
                >
                  {p.name}
                </MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
        <span className="save-state">
          {dirty ? "Niet-opgeslagen wijzigingen" : stored ? "Opgeslagen" : ""}
        </span>
        <span className="spacer" />
        {starting && (
          <>
            <Spinner size="tiny" label="Wachten tot Airflow de DAG inleest…" />
            <Button
              size="small"
              onClick={() => {
                startToken.current += 1;
                setStarting(false);
                setBusy(false);
              }}
            >
              Annuleren
            </Button>
          </>
        )}
        {engine === "loading" && <Spinner size="tiny" label="DAG-generator laden…" />}
        {engine === "failed" && (
          <Badge color="danger" appearance="tint">
            Validatie is niet bereikbaar; herlaad de pagina
          </Badge>
        )}
        {DEMO && (
          <Tooltip
            content="Alles draait in je browser. Er wordt niets verstuurd; pipelines blijven alleen op dit apparaat bewaard."
            relationship="description"
          >
            <Badge appearance="tint" size="large" tabIndex={0}>
              Demo
            </Badge>
          </Tooltip>
        )}
      </div>
      <Ribbon
        busy={busy}
        dirty={dirty}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        canPublish={client.canPublish}
        miniMap={miniMap}
        onSave={save}
        onExport={() =>
          download(
            `${settings.id}.json`,
            JSON.stringify(JSON.parse(snapshot), null, 2),
            "application/json",
          )
        }
        onImport={() => fileInput.current?.click()}
        onSettings={() => select(null)}
        onUndo={history.undo}
        onRedo={history.redo}
        onValidate={() => withCode(() => setPanel({ kind: "validation" }))}
        onSchedule={() => setPanel({ kind: "schedule" })}
        onCode={() => setPanel({ kind: "code" })}
        onDownload={downloadDag}
        onPublish={publish}
        runBlocked={runBlocked}
        onRun={openRun}
        onHistory={() => setMonitor({ pipeline: settings.id })}
        onMonitor={() => setMonitor({ pipeline: null })}
        onAdd={(type) => add(type)}
        onFit={fit}
        onAlign={align}
        onMiniMap={() => setMiniMap(!miniMap)}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) importFile(file);
        }}
      />
      <main>
        <div
          ref={canvas}
          className="canvas"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData(DRAG_TYPE);
            if (!type) return;
            e.preventDefault();
            const point = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            add(type, { x: point.x - NODE_WIDTH / 2, y: point.y - 20 });
          }}
        >
          <ReactFlow
            nodes={visible}
            edges={visibleEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodesDelete={(deleted) => remove(deleted.map((n) => n.id))}
            onNodeDoubleClick={(_, n) => {
              const branch = branchesOf(typeMap.get(n.data.type), n.data.params)[0];
              if (branch) enter({ id: n.id, branch: branch.key });
            }}
            onConnect={connect}
            onConnectEnd={connectEnd}
            isValidConnection={(c) => !reachable(edges, c.target, "down").has(c.source)}
            onEdgeClick={(e, edge) =>
              setMenu({ kind: "edge", at: { x: e.clientX, y: e.clientY }, edge: edge.id })
            }
            onEdgeContextMenu={(e, edge) => {
              e.preventDefault();
              setMenu({ kind: "edge", at: { x: e.clientX, y: e.clientY }, edge: edge.id });
            }}
            connectionRadius={8}
            deleteKeyCode={["Delete", "Backspace"]}
            selectionMode={SelectionMode.Partial}
            multiSelectionKeyCode={["Control", "Meta", "Shift"]}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            // On an empty canvas the first drop would trigger the fit and jump.
            fitView={props.pipeline.activities.length > 0}
            fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} color="#d1d1d1" />
            {miniMap && <MiniMap pannable zoomable position="bottom-left" />}
          </ReactFlow>
          {current && (
            <nav className="path" aria-label="Container">
              <Button size="small" appearance="subtle" onClick={() => enter(null)}>
                {name}
              </Button>
              {path.map((container, index) => {
                const branch = path[index + 1]?.data.parent ?? current;
                const label = branchesOf(
                  typeMap.get(container.data.type),
                  container.data.params,
                ).find((b) => b.key === branch.branch)?.label;
                return (
                  <span key={container.id}>
                    <ChevronRightRegular />
                    <Button
                      size="small"
                      appearance="subtle"
                      aria-current={index === path.length - 1 ? "page" : undefined}
                      onClick={() => enter(branch)}
                    >
                      {container.data.name}: {label}
                    </Button>
                  </span>
                );
              })}
            </nav>
          )}
          {current && visible.length === 0 && (
            <div className="welcome">
              <p>Voeg hier de activiteiten van deze container toe.</p>
            </div>
          )}
          <CanvasControls nodes={nodes} onSelect={reveal} onAlign={align} onFit={fit} />
          {nodes.length === 0 && (
            <div className="welcome">
              <h2>Bouw een pipeline om je gegevens te verwerken</h2>
              <p>Sleep een activiteit uit het lint, of begin hier.</p>
              <div>
                <Menu>
                  <MenuTrigger>
                    <button type="button" className="start-card">
                      <AddRegular />
                      <strong>Pipeline-activiteit</strong>
                      <span>Begin met een leeg canvas</span>
                    </button>
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <ActivityMenuItems onPick={(type) => add(type)} />
                    </MenuList>
                  </MenuPopover>
                </Menu>
                <button type="button" className="start-card" onClick={loadSample}>
                  <BeakerRegular />
                  <strong>Oefenen met een voorbeeld</strong>
                  <span>Klantgegevens ophalen en verwerken</span>
                </button>
              </div>
            </div>
          )}
        </div>
        {node ? (
          <ActivityPane
            key={`${node.id}-${revision}`}
            node={node}
            issues={result.issues}
            pipelines={otherPipelines}
            onChange={(change) => changeNode(node.id, change)}
            onDynamic={openExpression}
          />
        ) : (
          <PipelinePane
            key={`pipeline-${revision}`}
            settings={settings}
            issues={result.issues}
            runKey={runRef?.id ?? ""}
            output={
              runRef ? (
                <RunDetails
                  key={runRef.id}
                  target={runRef}
                  airflowUrl={props.config.airflow_url}
                  onError={(text) => notify(text, "error")}
                  onRestart={followRun}
                />
              ) : (
                <p className="hint">Kies Uitvoeren om hier het verloop van een run te volgen.</p>
              )
            }
            onChange={(change) => setSettings((s) => ({ ...s, ...change }))}
          />
        )}
      </main>

      {monitor && (
        <Monitor
          pipelines={pipelines}
          initial={pipelines.some((p) => p.id === monitor.pipeline) ? monitor.pipeline : null}
          airflowUrl={props.config.airflow_url}
          onClose={() => setMonitor(null)}
          onError={(text) => notify(text, "error")}
          onOpenPipeline={(id) => {
            if (id === settings.id) setMonitor(null);
            else leave(() => props.onOpen(id));
          }}
        />
      )}
      {menu?.kind === "next" && (
        <PointMenu at={menu.at} onClose={() => setMenu(null)}>
          <ActivityMenuItems
            onPick={(type) => {
              const point = flow.screenToFlowPosition(menu.at);
              add(type, { x: point.x, y: point.y - NODE_HEIGHT / 2 }, menu);
              setMenu(null);
            }}
          />
        </PointMenu>
      )}
      {menu?.kind === "edge" && (
        <PointMenu at={menu.at} onClose={() => setMenu(null)}>
          {[
            ...CONDITION_KEYS.map((condition) => (
              <MenuItem
                key={condition}
                icon={<span className="dot" style={{ background: CONDITIONS[condition].color }} />}
                onClick={() => {
                  setEdges((all) =>
                    all.map((e) =>
                      e.id === menu.edge ? toEdge({ ...toDependency(e), condition }) : e,
                    ),
                  );
                  setMenu(null);
                }}
              >
                {CONDITIONS[condition].label}
              </MenuItem>
            )),
            <MenuItem
              key="delete"
              icon={<DeleteRegular />}
              onClick={() => {
                setEdges((all) => all.filter((e) => e.id !== menu.edge));
                setMenu(null);
              }}
            >
              Verbinding verwijderen
            </MenuItem>,
          ]}
        </PointMenu>
      )}

      {panel?.kind === "validation" && (
        <ValidationPanel
          result={result}
          nodes={nodes}
          onClose={() => setPanel(null)}
          onSelect={(id) => {
            setPanel(null);
            reveal(id);
          }}
        />
      )}
      {panel?.kind === "code" && (
        <CodePanel
          fileName={`${settings.id}.py`}
          result={result}
          onDownload={downloadDag}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === "schedule" && (
        <SchedulePanel
          settings={settings}
          onClose={() => setPanel(null)}
          onApply={(change) => {
            setSettings((s) => ({ ...s, ...change }));
            setPanel(null);
          }}
        />
      )}
      {panel?.kind === "run" && (
        <RunPanel
          parameters={settings.parameters}
          nodes={nodes}
          types={typeMap}
          dirty={dirty || !stored}
          scheduled={settings.schedule !== null}
          onStart={start}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === "expression" && (
        <ExpressionPanel
          value={panel.value}
          parameters={settings.parameters.map((p) => p.name).filter(Boolean)}
          upstream={nodes
            .filter(
              (n) =>
                n.id !== node?.id &&
                upstream.has(n.id) &&
                result.task_ids[n.id] &&
                n.data.active &&
                typeMap.get(n.data.type)?.has_output &&
                !(n.data.type === "sql" && !n.data.params.push_result),
            )
            .map((n) => ({
              name: n.data.name,
              taskId: result.task_ids[n.id],
              sameItem: inLoop.has(n.id),
            }))}
          isFilter={node?.data.type === "filter"}
          loop={loop ? (result.task_ids[loop.id] ?? null) : null}
          pipelineId={settings.id}
          run={runRef}
          onClose={() => setPanel(null)}
          onApply={(value) => {
            panel.apply(value);
            setPanel(null);
          }}
        />
      )}

      {dialog?.kind === "rename" && (
        <NameDialog
          title="Naam wijzigen"
          action="Wijzigen"
          initial={name}
          hint={`De DAG-ID blijft ${settings.id}, zodat de geschiedenis in Airflow behouden blijft.`}
          onClose={() => setDialog(null)}
          onSubmit={(next) => {
            setSettings((s) => ({ ...s, name: next }));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteDialog
          name={name}
          published={pipelines.some((p) => p.id === settings.id && p.published)}
          onClose={() => setDialog(null)}
          onDelete={() => props.onDelete(settings.id)}
        />
      )}
      {dialog?.kind === "unsaved" && (
        <UnsavedDialog
          onClose={() => setDialog(null)}
          onDiscard={() => {
            setDialog(null);
            dialog.then();
          }}
          onSave={() => {
            setDialog(null);
            run(async () => {
              await store();
              dialog.then();
            });
          }}
        />
      )}
      <Toaster toasterId={toaster} position="top-end" />
    </EditorContext>
  );
}
