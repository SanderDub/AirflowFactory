import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
} from "@fluentui/react-components";
import { type ReactNode, useState } from "react";

function Modal(props: {
  title: string;
  onClose: () => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogContent>{props.children}</DialogContent>
          <DialogActions fluid>
            {props.actions}
            <Button onClick={props.onClose}>Annuleren</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function NameDialog(props: {
  title: string;
  action: string;
  initial: string;
  hint?: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.initial);
  const valid = /[a-z0-9]/i.test(name);
  const submit = () => valid && props.onSubmit(name.trim());
  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      actions={
        <Button appearance="primary" disabled={!valid} onClick={submit}>
          {props.action}
        </Button>
      }
    >
      <Field label="Naam" required hint={props.hint}>
        <Input
          autoFocus
          maxLength={90}
          value={name}
          onChange={(_, d) => setName(d.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
      </Field>
    </Modal>
  );
}

export function DeleteDialog(props: {
  name: string;
  published: boolean;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title="Pipeline verwijderen"
      onClose={props.onClose}
      actions={
        <Button appearance="primary" onClick={props.onDelete}>
          Verwijderen
        </Button>
      }
    >
      '{props.name}' wordt definitief verwijderd
      {props.published && ", net als de gepubliceerde DAG in Airflow"}.
    </Modal>
  );
}

export function UnsavedDialog(props: {
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title="Wijzigingen opslaan?"
      onClose={props.onClose}
      actions={
        <>
          <Button appearance="primary" onClick={props.onSave}>
            Opslaan
          </Button>
          <Button onClick={props.onDiscard}>Niet opslaan</Button>
        </>
      }
    >
      Deze pipeline heeft wijzigingen die nog niet zijn opgeslagen.
    </Modal>
  );
}
