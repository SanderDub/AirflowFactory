import {
  ArrowRepeatAllFilled,
  BranchForkFilled,
  DatabaseSearchFilled,
  CodePyRectangle16Filled,
  DatabaseFilled,
  type FluentIcon,
  GlobeFilled,
  LayerDiagonalFilled,
  NotebookFilled,
  PipelineFilled,
  QuestionCircleFilled,
  TimerFilled,
  WindowConsoleFilled,
} from "@fluentui/react-icons";
import type { ActivityType } from "./api";

const ICONS: Record<string, FluentIcon> = {
  notebook: NotebookFilled,
  database: DatabaseFilled,
  lookup: DatabaseSearchFilled,
  transform: LayerDiagonalFilled,
  python: CodePyRectangle16Filled,
  terminal: WindowConsoleFilled,
  pipeline: PipelineFilled,
  web: GlobeFilled,
  wait: TimerFilled,
  foreach: ArrowRepeatAllFilled,
  if: BranchForkFilled,
};

export function ActivityIcon({ type, size = 20 }: { type?: ActivityType; size?: number }) {
  const Icon = ICONS[type?.icon ?? ""] ?? QuestionCircleFilled;
  return <Icon style={{ color: type?.color, fontSize: size, width: size, height: size }} />;
}
