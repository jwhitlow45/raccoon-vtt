import { Children, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isAssetImage, keepModel } from "#shared/imageRef.ts";
import type { ImageRef } from "#shared/model.ts";
import { aboutOf, Act, Acts, Remove } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import type { Initials } from "../../lib/tokenView.ts";
import { useRoomView } from "../../state/view.ts";
import { ModelSheet } from "../models/ModelSheet.tsx";
import { partMark } from "../modules/gate.ts";
import { HiddenHere, useHiddenHere, useModule } from "../modules/Gate.tsx";
import { DEFAULT_CROP, type Crop } from "./crop.ts";
import { CreditLine } from "./CreditLine.tsx";
import { CropEditor } from "./CropEditor.tsx";
import { ImagePreview } from "./IconDisk.tsx";
import { ImagePicker } from "./ImagePicker.tsx";
import { useAssetRow } from "./library.ts";

export type { ImageRef };

/** The tallest preview the first line of buttons beside it centers on. */
const FIRST_LINE_MAX = 64;

const PAIR_ROW = { display: "flex", flexWrap: "wrap", gap: GAPS.group, minWidth: 0 } as const;

/**
 * A row's buttons grouped so a wrap never leaves one alone under two or
 * more, as the alignment sweep reads a wrapped row (LP59-ALIGN-1): up to
 * two stand as they are, three keep the last two together and four wrap
 * as two pairs. A picture's buttons are one to four, with Isometric view
 * shown or hidden, so each count lays out whole at any width.
 */
export function inPairs(items: readonly ReactNode[]): ReactNode {
  const shown = Children.toArray(items);
  if (shown.length <= 2) return shown;
  const groups: ReactNode[] = shown.length % 2 === 1 ? [shown[0]] : [];
  for (let i = shown.length % 2; i < shown.length; i += 2) {
    groups.push(
      <div key={`pair-${i}`} style={PAIR_ROW}>
        {shown.slice(i, i + 2)}
      </div>,
    );
  }
  return groups;
}

/**
 * A token's or character's image: a preview in its shape, and buttons to
 * choose a new one (then crop it), re-crop the current one, or remove it.
 * Shared by the token panel and the character cards. An openly licensed
 * image from Openverse shows its credit under it, with "Cropped." when the
 * crop shows less than the whole image (docs/design/design-v1-dm-tools.md 3.13).
 */
