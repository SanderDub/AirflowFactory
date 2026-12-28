import {
  Button,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tooltip,
} from "@fluentui/react-components";
import {
  ArrowCircleRightFilled,
  ArrowRightFilled,
  CheckmarkFilled,
  CodeRegular,
  CopyRegular,
  DeleteRegular,
  DismissFilled,
  EditRegular,
} from "@fluentui/react-icons";
import { Handle, type NodeProps, Position, useConnection } from "@xyflow/react";
import { createContext, useContext } from "react";
import type { ActivityType, Condition, Issue, Parent, TaskState } from "./api";
import { type ActivityNode, CONDITION_KEYS, CONDITIONS, branchesOf } from "./graph";
import { ActivityIcon } from "./icons";
import { StateIcon } from "./runs";

export interface EditorState {
  types: Map<string, ActivityType>;
  issues: Issue[];
  issuesInside(id: string): Issue[];
  /** Conditions in use, as `<activity id>:<condition>`. */
  connected: Set<string>;
  /** The state per activity id in the run that is being shown. */
  states: Map<string, TaskState>;
  /** What a container holds. */
  contents(parent: Parent): ActivityNode[];
  /** Shows the inside of a container on the canvas. */
  enter(parent: Parent): void;
  remove(id: string): void;
  copy(id: string): void;
  showCode(): void;
  addAfter(id: string, type: string): void;
}

export const EditorContext = createContext<EditorState>(null!);

const CONDITION_ICONS: Record<Condition, typeof CheckmarkFilled> = {
  success: CheckmarkFilled,
  failure: DismissFilled,
  completion: ArrowRightFilled,
};

export function ActivityMenuItems({ onPick }: { onPick: (type: string) => void }) {
  const { types } = useContext(EditorContext);
  return [...types.values()].map((t) => (
    <MenuItem key={t.type} icon={<ActivityIcon type={t} />} onClick={() => onPick(t.type)}>
      {t.label}
    </MenuItem>
  ));
}

export function ActivityNodeView({ id, data, selected }: NodeProps<ActivityNode>) {
  const editor = useContext(EditorContext);
  const connecting = useConnection((c) => c.inProgress && c.fromNode.id !== id);
  const definition = editor.types.get(data.type);
  const state = editor.states.get(id);
  const own = editor.issues.filter((i) => i.activity_id === id);
  const errors = definition?.branches.length ? [...own, ...editor.issuesInside(id)] : own;
  return (
    <div className={`node ${selected ? "selected" : ""} ${data.active ? "" : "inactive"}`}>
      {/* While connecting, the whole card is the drop target, as in Data Factory. */}
      <Handle
        type="target"
        position={Position.Left}
        isConnectableStart={false}
        className={`node-target ${connecting ? "connecting" : ""}`}
      />
      <div className="node-header">
        {definition?.label ?? data.type}
        {!data.active && " (gedeactiveerd)"}
      </div>
      <div className="node-body">
        <ActivityIcon type={definition} size={28} />
        <span className="node-name" title={data.name}>
          {data.name}
        </span>
        {state && <StateIcon state={state} />}
      </div>
      {branchesOf(definition, data.params).map((branch) => {
        const inside = editor.contents({ id, branch: branch.key });
        return (
          <div key={branch.key} className="node-branch">
            <span>{branch.label}</span>
            <span className="node-contents" title={inside.map((n) => n.data.name).join(", ")}>
              {inside.slice(0, 4).map((n) => (
                <ActivityIcon key={n.id} type={editor.types.get(n.data.type)} size={16} />
              ))}
              {inside.length > 4 && `+${inside.length - 4}`}
              {inside.length === 0 && "leeg"}
            </span>
            <Tooltip content={`${branch.label} bewerken`} relationship="label">
              <Button
                className="nodrag"
                appearance="subtle"
                size="small"
                icon={<EditRegular />}
                onClick={() => editor.enter({ id, branch: branch.key })}
              />
            </Tooltip>
          </div>
        );
      })}
      <div className="node-actions nodrag">
        <Tooltip content="Verwijderen" relationship="label">
          <Button
            appearance="subtle"
            size="small"
            icon={<DeleteRegular />}
            onClick={() => editor.remove(id)}
          />
        </Tooltip>
        <Tooltip content="Code weergeven" relationship="label">
          <Button
            appearance="subtle"
            size="small"
            icon={<CodeRegular />}
            onClick={editor.showCode}
          />
        </Tooltip>
        <Tooltip content="Klonen" relationship="label">
          <Button
            appearance="subtle"
            size="small"
            icon={<CopyRegular />}
            onClick={() => editor.copy(id)}
          />
        </Tooltip>
        <Menu>
          <MenuTrigger>
            <Tooltip content="Volgende activiteit toevoegen" relationship="label">
              <Button
                className="node-next"
                appearance="subtle"
                size="small"
                icon={<ArrowCircleRightFilled />}
              />
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <ActivityMenuItems onPick={(type) => editor.addAfter(id, type)} />
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
      {errors.length > 0 && (
        <span className="node-error" title={errors.map((e) => e.message).join("\n")}>
          {errors.length}
        </span>
      )}
      <div className="connectors">
        {CONDITION_KEYS.map((condition) => {
          const Icon = CONDITION_ICONS[condition];
          const used = editor.connected.has(`${id}:${condition}`);
          return (
            <Handle
              key={condition}
              id={condition}
              type="source"
              position={Position.Right}
              isConnectableEnd={false}
              title={`${CONDITIONS[condition].label}: sleep naar een andere activiteit`}
              className={`connector ${used || condition === "success" ? "always" : ""}`}
              style={{ color: CONDITIONS[condition].color }}
            >
              <Icon />
            </Handle>
          );
        })}
      </div>
    </div>
  );
}
