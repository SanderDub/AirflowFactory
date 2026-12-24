// Conversion between the pipeline spec and what React Flow draws.

import { type Edge, MarkerType, type Node } from "@xyflow/react";
import type { Activity, ActivityType, Condition, Dependency } from "./api";

export type ActivityData = Omit<Activity, "id" | "position"> & Record<string, unknown>;
export type ActivityNode = Node<ActivityData, "activity">;

export const CONDITIONS: Record<Condition, { label: string; color: string }> = {
  success: { label: "Bij succes", color: "#2b8a3e" },
  failure: { label: "Bij fout", color: "#c92a2a" },
  completion: { label: "Altijd (na afronding)", color: "#1971c2" },
};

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
    style: { stroke: color, strokeWidth: 2 },
    markerEnd: { type: MarkerType.ArrowClosed, color },
  };
}

export function toDependency(edge: Edge): Dependency {
  return {
    source: edge.source,
    target: edge.target,
    condition: (edge.sourceHandle ?? "success") as Condition,
  };
}

export function newActivity(
  definition: ActivityType,
  position: { x: number; y: number },
  taken: Set<string>,
): Activity {
  let number = 1;
  while (taken.has(`${definition.type}_${number}`)) number += 1;
  return {
    // Not crypto.randomUUID: that is unavailable over plain http on a LAN.
    id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    name: `${definition.type}_${number}`,
    type: definition.type,
    position,
    params: Object.fromEntries(definition.fields.map((f) => [f.name, f.default])),
    retries: 0,
    retry_delay_minutes: 5,
    timeout_minutes: null,
  };
}

/** Would adding source -> target close a loop? */
export function createsCycle(edges: Edge[], source: string, target: string): boolean {
  const queue = [target];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...edges.filter((e) => e.source === current).map((e) => e.target));
  }
  return false;
}