export function ImageField(props: {
  /** Whose image it is, for the question of its Remove (components/kinds/asking.ts aboutOf). */
  about: string;
  value: ImageRef | undefined;
  onChange(next: ImageRef | null): void;
  shape: "circle" | "square";
  aspect: number;
  canEdit: boolean;
  ring?: string;
  /** Shown when there is no image. */
  initials?: Initials;
  /** The preview's width. The token panel's row is compact (docs/design/design-v1-token-panel.md 3.6). */
  previewSize?: number;
  /** More of a token's own, its other images: `beside` among the buttons, and `below` under them. */
  extra?: { beside?: ReactNode; below?: ReactNode };
  /**
   * Several wearers at once, the group edit sheet's: every change is worked
   * out from each one's own image (`onEach`), so each keeps its own picture
   * and 3D model where the change keeps them, and `onChange` is not called
   * (docs/design/design-v1-token-models.md 3.4).
   */
  group?: { images: readonly (ImageRef | undefined)[]; onEach(change: (current: ImageRef | undefined) => ImageRef | null): void };
}) {
  const [step, setStep] = useState<{ kind: "pick" } | { kind: "crop"; assetId: string; initial: Crop } | { kind: "model" } | null>(null);
  // A shipped icon has no crop (docs/design/design-v1-dm-tools.md 3.12).
  const value = props.value && isAssetImage(props.value) ? props.value : undefined;
  const set = props.value !== undefined;
  const roomId = useRoomView((s) => s.roomId);
  const row = useAssetRow(roomId, value?.assetId);
  const modelButton = useRef<HTMLButtonElement>(null);
  const removeHelp = useId();
  // The latest image, for a model sheet that saves after another member changed it.
  const latest = useRef(props.value);
  latest.current = props.value;
  const { group, onChange } = props;
  /** A change worked out from the image it replaces: one wearer's here, or each one's in a group. */
  const each = (change: (current: ImageRef | undefined) => ImageRef | null) => {
    if (group) group.onEach(change);
    else onChange(change(latest.current));
  };
  /** A new picture, crop or icon keeps the 3D model the old one carried (keepModel). */
  const picked = (next: ImageRef) => each((current) => keepModel(next, current));
  const wearers = useMemo(() => group?.images ?? [props.value], [group?.images, props.value]);
  const hasModel = props.value?.model !== undefined;
  const modelShown = useModule("isometric");

  const change = <Act onClick={() => setStep({ kind: "pick" })}>{set ? "Change image\u2026" : "Add image\u2026"}</Act>;
  const crop = value ? (
    <Act icon="crop" onClick={() => setStep({ kind: "crop", assetId: value.assetId, initial: value.crop })}>
      {"Crop\u2026"}
    </Act>
  ) : null;
  /*
   * Isometric view's: a model stands only there, so a device that hides it hides the button, and its way back stands under the buttons (D-261127-692).
   * The button carries the part's mark itself, since a wrapper around it would be a box the row's measures read in place of the button.
   */
  const model = modelShown ? (
    <Act ref={modelButton} icon="viewIsometric" {...partMark("isometric")} onClick={() => setStep({ kind: "model" })}>
      {"3D model\u2026"}
    </Act>
  ) : null;
  const gone = () => each(() => null);
  const remove = !set ? null : hasModel ? (
    // The model goes with its picture and cannot be rebuilt from the room, so this asks twice (D-261127-388).
    <Remove about={aboutOf(props.about, wearers)} aria-describedby={removeHelp} onRemove={gone}>
      Remove
    </Remove>
  ) : (
    // The picture stays in the library, so the word stands alone, without a bin or red.
    <Act onClick={gone}>Remove</Act>
  );
  // A row of its own under Remove, and only while a part hides here, so the column keeps its gaps.
  const hiddenHere = useHiddenHere("images").length > 0;
  const hiddenLine = props.canEdit && hiddenHere ? <HiddenHere home="images" /> : null;
  const width = props.previewSize ?? 64;
  const preview = <ImagePreview image={props.value} shape={props.shape} aspect={props.aspect} width={width} ring={props.ring} initials={props.initials} />;
  /*
   * The preview and the first line of buttons share a line as tall as the
   * taller of the two, each centered in it: a 48 px picture stood 2 px below
   * the middle of its 44 px pair (LP22-ALIGN-1). The buttons get that as room
   * over and under them, which holds where they wrap onto two lines, as a
   * smallest height does not. A custom footprint's taller preview would push
   * the buttons down by half its height, so beyond 64 px they sit at its top
   * (FU31 review F5, D-261025-1).
   */
  const tall = width / props.aspect;
  const firstLine = tall <= FIRST_LINE_MAX ? Math.max(theme.touch, tall) : theme.touch;

  return (
    // One column no wider than its box, so the button column, sized to the pair, can still shrink and wrap.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: theme.space(3) }}>
        <span style={{ display: "flex", alignItems: "center", minHeight: firstLine, flex: "none" }}>{preview}</span>
        {props.canEdit ? (
          <div style={{ flex: "1 1 0", minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.group }}>
            <div data-image-pair="" style={{ ...PAIR_ROW, alignItems: "center", paddingBlock: (firstLine - theme.touch) / 2 }}>
              {change}
              {crop}
            </div>
            {model || props.extra?.beside ? <Acts>{inPairs([model, props.extra?.beside])}</Acts> : null}
            {props.extra?.below}
            {remove ? (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: GAPS.group }}>
                {hasModel ? (
                  <span style={{ flex: "1 1 140px", minWidth: 0 }}>
                    <Help id={removeHelp}>Removes the picture and its 3D model.</Help>
                  </span>
                ) : null}
                <span style={{ display: "flex" }}>{remove}</span>
              </div>
            ) : null}
            {/* Always drawn, a box only while it holds the line, so a Show's focus still finds the button from the line's place once the line goes (ShowFocus.tsx). */}
            <div style={{ display: hiddenLine ? "block" : "contents" }}>{hiddenLine}</div>
          </div>
        ) : null}
        {step?.kind === "pick" ? (
          <ImagePicker
            current={props.value}
            onClose={() => setStep(null)}
            onPick={(image) => setStep({ kind: "crop", assetId: image.id, initial: DEFAULT_CROP })}
            onPickIcon={(icon) => {
              picked(icon);
              setStep(null);
            }}
          />
        ) : null}
        {step?.kind === "crop" ? (
          <CropEditor
            assetId={step.assetId}
            initial={step.initial}
            shape={props.shape}
            aspect={props.aspect}
            onCancel={() => setStep(null)}
            onSave={(crop) => {
              picked({ assetId: step.assetId, crop });
              setStep(null);
            }}
          />
        ) : null}
        {step?.kind === "model" ? <ModelSheet wearers={wearers} onCommit={each} onClose={() => setStep(null)} opener={modelButton} ring={props.ring} /> : null}
      </div>
      {value && row?.credit ? <CreditLine credit={row.credit} stored={row} crop={{ crop: value.crop, aspect: props.aspect }} /> : null}
    </div>
  );
}
