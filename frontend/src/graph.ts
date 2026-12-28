// Conversion between the pipeline spec and what React Flow draws, plus graph helpers.

import { type Edge, MarkerType, type Node } from "@xyflow/react";
import type { Activity, ActivityType, Case, Condition, Dependency, Parent } from "./api";

export type ActivityData = Omit<Activity, "id" | "position"> & Record<string, unknown>;
export type ActivityNode = Node<ActivityData, "activity">;
export type Point = { x: number; y: number };

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 104;
export const DRAG_TYPE = "application/x-activity-type";

export const CONDITIONS: Record<Condition, { label: string; color: string }> = {
  success: { label: "Bij slagen", color: "#107c10" },
  failure: { label: "Bij mislukken", color: "#c50f1f" },
  completion: { label: "Bij voltooiing", color: "#0f6cbd" },
};
export const CONDITION_KEYS = Object.keys(CONDITIONS) as Condition[];

export function toNode({ id, position, ...data }: Activity): ActivityNode {
  return { id, position, type: "activity", data };
}

export function toActivity({ id, position, data }: ActivityNode): Activity {
  return { ...data, id, position: { x: Math.round(position.x), y: Math.round(position.y) } };
}

export function toEdge({ source, target, condition }: Dependency): Edge {
  const { color } = CONDITIONS[condition];
  return {
    id: `${source}-${target}`,
    source,
    target,
    sourceHandle: condition,
    style: { stroke: color },
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
  };
}

export function toDependency(edge: Edge): Dependency {
  return {
    source: edge.source,
    target: edge.target,
    condition: (edge.sourceHandle ?? "success") as Condition,
  };
}

// Not crypto.randomUUID: that is unavailable over plain http on a LAN.
const newId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** `Notebook` -> `Notebook1`, counting on from names already in use. */
function freeName(base: string, nodes: ActivityNode[]): string {
  const taken = new Set(nodes.map((n) => n.data.name.toLowerCase()));
  let number = 1;
  while (taken.has(`${base}${number}`.toLowerCase())) number += 1;
  return `${base}${number}`;
}

export function newNode(
  type: ActivityType,
  position: Point,
  nodes: ActivityNode[],
  parent: Parent | null,
): ActivityNode {
  return toNode({
    id: newId(),
    name: freeName(type.label, nodes),
    type: type.type,
    description: "",
    active: true,
    parent,
    position,
    params: Object.fromEntries(type.fields.map((f) => [f.name, f.default])),
    retries: 0,
    retry_delay_seconds: 30,
    timeout_seconds: 12 * 3600,
  });
}

/** The branches of a container; a Switch also has one for each of its cases. */
export function branchesOf(
  type: ActivityType | undefined,
  params: Activity["params"],
): ActivityType["branches"] {
  if (!type) return [];
  const cases = type.type === "switch" ? ((params.cases as Case[] | undefined) ?? []) : [];
  return [
    ...cases.map((c) => ({ key: c.key, label: c.value || "(leeg)" })),
    ...type.branches,
  ];
}

export const sameParent = (a: Parent | null, b: Parent | null) =>
  a?.id === b?.id && a?.branch === b?.branch;

/** The given activities plus everything inside them. */
export function withDescendants(ids: Iterable<string>, nodes: ActivityNode[]): Set<string> {
  const found = new Set(ids);
  let size: number;
  do {
    size = found.size;
    for (const n of nodes) if (n.data.parent && found.has(n.data.parent.id)) found.add(n.id);
  } while (found.size > size);
  return found;
}

/** The containers around an activity or scope, innermost first. */
export function containers(parent: Parent | null, nodes: ActivityNode[]): ActivityNode[] {
  const found: ActivityNode[] = [];
  let current = parent;
  while (current) {
    const container = nodes.find((n) => n.id === current!.id);
    if (!container || found.includes(container)) break;
    found.push(container);
    current = container.data.parent;
  }
  return found;
}

