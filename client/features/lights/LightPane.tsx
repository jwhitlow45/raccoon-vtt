import { useState } from "react";
import type { Light } from "#shared/model.ts";
import { MAX_LIGHT_FT } from "#shared/model.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { useHeldForm } from "../../components/heldForms.ts";
import { Help } from "../../components/Panel.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import { useSavedField } from "../../components/useSavedField.ts";
import type { SheetControls } from "../../lib/sheetSwipe.ts";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { lightCaption, lightSlot } from "../builder/lightTap.ts";
import { MapPane } from "../builder/MapPane.tsx";
import { ActionRow, ChooseOne, Foot, Leave, Line, Remove, TurnOnInBar, TypeAlone } from "../../components/kinds/index.ts";
import { NumberInput } from "../scenes/controls.tsx";
import { PLACED_LIGHTS, placedSource, presetChoice } from "../vision/presets.ts";
import { mapThingStops } from "../tokens/formStops.ts";
import { lightScreenBox } from "./paneBox.ts";
import { cleanLabel, lightChange, type LightPatch } from "./rules.ts";

/** The SRD's lights. placedSource (vision/presets.ts) says which one holds, if any. */
const SOURCES = PLACED_LIGHTS.map(presetChoice);

/** Room for three digits. */
const RADIUS_WIDTH = 52;

/**
 * A light's pane in the builder's Light mode (docs/design/design-v1-maps-vision.md
 * section 4.3.1), for the DM: its radii, on or off, whether walls cast
 * shadows from it, its name, and Delete. It hangs beside the light on a
 * wide screen and is a bottom sheet on a phone, as a label's pane is
 * (builder/labelEdit.ts panePlacement).
 *
 * Each choice is one `build.lights` op as it is made, so the DM sees the
 * reach change at once and undo takes back one choice. The name is sent
 * when the field is left or Enter is pressed, not for every letter.
 */
export default function LightPane(props: { light: Light; camera: Camera; viewport: Size; insets: Insets; onClose(): void }) {
  const { light, onClose } = props;
  return (
    <MapPane name="Edit light" thing={light} at={light} box={lightScreenBox(light, props.camera)} viewport={props.viewport} insets={props.insets} onClose={onClose}>
      {(sheet, controls) => <LightEditor key={light.id} light={light} onClose={onClose} sheet={sheet} controls={controls} />}
    </MapPane>
  );
}

export function LightEditor(props: { light: Light; onClose(): void; sheet: boolean; controls: SheetControls | null }) {
  const { light } = props;
  const actions = useRoomActions();
  const scope = useRoomScope();
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const room = useRoomStore();
  // A field left as the pane goes may save after another DM deleted the light, and then there is nothing left to name.
  // From the whole room, not the floor in view: the pane goes, and saves its name, as the DM turns to another floor.
  const put = (patch: LightPatch) => {
    const now = room.getState().view?.lights[light.id];
    if (now) actions.dispatch(lightChange(now, patch));
  };
  const { field: name, text: nameText } = useSavedField(light.label ?? "", (typed) => {
    const label = cleanLabel(typed);
    if (label !== light.label) put({ label });
  });
  // The pane goes with its light, which another DM may delete before the name is saved. This DM's own Delete takes the focus, which saves it first.
  useHeldForm(cleanLabel(nameText) === cleanLabel(light.label ?? "") ? null : { of: `the name typed for ${light.label ? `the light ${light.label}` : "a light"}`, stops: mapThingStops("light", light) });
  // A light still named after its preset takes the next preset's name. A name the DM gave it stays.
  const presetNamed = !light.label || PLACED_LIGHTS.some((p) => p.name === light.label);
  // Two presets have the same radii. Under a name of the light's own, which one was tapped lives here.
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (source: string) => {
    const preset = PLACED_LIGHTS.find((p) => p.name === source);
    if (!preset) return;
    setPicked(preset.name);
    put({ bright: preset.bright, dim: preset.dim, ...(presetNamed ? { label: preset.name } : {}) });
  };

  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <PaneHeader title={light.label || "Light"} sticky="pane" onClose={props.onClose} grab={props.sheet} controls={props.controls} />
      <Help>{lightCaption({ ...light, label: undefined }, feetPerCell)}</Help>
      <ChooseOne label="Light sources" value={placedSource(light, picked)?.name ?? null} choices={SOURCES} onChange={pick} />
      {/* The words and the two fields fill one line of the card's 270 px. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
        <span style={{ color: theme.color.textMuted }}>Bright</span>
        <NumberInput label="Bright Light, feet" value={light.bright} min={0} max={MAX_LIGHT_FT} width={RADIUS_WIDTH} onChange={(bright) => put({ bright })} />
        <span style={{ color: theme.color.textMuted }}>ft, then dim</span>
        <NumberInput label="Dim Light beyond it, feet" value={light.dim} min={0} max={MAX_LIGHT_FT} width={RADIUS_WIDTH} onChange={(dim) => put({ dim })} />
        <span style={{ color: theme.color.textMuted }}>ft</span>
      </div>
      {/* On one line, so the card is no taller than it must be, and on a phone the map above the sheet still shows the light. */}
      <Line>
        <TurnOnInBar on={light.on} onChange={(on) => put({ on })}>
          Lit
        </TurnOnInBar>
        <TurnOnInBar title="Walls block this light. Off, it shines through them." on={light.walls} onChange={(walls) => put({ walls })}>
          Walls cast shadows
        </TurnOnInBar>
      </Line>
      <TypeAlone type="text" aria-label="Name" placeholder="Name, such as Brazier" maxLength={MAX_NAME} {...name} />
      <Foot card>
        <ActionRow
          act={<Leave onClick={props.onClose}>Done</Leave>}
          away={
            <Remove
              about={light.id}
              title="Delete this light"
              onRemove={() => {
                actions.dispatch({ t: "build.lights", sceneId: light.sceneId, remove: [light.id] });
                scope.get(lightSlot).setState({ lightId: null, dragTo: null });
                props.onClose();
              }}
            >
              Delete
            </Remove>
          }
        />
      </Foot>
    </div>
  );
}
