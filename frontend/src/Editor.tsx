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
import { ActivityMenuItems, ActivityNodeView, EditorContext, type EditorState } from "./ActivityNode";
import type { ActivityType, CheckResult, Condition, Pipeline, PipelineSummary, Settings } from "./api";
import { ActivityPane, PipelinePane } from "./BottomPane";
import { CanvasControls, MAX_ZOOM, MIN_ZOOM } from "./CanvasControls";
import { client, DEMO } from "./client";
import { DeleteDialog, NameDialog, UnsavedDialog } from "./dialogs";
import {
  type ActivityData,
  type ActivityNode,
  autoLayout,
  CONDITION_KEYS,
  CONDITIONS,
  DRAG_TYPE,
  duplicate,
  freeSpot,
  newNode,
  NODE_HEIGHT,
  NODE_WIDTH,
  type Point,
  reachable,
  toActivity,
  toDependency,
  toEdge,
  toNode,
} from "./graph";

import { CodePanel, ExpressionPanel, SchedulePanel, ValidationPanel } from "./panels";
import { PointMenu, Ribbon } from "./Ribbon";
import { SAMPLE } from "./sample";
import { useHistory } from "./useHistory";

const NODE_TYPES = { activity: ActivityNodeView };
const EMPTY: CheckResult = { issues: [], task_ids: {}, code: null };

type Panel =
  | { kind: "validation" | "code" | "schedule" }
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
  const [revision, setRevision] = useState(0); // remounts the pane after undo
  const clipboard = useRef<{ nodes: ActivityNode[]; edges: Edge[] } | null>(null);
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

  // --- Canvas editing ---

  const select = (id: string | null) => {
    setNodes((all) => all.map((n) => ({ ...n, selected: n.id === id })));
    setEdges((all) => all.map((e) => ({ ...e, selected: false })));
  };
  const reveal = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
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
    let position = at;
    if (!position) {
      const box = canvas.current!.getBoundingClientRect();
      const corner = flow.screenToFlowPosition({ x: box.left + 60, y: box.top + 60 });
      const selected = nodes.find((n) => n.selected);
      position = freeSpot(
        selected
          ? { x: selected.position.x + NODE_WIDTH + 100, y: selected.position.y }
          : corner,
        nodes,
      );
    }
    const node = newNode(definition, position, nodes);
    setNodes((all) => [
      ...all.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    scrollIntoView(position);
    if (from) setEdges((all) => [...all, toEdge({ ...from, target: node.id })]);
  };
  const remove = (ids: Set<string>) => {
    setNodes((all) => all.filter((n) => !ids.has(n.id)));
    setEdges((all) => all.filter((e) => !ids.has(e.source) && !ids.has(e.target)));
  };
  const paste = (copied: ActivityNode[], links: Edge[]) => {
    const copy = duplicate(copied, links, nodes);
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
    setNodes((all) => autoLayout(all, edges));
    setTimeout(fit, 50);
  };
  const changeNode = (id: string, change: Partial<ActivityData>) =>
    setNodes((all) =>
      all.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...change } } : n)),
    );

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
  const loadSample = () => {
    restore(JSON.stringify({ ...settings, ...SAMPLE }));
    setTimeout(fit, 100);
  };

  // --- Keyboard ---

  const shortcuts = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || panel || dialog) return;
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
      const copied = nodes.filter((n) => n.selected);
      if (copied.length) clipboard.current = { nodes: copied, edges };
    } else if (key === "v" && clipboard.current) {
      // Pasting again continues from the last copy, so copies do not stack up.
      clipboard.current = paste(clipboard.current.nodes, clipboard.current.edges);
    } else if (key === "a") {
      e.preventDefault();
      setNodes((all) => all.map((n) => ({ ...n, selected: true })));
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

  const typeMap = useMemo(() => new Map(types.map((t) => [t.type, t])), [types]);
  const context: EditorState = {
    types: typeMap,
    issues: result.issues,
    connected: new Set(edges.map((e) => `${e.source}:${e.sourceHandle}`)),
    remove: (id) => remove(new Set([id])),
    copy: (id) => paste(nodes.filter((n) => n.id === id), []),
    showCode: () => setPanel({ kind: "code" }),
    addAfter: (id, type) => {
      const source = nodes.find((n) => n.id === id)!;
      const beside = { x: source.position.x + NODE_WIDTH + 100, y: source.position.y };
      add(type, freeSpot(beside, nodes), { source: id, condition: "success" });
    },
  };
  const selection = nodes.filter((n) => n.selected);
  const node = selection.length === 1 ? selection[0] : undefined;
  const name = settings.name || settings.id;
  const otherPipelines = pipelines.filter((p) => p.id !== settings.id);
  const upstream = node ? reachable(edges, node.id, "up") : new Set<string>();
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
        onExport={() => download(`${settings.id}.json`, JSON.stringify(JSON.parse(snapshot), null, 2), "application/json")}
        onImport={() => fileInput.current?.click()}
        onSettings={() => select(null)}
        onUndo={history.undo}
        onRedo={history.redo}
        onValidate={() => withCode(() => setPanel({ kind: "validation" }))}
        onSchedule={() => setPanel({ kind: "schedule" })}
        onCode={() => setPanel({ kind: "code" })}
        onDownload={downloadDag}
        onPublish={publish}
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
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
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
            onChange={(change) => setSettings((s) => ({ ...s, ...change }))}
          />
        )}
      </main>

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
      {panel?.kind === "expression" && (
        <ExpressionPanel
          value={panel.value}
          parameters={settings.parameters.map((p) => p.name).filter(Boolean)}
          upstream={nodes
            .filter((n) => n.id !== node?.id && upstream.has(n.id) && result.task_ids[n.id])
            .map((n) => ({ name: n.data.name, taskId: result.task_ids[n.id] }))}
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
