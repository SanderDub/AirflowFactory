import { Button, Popover, PopoverSurface, PopoverTrigger, SearchBox, Slider, Tooltip } from "@fluentui/react-components";
import {
  AddRegular,
  FlowchartRegular,
  SearchRegular,
  SubtractRegular,
  ZoomFitRegular,
} from "@fluentui/react-icons";
import { useReactFlow, useViewport } from "@xyflow/react";
import { useContext, useState } from "react";
import { EditorContext } from "./ActivityNode";
import type { ActivityNode } from "./graph";
import { ActivityIcon } from "./icons";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;

/** Search, zoom slider, fit and align, on the right side of the canvas. */
export function CanvasControls(props: {
  nodes: ActivityNode[];
  onSelect: (id: string) => void;
  onAlign: () => void;
  onFit: () => void;
}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const { types } = useContext(EditorContext);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const found = props.nodes.filter((n) => n.data.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="canvas-controls">
      <Popover
        open={open}
        onOpenChange={(_, d) => {
          setOpen(d.open);
          setQuery("");
        }}
        positioning="before-top"
      >
        <PopoverTrigger>
          <Button aria-label="Activiteit zoeken" title="Activiteit zoeken" icon={<SearchRegular />} />
        </PopoverTrigger>
        <PopoverSurface className="search">
          <SearchBox
            aria-label="Zoeken"
            placeholder="Activiteit zoeken"
            value={query}
            onChange={(_, d) => setQuery(d.value)}
          />
          {found.map((n) => (
            <Button
              key={n.id}
              appearance="subtle"
              icon={<ActivityIcon type={types.get(n.data.type)} />}
              onClick={() => {
                props.onSelect(n.id);
                setOpen(false);
              }}
            >
              {n.data.name}
            </Button>
          ))}
          {found.length === 0 && <p className="hint">Niets gevonden</p>}
        </PopoverSurface>
      </Popover>
      <Tooltip content="Inzoomen" relationship="label">
        <Button icon={<AddRegular />} onClick={() => flow.zoomIn({ duration: 150 })} />
      </Tooltip>
      <Slider
        vertical
        size="small"
        aria-label="Zoomniveau"
        min={MIN_ZOOM * 100}
        max={MAX_ZOOM * 100}
        value={zoom * 100}
        onChange={(_, d) => flow.zoomTo(d.value / 100)}
      />
      <Tooltip content="Uitzoomen" relationship="label">
        <Button icon={<SubtractRegular />} onClick={() => flow.zoomOut({ duration: 150 })} />
      </Tooltip>
      <Tooltip content="Passend maken" relationship="label">
        <Button icon={<ZoomFitRegular />} onClick={props.onFit} />
      </Tooltip>
      <Tooltip content="Automatisch uitlijnen" relationship="label">
        <Button icon={<FlowchartRegular />} onClick={props.onAlign} />
      </Tooltip>
    </div>
  );
}
