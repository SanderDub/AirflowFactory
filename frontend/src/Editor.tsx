import {
  Background,
  type Connection,
  Controls,
  type Edge,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "@xyflow/react";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type ActivityType,
  api,
  type Condition,
  type Pipeline,
  type PipelineSummary,
  type Settings,
  type ValidationResult,
} from "./api";
import { ActivityNodeView, EditorContext } from "./ActivityNode";
import { LANGUAGES } from "./fields";
import {
  type ActivityData,
  type ActivityNode,
  createsCycle,
  newActivity,
  toActivity,
  toDependency,
  toEdge,
  toNode,
} from "./graph";
import { ActivityProperties, EdgeProperties, PipelineProperties } from "./Properties";

const NODE_TYPES = { activity: ActivityNodeView };
const DRAG_TYPE = "application/x-activity-type";

export function Editor(props: {
  pipeline: Pipeline;
  types: ActivityType[];
  pipelines: PipelineSummary[];
  onDirty: (dirty: boolean) => void;
  onStored: () => void;
  onDelete: () => void;
}) {
  const { types, onDirty } = props;
  const [settings, setSettings] = useState<Settings>(() => {
    const { activities: _a, dependencies: _d, ...rest } = props.pipeline;
    return rest;
  });
  const [nodes, setNodes, onNodesChange] = useNodesState(props.pipeline.activities.map(toNode));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    props.pipeline.dependencies.map(toEdge),
  );
  const [result, setResult] = useState<ValidationResult>({ issues: [], code: null });
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const flow = useReactFlow<ActivityNode, Edge>();

  // A string, so that selecting or measuring nodes does not count as a change.
  const serialized = useMemo(
    () =>
      JSON.stringify({
        ...settings,
        activities: nodes.map(toActivity),
        dependencies: edges.map(toDependency),
      } satisfies Pipeline),
    [settings, nodes, edges],
  );
  const [saved, setSaved] = useState(serialized);
  const dirty = serialized !== saved;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      api.validate(JSON.parse(serialized)).then(
        (r) => !stale && setResult(r),
        (e: Error) =>
          !stale &&
          setResult({ issues: [{ message: e.message, activity_id: null, field: null }], code: null }),
      );
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [serialized]);

  const context = useMemo(
    () => ({ types: new Map(types.map((t) => [t.type, t])), issues: result.issues }),
    [types, result.issues],
  );
  const categories = [...new Set(types.map((t) => t.category))];

  const add = (type: string, position: { x: number; y: number }) => {
    const definition = context.types.get(type);
    if (!definition) return;
    const node = toNode(newActivity(definition, position, new Set(nodes.map((n) => n.data.name))));
    setNodes((all) => [
      ...all.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    setEdges((all) => all.map((e) => ({ ...e, selected: false })));
  };

  // One edge per pair: connecting again replaces the condition.
  const connect = useCallback(
    (c: Connection) => {
      const edge = toEdge(toDependency({ ...c, id: "" }));
      setEdges((all) => [...all.filter((e) => e.id !== edge.id), edge]);
    },
    [setEdges],
  );

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ text: await action(), error: false });
    } catch (e) {
      setNotice({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    await api.save(JSON.parse(serialized));
    setSaved(serialized);
    props.onStored();
    return "Concept opgeslagen.";
  };
  const publish = async () => {
    await save();
    await api.publish(settings.id);
    props.onStored();
    return "Gepubliceerd: Airflow pakt de DAG bij de volgende scan op.";
  };

  const node = nodes.find((n) => n.selected);
  const edge = node ? undefined : edges.find((e) => e.selected);
  const changeNode = (id: string, change: Partial<ActivityData>) =>
    setNodes((all) =>
      all.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...change } } : n)),
    );
  const changeEdge = (id: string, condition: Condition) =>
    setEdges((all) =>
      all.map((e) =>
        e.id === id
          ? { ...toEdge({ source: e.source, target: e.target, condition }), selected: true }
          : e,
      ),
    );

  return (
    <EditorContext value={context}>
      <aside className="palette">
        <h2>Activiteiten</h2>
        {categories.map((category) => (
          <div key={category}>
            <h3>{category}</h3>
            {types
              .filter((t) => t.category === category)
              .map((t) => (
                <button
                  type="button"
                  key={t.type}
                  draggable
                  title={`${t.description} Sleep naar het canvas, of dubbelklik.`}
                  onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, t.type)}
                  onDoubleClick={() => add(t.type, { x: 40, y: 40 + nodes.length * 90 })}
                >
                  <span aria-hidden>{t.icon}</span> {t.label}
                </button>
              ))}
          </div>
        ))}
      </aside>
      <main>
        <div className="toolbar">
          <strong>
            {settings.id}
            {dirty && " •"}
          </strong>
          <button type="button" disabled={busy || !dirty} onClick={() => run(save)}>
            Opslaan
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || result.issues.length > 0}
            title={result.issues.length ? "Los eerst de problemen op" : undefined}
            onClick={() => run(publish)}
          >
            Publiceren
          </button>
          <button type="button" aria-pressed={showCode} onClick={() => setShowCode(!showCode)}>
            {"</>"} DAG-code
          </button>
          <button type="button" className="danger" disabled={busy} onClick={props.onDelete}>
            Verwijderen
          </button>
          {notice && (
            <span role="status" className={notice.error ? "field-error" : "ok"}>
              {notice.text}
            </span>
          )}
        </div>
        <div className="workspace">
          <div
            className="canvas"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              add(
                e.dataTransfer.getData(DRAG_TYPE),
                flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
              );
            }}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={connect}
              isValidConnection={(c) => !createsCycle(edges, c.source, c.target)}
              deleteKeyCode={["Delete", "Backspace"]}
              // On an empty canvas the first drop would trigger the fit and jump.
              fitView={props.pipeline.activities.length > 0}
              fitViewOptions={{ maxZoom: 1 }}
            >
              <Background />
              <Controls />
              <MiniMap pannable />
            </ReactFlow>
            {nodes.length === 0 && (
              <div className="empty">Sleep een activiteit hierheen om te beginnen</div>
            )}
          </div>
          {showCode && (
            <div className="code">
              {result.code ? (
                <CodeMirror value={result.code} extensions={LANGUAGES.python} readOnly />
              ) : (
                <p>De code verschijnt zodra alle problemen zijn opgelost.</p>
              )}
            </div>
          )}
        </div>
        {result.issues.length > 0 && (
          <details className="issues">
            <summary>
              {result.issues.length === 1 ? "1 probleem" : `${result.issues.length} problemen`}
            </summary>
            <ul>
              {result.issues.map((issue, index) => (
                <li key={index}>
                  {issue.activity_id && (
                    <strong>{nodes.find((n) => n.id === issue.activity_id)?.data.name}: </strong>
                  )}
                  {issue.message}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="properties">
          {node ? (
            <ActivityProperties
              key={node.id}
              node={node}
              definition={context.types.get(node.data.type)}
              issues={result.issues}
              pipelineIds={props.pipelines.map((p) => p.id).filter((id) => id !== settings.id)}
              onChange={(change) => changeNode(node.id, change)}
            />
          ) : edge ? (
            <EdgeProperties edge={edge} onChange={(c) => changeEdge(edge.id, c)} />
          ) : (
            <PipelineProperties
              settings={settings}
              issues={result.issues}
              onChange={(change) => setSettings((s) => ({ ...s, ...change }))}
            />
          )}
        </div>
      </main>
    </EditorContext>
  );
}
