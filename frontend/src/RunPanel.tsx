import {
  Button,
  Checkbox,
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
  DrawerHeaderTitle,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Radio,
  RadioGroup,
} from "@fluentui/react-components";
import { DismissRegular } from "@fluentui/react-icons";
import { useState } from "react";
import type { ActivityType, Parameter, StartOptions } from "./api";
import { DEMO } from "./client";
import { type ActivityNode, branchesOf } from "./graph";

/** Null when the text does not fit the type. */
function convert(type: Parameter["type"], text: string): unknown {
  if (type === "string") return text;
  if (type === "bool") {
    const value = text.trim().toLowerCase();
    return value === "true" ? true : value === "false" ? false : null;
  }
  if (type === "array" || type === "object") {
    try {
      const value = JSON.parse(text);
      if (value === null || typeof value !== "object") return null;
      return Array.isArray(value) === (type === "array") ? value : null;
    } catch {
      return null;
    }
  }
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value)) return null;
  return type === "int" && !Number.isInteger(value) ? null : value;
}

export function RunPanel(props: {
  parameters: Parameter[];
  nodes: ActivityNode[];
  types: Map<string, ActivityType>;
  dirty: boolean;
  scheduled: boolean;
  onStart: (options: StartOptions) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState(() => props.parameters.map((p) => p.value));
  const [fail, setFail] = useState<string[]>([]);
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const branches = (n: ActivityNode) => branchesOf(props.types.get(n.data.type), n.data.params);
  const converted = props.parameters.map((p, i) => convert(p.type, values[i]));
  const conditionNodes = props.nodes.filter(
    (n) => (n.data.type === "if" || n.data.type === "switch") && n.data.active,
  );
  const start = () =>
    props.onStart({
      parameters: Object.fromEntries(props.parameters.map((p, i) => [p.name, converted[i]])),
      fail,
      conditions,
    });
  return (
    <Drawer
      type="overlay"
      position="end"
      size="medium"
      open
      onOpenChange={(_, d) => !d.open && props.onClose()}
    >
      <DrawerHeader>
        <DrawerHeaderTitle
          action={
            <Button
              appearance="subtle"
              aria-label="Sluiten"
              icon={<DismissRegular />}
              onClick={props.onClose}
            />
          }
        >
          Pipeline uitvoeren
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody className="panel-body">
        {DEMO && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              Dit is een simulatie: de demo heeft geen Airflow en voert niets echt uit. Je ziet
              wel de volgorde en voorwaarden zoals Airflow die toepast.
            </MessageBarBody>
          </MessageBar>
        )}
        {!DEMO && props.dirty && (
          <p className="hint">
            Je wijzigingen worden eerst opgeslagen en gepubliceerd naar Airflow.
          </p>
        )}
        {!DEMO && props.scheduled && (
          <MessageBar intent="warning" layout="multiline">
            <MessageBarBody>
              Uitvoeren haalt de DAG in Airflow van pauze. Daardoor wordt ook de planning actief.
            </MessageBarBody>
          </MessageBar>
        )}
        {props.parameters.length > 0 && <h3>Parameters</h3>}
        {props.parameters.map((p, i) => (
          <Field
            key={p.name}
            label={`${p.name} (${p.type})`}
            validationMessage={converted[i] === null ? `Geen geldige waarde voor ${p.type}` : undefined}
          >
            <Input
              value={values[i]}
              onChange={(_, d) => setValues(values.map((v, j) => (j === i ? d.value : v)))}
            />
          </Field>
        ))}
        {DEMO && conditionNodes.length > 0 && <h3>Uitkomst van voorwaarden</h3>}
        {DEMO &&
          conditionNodes.map((n) => (
            <Field key={n.id} label={n.data.name}>
              <RadioGroup
                layout="horizontal"
                value={conditions[n.id] ?? branches(n)[0].key}
                onChange={(_, d) => setConditions({ ...conditions, [n.id]: d.value })}
              >
                {branches(n).map((b) => (
                  <Radio key={b.key} value={b.key} label={b.label} />
                ))}
              </RadioGroup>
            </Field>
          ))}
        {DEMO && (
          <div role="group" aria-label="Laten mislukken">
            <h3>Laten mislukken</h3>
            <p className="hint">Zo zie je wat de rode en blauwe verbindingen doen.</p>
            {props.nodes
              .filter((n) => n.data.active && !branches(n).length && n.data.type !== "fail")
              .map((n) => (
                <div key={n.id}>
                  <Checkbox
                    label={n.data.name}
                    checked={fail.includes(n.id)}
                    onChange={(_, d) =>
                      setFail(d.checked ? [...fail, n.id] : fail.filter((id) => id !== n.id))
                    }
                  />
                </div>
              ))}
          </div>
        )}
      </DrawerBody>
      <DrawerFooter>
        <Button appearance="primary" disabled={converted.includes(null)} onClick={start}>
          {props.dirty ? "Opslaan en uitvoeren" : "Uitvoeren"}
        </Button>
        <Button onClick={props.onClose}>Annuleren</Button>
      </DrawerFooter>
    </Drawer>
  );
}
