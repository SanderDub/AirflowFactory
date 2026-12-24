import {
  Button,
  Divider,
  Menu,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tab,
  TabList,
  Tooltip,
} from "@fluentui/react-components";
import {
  AddSquareMultipleRegular,
  ArrowDownloadRegular,
  ArrowExportRegular,
  ArrowImportRegular,
  ArrowRedoRegular,
  ArrowUndoRegular,
  CalendarLtrRegular,
  CheckmarkRegular,
  CloudArrowUpRegular,
  CodeRegular,
  DesktopPulseRegular,
  FlowchartRegular,
  HistoryRegular,
  MapRegular,
  PlayRegular,
  SaveRegular,
  SettingsRegular,
  ZoomFitRegular,
} from "@fluentui/react-icons";
import { type ReactElement, useContext, useState } from "react";
import { ActivityMenuItems, EditorContext } from "./ActivityNode";
import { DRAG_TYPE } from "./graph";
import { ActivityIcon } from "./icons";

export interface RibbonProps {
  busy: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canPublish: boolean;
  miniMap: boolean;
  onSave(): void;
  onExport(): void;
  onImport(): void;
  onSettings(): void;
  onUndo(): void;
  onRedo(): void;
  onValidate(): void;
  onSchedule(): void;
  onCode(): void;
  onDownload(): void;
  onPublish(): void;
  /** Why running is impossible, if it is. */
  runBlocked: string | null;
  onRun(): void;
  onHistory(): void;
  onMonitor(): void;
  onAdd(type: string): void;
  onFit(): void;
  onAlign(): void;
  onMiniMap(): void;
}

function IconAction(props: {
  label: string;
  icon: ReactElement;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={props.label} relationship="label">
      <Button
        appearance="subtle"
        icon={props.icon}
        disabled={props.disabled}
        onClick={props.onClick}
      />
    </Tooltip>
  );
}

export function Ribbon(props: RibbonProps) {
  const { types } = useContext(EditorContext);
  const [tab, setTab] = useState("home");
  const activities = [...types.values()].map((t) => (
    <Tooltip
      key={t.type}
      content={`${t.description} Klik om toe te voegen, of sleep naar het canvas.`}
      relationship="description"
    >
      <Button
        appearance="subtle"
        draggable
        icon={<ActivityIcon type={t} />}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, t.type);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => props.onAdd(t.type)}
      >
        {t.label}
      </Button>
    </Tooltip>
  ));
  const run = (
    <Tooltip
      content={props.runBlocked ?? "Voert de pipeline nu uit"}
      relationship="description"
    >
      <Button
        appearance="subtle"
        icon={<PlayRegular color="#107c10" />}
        disabledFocusable={props.busy || props.runBlocked !== null}
        onClick={props.onRun}
      >
        Uitvoeren
      </Button>
    </Tooltip>
  );
  const monitor = (
    <Button
      appearance="subtle"
      icon={<DesktopPulseRegular />}
      disabled={props.runBlocked !== null}
      onClick={props.onMonitor}
    >
      Monitoren
    </Button>
  );
  return (
    <header className="ribbon">
      <TabList
        size="small"
        selectedValue={tab}
        onTabSelect={(_, d) => setTab(d.value as string)}
      >
        <Tab value="home">Start</Tab>
        <Tab value="activities">Activiteiten</Tab>
        <Tab value="run">Uitvoeren</Tab>
        <Tab value="view">Weergave</Tab>
      </TabList>
      <div className="ribbon-bar" role="toolbar" aria-label="Lint">
        {tab === "home" && (
          <>
            <IconAction
              label="Opslaan (Ctrl+S)"
              icon={<SaveRegular />}
              disabled={props.busy || !props.dirty}
              onClick={props.onSave}
            />
            <IconAction
              label="Exporteren als JSON"
              icon={<ArrowExportRegular />}
              onClick={props.onExport}
            />
            <IconAction
              label="JSON importeren"
              icon={<ArrowImportRegular />}
              onClick={props.onImport}
            />
            <IconAction
              label="Pipeline-instellingen"
              icon={<SettingsRegular />}
              onClick={props.onSettings}
            />
            <Divider vertical />
            <IconAction
              label="Ongedaan maken (Ctrl+Z)"
              icon={<ArrowUndoRegular />}
              disabled={!props.canUndo}
              onClick={props.onUndo}
            />
            <IconAction
              label="Opnieuw (Ctrl+Y)"
              icon={<ArrowRedoRegular />}
              disabled={!props.canRedo}
              onClick={props.onRedo}
            />
            <Divider vertical />
            <Button
              appearance="subtle"
              icon={<CheckmarkRegular color="#107c10" />}
              onClick={props.onValidate}
            >
              Valideren
            </Button>
            {run}
            <Button appearance="subtle" icon={<CalendarLtrRegular />} onClick={props.onSchedule}>
              Planning
            </Button>
            {monitor}
            <Divider vertical />
            <Button appearance="subtle" icon={<CodeRegular />} onClick={props.onCode}>
              DAG-code
            </Button>
            <Button
              appearance={props.canPublish ? "subtle" : "primary"}
              icon={<ArrowDownloadRegular />}
              disabled={props.busy}
              onClick={props.onDownload}
            >
              DAG downloaden
            </Button>
            {props.canPublish && (
              <Button
                appearance="primary"
                icon={<CloudArrowUpRegular />}
                disabled={props.busy}
                onClick={props.onPublish}
              >
                Publiceren
              </Button>
            )}
            <Divider vertical />
            {activities.slice(0, 2)}
            <Menu>
              <MenuTrigger>
                <Button appearance="subtle" icon={<AddSquareMultipleRegular />}>
                  Activiteit
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <ActivityMenuItems onPick={props.onAdd} />
                </MenuList>
              </MenuPopover>
            </Menu>
          </>
        )}
        {tab === "activities" && activities}
        {tab === "run" && (
          <>
            {run}
            <Button appearance="subtle" icon={<CalendarLtrRegular />} onClick={props.onSchedule}>
              Planning
            </Button>
            <Button
              appearance="subtle"
              icon={<HistoryRegular />}
              disabled={props.runBlocked !== null}
              onClick={props.onHistory}
            >
              Uitvoeringsgeschiedenis
            </Button>
            {monitor}
          </>
        )}
        {tab === "view" && (
          <>
            <Button appearance="subtle" icon={<ZoomFitRegular />} onClick={props.onFit}>
              Passend maken
            </Button>
            <Button appearance="subtle" icon={<FlowchartRegular />} onClick={props.onAlign}>
              Automatisch uitlijnen
            </Button>
            <Button
              appearance={props.miniMap ? "secondary" : "subtle"}
              aria-pressed={props.miniMap}
              icon={<MapRegular />}
              onClick={props.onMiniMap}
            >
              Minikaart
            </Button>
          </>
        )}
      </div>
    </header>
  );
}

/** Opens at a point on the canvas instead of next to a trigger. */
export function PointMenu(props: {
  at: { x: number; y: number };
  onClose: () => void;
  children: ReactElement | ReactElement[];
}) {
  const { x, y } = props.at;
  return (
    <Menu
      open
      onOpenChange={(_, d) => !d.open && props.onClose()}
      positioning={{
        position: "below",
        align: "start",
        target: { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
      }}
    >
      <MenuPopover>
        <MenuList>{props.children}</MenuList>
      </MenuPopover>
    </Menu>
  );
}

