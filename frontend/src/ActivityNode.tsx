import { Handle, type NodeProps, Position } from "@xyflow/react";
import { createContext, useContext } from "react";
import type { ActivityType, Condition, Issue } from "./api";
import { type ActivityNode, CONDITIONS } from "./graph";

export const EditorContext = createContext<{
  types: Map<string, ActivityType>;
  issues: Issue[];
}>({ types: new Map(), issues: [] });

export function ActivityNodeView({ id, data, selected }: NodeProps<ActivityNode>) {
  const { types, issues } = useContext(EditorContext);
  const definition = types.get(data.type);
  const errors = issues.filter((i) => i.activity_id === id);
  return (
    <div
      className={`node ${selected ? "selected" : ""} ${errors.length ? "invalid" : ""}`}
      style={{ borderTopColor: definition?.color ?? "#868e96" }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="node-type">{definition?.label ?? data.type}</div>
      <div className="node-name">
        <span aria-hidden>{definition?.icon ?? "❓"}</span> {data.name || "(geen naam)"}
      </div>
      {errors.length > 0 && (
        <span className="node-error" title={errors.map((e) => e.message).join("\n")}>
          !
        </span>
      )}
      {(Object.keys(CONDITIONS) as Condition[]).map((condition, index) => (
        <Handle
          key={condition}
          id={condition}
          type="source"
          position={Position.Right}
          title={CONDITIONS[condition].label}
          style={{ top: `${25 + index * 25}%`, background: CONDITIONS[condition].color }}
        />
      ))}
    </div>
  );
}
