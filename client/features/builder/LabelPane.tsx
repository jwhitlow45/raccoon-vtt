import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { Label } from "#shared/model.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { useHeldForm } from "../../components/heldForms.ts";
import { ActionRow, ChooseOne, Foot, Main, Remove, TypeAlone } from "../../components/kinds/index.ts";
import { Note } from "../../components/Panel.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import { SAVED_VALUE_ATTR, useUnsavedInput, type SheetControls } from "../../lib/sheetSwipe.ts";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { mapThingStops } from "../tokens/formStops.ts";
import { commitDraft, editLabel, labelChange, paneSizes, type LabelDraft } from "./labelEdit.ts";
import { labelScreenBox, type LabelLook } from "./labelPaneFrame.ts";
import { MapPane } from "./MapPane.tsx";
import { useBuilderStore } from "./store.ts";

/**
 * A map label's edit pane (features section 3), for the DM: its text, its
 * size, Done and Delete. It hangs beside the label on a wide screen and is
 * a bottom sheet on a phone (labelEdit.ts panePlacement).
 *
 * Edits apply on Done, as one `build.label` op and so one step to undo. A
 * live edit would send an op, and leave an undo step, for every letter
 * typed. Closing any other way (the close button, Escape, Back, a tap away
 * on the map) drops the draft, as Escape does in the room's other fields.
 * What its DM has not changed follows the room, and Done sends none of it.
 */
export default function LabelPane(props: { label: Label; camera: Camera; look?: LabelLook; viewport: Size; insets: Insets; onClose(): void }) {
  const { label, onClose } = props;
  // A label being dragged in the builder takes its pane along.
  const moving = useStore(useBuilderStore(), (b) => b.labelMove);
  const box = labelScreenBox(moving?.id === label.id ? { ...label, x: moving.x, y: moving.y } : label, props.camera, props.look);
  return (
    <MapPane name="Edit label" thing={label} at={label} box={box} viewport={props.viewport} insets={props.insets} onClose={onClose}>
      {(sheet, controls) => <LabelEditor key={label.id} label={label} onClose={onClose} sheet={sheet} controls={controls} />}
    </MapPane>
  );
}

export function LabelEditor(props: { label: Label; onClose(): void; sheet: boolean; controls: SheetControls | null }) {
  const { label } = props;
  const actions = useRoomActions();
  const [edit, setEdit] = useState<Partial<LabelDraft>>({});
  const draft = { text: label.text, size: label.size, ...edit };
  const commit = commitDraft(label, draft);
  // Only Done sends it, so a swipe springs back once the text or the size changed (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(commit.kind !== "unchanged");
  // The pane goes with its label, which another DM may delete meanwhile.
  const letGo = useHeldForm(commit.kind === "unchanged" ? null : { of: `your changes to the label ${label.text}`, stops: mapThingStops("label", label) });
  const fieldRef = useRef<HTMLDivElement>(null);

  // With a keyboard at hand the text is ready to retype. A phone would
  // throw its keyboard over the map, so there the DM taps the field first.
  useEffect(() => {
    if (isCoarsePointer()) return;
    const input = fieldRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  const done = () => {
    if (commit.kind === "update") actions.dispatch(labelChange(label, commit.patch));
    if (commit.kind === "update" || commit.kind === "unchanged") props.onClose();
  };
  const remove = () => {
    letGo();
    actions.dispatch({ t: "build.label", sceneId: label.sceneId, labelId: label.id, label: null });
    props.onClose();
  };

  // One column no wider than the pane: a field's own minimum width would otherwise widen it and scroll the pane sideways.
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <PaneHeader
        sticky="pane"
        title="Label"
        closeLabel="Close without saving"
        onClose={props.onClose}
        grab={props.sheet}
        controls={props.controls}
      />
      <div ref={fieldRef}>
        <TypeAlone
          type="text"
          aria-label="Label text"
          placeholder="Label text"
          maxLength={MAX_NAME}
          value={draft.text}
          {...{ [SAVED_VALUE_ATTR]: label.text }}
          onChange={(e) => setEdit(editLabel(label, edit, { text: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === "Enter") done();
          }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
        <span style={{ flex: 1, color: theme.color.textMuted }}>Size</span>
        <ChooseOne<number>
          label="Label size"
          value={draft.size}
          choices={paneSizes(label.size).map((o) => ({ value: o.value, label: o.label, title: `Size ${o.label}` }))}
          onChange={(size) => setEdit(editLabel(label, edit, { size }))}
        />
      </div>
      {commit.kind === "empty" ? <Note>A label needs text. Delete removes it.</Note> : null}
      <Foot card>
        <ActionRow
          act={
            <Main disabled={commit.kind === "empty" || commit.kind === "tooLong"} onClick={done}>
              Done
            </Main>
          }
          away={
            <Remove about={label.id} title="Delete this label" onRemove={remove}>
              Delete
            </Remove>
          }
        />
      </Foot>
    </div>
  );
}