/** Copies nodes, with their contents and the connections between them, into a scope. */
export function duplicate(
  chosen: ActivityNode[],
  source: { nodes: ActivityNode[]; edges: Edge[] },
  existing: ActivityNode[],
  parent: Parent | null,
): { nodes: ActivityNode[]; edges: Edge[] } {
  const { edges } = source;
  const included = withDescendants(chosen.map((n) => n.id), source.nodes);
  const top = new Set(chosen.map((n) => n.id));
  const copied = source.nodes.filter((n) => included.has(n.id));
  const ids = new Map(copied.map((n) => [n.id, newId()]));
  const all = [...existing];
  const nodes = copied.map((n) => {
    const node: ActivityNode = {
      id: ids.get(n.id)!,
      type: "activity",
      selected: top.has(n.id),
      position: top.has(n.id) ? { x: n.position.x + 40, y: n.position.y + 40 } : n.position,
      data: {
        ...structuredClone(n.data),
        parent: top.has(n.id)
          ? parent
          : { id: ids.get(n.data.parent!.id)!, branch: n.data.parent!.branch },
        name: freeName(`${n.data.name.replace(/_kopie\d*$/, "")}_kopie`, all),
      },
    };
    all.push(node);
    return node;
  });
  return {
    nodes,
    edges: edges
      .map(toDependency)
      .filter((d) => ids.has(d.source) && ids.has(d.target))
      .map((d) => toEdge({ ...d, source: ids.get(d.source)!, target: ids.get(d.target)! })),
  };
}

const heightOf = (n: ActivityNode) => n.measured?.height ?? NODE_HEIGHT;

/** Moves a point down until a new activity fits there. */
export function freeSpot(start: Point, nodes: ActivityNode[]): Point {
  const spot = { ...start };
  const overlaps = () =>
    nodes.some(
      (n) =>
        Math.abs(n.position.x - spot.x) < NODE_WIDTH + 20 &&
        spot.y < n.position.y + heightOf(n) + 10 &&
        spot.y + NODE_HEIGHT + 10 > n.position.y,
    );
  while (overlaps()) spot.y += 30;
  return spot;
}

/** Everything reachable from `start`, in the given direction, including `start`. */
export function reachable(edges: Edge[], start: string, direction: "up" | "down"): Set<string> {
  const [from, to] = direction === "down" ? (["source", "target"] as const) : (["target", "source"] as const);
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...edges.filter((e) => e[from] === current).map((e) => e[to]));
  }
  return seen;
}

/** Auto-align: columns by depth, ordered by the average row of their predecessors. */
export function autoLayout(nodes: ActivityNode[], edges: Edge[]): ActivityNode[] {
  const depth = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (let round = 0; round < nodes.length; round += 1) {
    let changed = false;
    for (const e of edges) {
      const next = (depth.get(e.source) ?? 0) + 1;
      if (next > (depth.get(e.target) ?? 0)) {
        depth.set(e.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const position = new Map<string, Point>();
  const last = Math.max(0, ...depth.values());
  for (let column = 0; column <= last; column += 1) {
    const rows = nodes
      .filter((n) => depth.get(n.id) === column)
      .map((n) => {
        const above = edges.filter((e) => e.target === n.id).map((e) => position.get(e.source)?.y ?? 0);
        const y = above.length ? above.reduce((a, b) => a + b, 0) / above.length : n.position.y;
        return { id: n.id, y, current: n.position.y, height: heightOf(n) };
      })
      .sort((a, b) => a.y - b.y || a.current - b.current);
    // Center the column on the average row of its predecessors.
    const span = rows.slice(0, -1).reduce((sum, row) => sum + row.height + 40, 0);
    let y = column === 0 ? 0 : (rows[0].y + rows[rows.length - 1].y) / 2 - span / 2;
    for (const row of rows) {
      position.set(row.id, { x: column * (NODE_WIDTH + 100), y });
      y += row.height + 40;
    }
  }
  return nodes.map((n) => ({ ...n, position: position.get(n.id)! }));
}
