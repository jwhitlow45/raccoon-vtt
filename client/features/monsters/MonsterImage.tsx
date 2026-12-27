import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { ImageRef } from "#shared/model.ts";
import { aboutOf, Act, Fold, Line, Remove, TickBox, Together } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { foldsSlot, useFolds, type FoldSurface } from "../../lib/folds.ts";
import { theme } from "../../lib/theme.ts";
import { initials } from "../../lib/tokenView.ts";
import { dispatchGesture } from "../../state/actions.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { DEFAULT_CROP, type Crop } from "../images/crop.ts";
import { CropEditor } from "../images/CropEditor.tsx";
import { ImagePreview } from "../images/IconDisk.tsx";
import { ImagePicker } from "../images/ImagePicker.tsx";
import { iconCredit } from "../images/icons.ts";
import { ModelSheet } from "../models/ModelSheet.tsx";
import { partMark } from "../modules/gate.ts";
import { HiddenHere, useModule } from "../modules/Gate.tsx";
import { applyOps, optInCount, optInLabel, planApply, sameImage, type MonsterRef } from "./images.ts";
import { isAssetImage, keepModel } from "#shared/imageRef.ts";

/**
 * A monster's default image (features section 15): the image every token
 * placed from it starts with. The monster browser's stat block view sets it
 * at once and offers to put it on the monster's tokens already on this
 * scene. The custom monster editor keeps it in its draft, saved with the
 * rest of the block.
 */

/** Around a button beside the picture: its words count unbroken, so the row goes under the picture before they would break. */
const UNBROKEN: CSSProperties = { display: "flex", minWidth: "max-content" };

type Step = { kind: "pick" } | { kind: "crop"; assetId: string; initial: Crop } | { kind: "model" };

/**
 * The image's preview with Set, Crop and Remove. Picking runs the image
 * picker (upload, paste, link, web search, the room's library), then the
 * crop editor, both as dialogs. `onOpen` reports while one is open, so a
 * dialog underneath can leave Escape to it. With no image the disk shows
 * the monster's initials as its tokens do on the map.
 *
 * `fallback` is what shows while `value` is unset: an SRD monster's
 * shipped icon (docs/design/design-v1-starter-art.md section 6). It is never
 * stored, so it cannot be removed, and removing the DM's own image goes
 * back to it.
 */
export function MonsterImageField(props: {
  /** Whose image it is, for the question of its Remove (components/kinds/asking.ts aboutOf). */
  about: string;
  value: ImageRef | undefined;
  fallback?: ImageRef | undefined;
  onChange(next: ImageRef | null): void;
  name: string;
  onOpen?(open: boolean): void;
}) {
  const [step, setStepState] = useState<Step | null>(null);
  const shown = props.value ?? props.fallback;
  // A shipped icon has no crop (docs/design/design-v1-dm-tools.md 3.12).
  const value = shown && isAssetImage(shown) ? shown : undefined;
  const set = props.value !== undefined;
  const setStep = (next: Step | null) => {
    setStepState(next);
    props.onOpen?.(next !== null);
  };
  const modelButton = useRef<HTMLButtonElement>(null);
  const removeHelp = useId();
  // The model goes with the picture and cannot be rebuilt from the room, so taking both off asks twice (D-261127-388).
  const twoTaps = set && props.value?.model !== undefined;
  // The image the monster shows now, the shipped icon included, which a 3D model added here turns into the room's own.
  const wearers = useMemo(() => [shown], [shown]);
  const modelShown = useModule("isometric");
  const gone = () => props.onChange(null);
  const remove = !set ? null : twoTaps ? (
    <Remove about={aboutOf(props.about, props.value)} aria-describedby={removeHelp} onRemove={gone}>
      {props.fallback ? "Use default icon" : "Remove image"}
    </Remove>
  ) : props.fallback ? (
    <Act onClick={gone}>Use default icon</Act>
  ) : (
    // The picture stays in the Library, so nothing is lost and no bin says so.
    <Act onClick={gone}>Remove image</Act>
  );

  return (
    <Together>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(3) }}>
        <ImagePreview image={shown} shape="circle" aspect={1} width={64} ring={theme.color.hostile} initials={initials(props.name)} />
        {/* Beside the picture while the widest button fits there with its words on one line, else under it at full width, as on a 320 px phone at 130%. The picture's own two stay a pair where the third has no room beside them. */}
        <div style={{ flex: "1 1 0", minWidth: "min-content", display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
          <Line>
            <span style={UNBROKEN}>
              <Act onClick={() => setStep({ kind: "pick" })}>{shown ? "Change image…" : "Set image…"}</Act>
            </span>
            {value ? (
              <span style={UNBROKEN}>
                <Act icon="crop" onClick={() => setStep({ kind: "crop", assetId: value.assetId, initial: value.crop })}>
                  Crop…
                </Act>
              </span>
            ) : null}
          </Line>
          {/* Isometric view's, marked on the button itself as beside a token's picture, with the way back under the row (D-261127-692). */}
          {modelShown ? (
            <Line>
              <span style={UNBROKEN}>
                <Act ref={modelButton} icon="viewIsometric" {...partMark("isometric")} onClick={() => setStep({ kind: "model" })}>
                  3D model…
                </Act>
              </span>
            </Line>
          ) : null}
        </div>
      </div>
      {remove ? (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
          {twoTaps ? (
            <span style={{ flex: "1 1 140px", minWidth: 0 }}>
              <Help id={removeHelp}>Removes the picture and its 3D model.</Help>
            </span>
          ) : null}
          <span style={{ display: "flex", marginInlineStart: "auto" }}>{remove}</span>
        </div>
      ) : null}
      <HiddenHere home="images" />
      {step?.kind === "pick" ? (
        <ImagePicker
          current={shown}
          onClose={() => setStep(null)}
          onPick={(image) => setStep({ kind: "crop", assetId: image.id, initial: DEFAULT_CROP })}
          onPickIcon={(icon) => {
            props.onChange(keepModel(icon, props.value));
            setStep(null);
          }}
        />
      ) : null}
      {step?.kind === "crop" ? (
        <CropEditor
          assetId={step.assetId}
          initial={step.initial}
          shape="circle"
          aspect={1}
          onCancel={() => setStep(null)}
          onSave={(crop) => {
            props.onChange(keepModel({ assetId: step.assetId, crop }, props.value));
            setStep(null);
          }}
        />
      ) : null}
      {step?.kind === "model" ? (
        <ModelSheet wearers={wearers} onCommit={(change) => props.onChange(change(shown))} onClose={() => setStep(null)} opener={modelButton} ring={theme.color.hostile} />
      ) : null}
    </Together>
  );
}

/** The one fold of a monster's page. It starts shut: an image is set once, and the stat block under it is what a fight comes for. */
export const MONSTER_PAGE_FOLDS: FoldSurface<"image"> = {
  key: "rvtt.monsterPageFolds",
  sections: ["image"],
  starts: () => ({ image: false }),
};
export const monsterPageFoldsSlot = foldsSlot(MONSTER_PAGE_FOLDS);

/** What the shut line says its tokens start with. */
export function tokenImageWords(image: ImageRef | undefined, fallback: ImageRef | undefined): string {
  if (!image) return fallback ? "Default icon" : "None yet";
  return `${isAssetImage(image) ? "Image" : "Icon"}${image.model ? ", 3D model" : ""}`;
}

/**
 * The stat block view's image section, behind a line that says what it
 * holds: the field, and once the monster has
 * an image, an offer to put it on the monster's tokens on the scene this DM
 * views. Only that scene: a DM's view holds the tokens of the scene it
 * shows and no other (design 7.3), so the DM applies it on another scene by
 * opening the monster there.
 *
 * An SRD monster always has an image, its shipped icon until the DM picks
 * one (`fallback`), so the offer also puts that icon on tokens placed
 * before the defaults existed. It is the DM's tap that stores it on them.
 */
export function MonsterImageSection(props: {
  target: MonsterRef;
  name: string;
  /** The room's own image for the monster. */
  image: ImageRef | undefined;
  fallback?: ImageRef | undefined;
  onChange(next: ImageRef | null): void;
}) {
  const actions = useRoomActions();
  const tokens = useRoomView((s) => s.view?.tokens);
  const monsters = useRoomView((s) => s.view?.monsters);
  const sceneId = useRoomView((s) => s.sceneId);
  const { target } = props;
  // What this component has seen stays while the fold is shut, since only the drawn part goes with it.
  const fold = useFolds(monsterPageFoldsSlot);
  const image = props.image ?? props.fallback;
  const credit = !props.image && image && "icon" in image ? iconCredit(image.icon) : null;

  // Every image the monster had while this was open, so tokens still wearing one count as the monster's, not as set by hand.
  const [shown, setShown] = useState(image);
  const [previous, setPrevious] = useState<readonly ImageRef[]>([]);
  const [includeOwn, setIncludeOwn] = useState(false);
  const [applied, setApplied] = useState<number | null>(null);
  if (!sameImage(shown, image)) {
    if (shown) setPrevious([...previous, shown]);
    setShown(image);
    setApplied(null);
  }

  const plan = useMemo(
    () => (image && sceneId ? planApply({ tokens: Object.values(tokens ?? {}), sceneId, ref: target, monsters, image, previous }) : null),
    [image, sceneId, tokens, target, monsters, previous],
  );
  const optIn = plan ? optInCount(plan) : 0;
  const count = plan ? plan.plain.length + (includeOwn ? optIn : 0) : 0;
  const waiting = plan ? plan.plain.length + optIn : 0;

  const apply = () => {
    if (!plan || !image) return;
    const ops = applyOps(plan, image, includeOwn);
    dispatchGesture(actions, ops);
    setApplied(ops.length);
  };

  return (
    <Fold title="Token image" value={tokenImageWords(props.image, props.fallback)} {...fold("image")}>
      <Together>
        <MonsterImageField about={aboutOf(target)} value={props.image} fallback={props.fallback} onChange={props.onChange} name={props.name} />
        <Help>
          {props.image
            ? `Every ${props.name} placed from now on starts with this image. Players see it only on those tokens.`
            : image
              ? `Every ${props.name} placed from now on starts with this icon${credit ? ` (${credit.text})` : ""}. Change it to pick another for this room.`
              : `Set an image, and every ${props.name} placed from now on starts with it.`}
        </Help>
        {plan && waiting > 0 ? (
          <div style={{ display: "grid", gap: theme.space(2), paddingTop: theme.space(2), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
            <span>{`${waiting} ${props.name} ${waiting === 1 ? "token" : "tokens"} on this scene ${waiting === 1 ? "shows" : "show"} another image or none.`}</span>
            {optIn > 0 ? (
              <TickBox
                checked={includeOwn}
                onChange={setIncludeOwn}
                label={optInLabel(plan)}
                help="Off keeps an image chosen for one token, such as a disguise, and the look of a token a player plays. A token wearing an image this monster had before you opened it here counts as set by hand, unless it is an SRD monster's default icon."
              />
            ) : null}
            <Line>
              <Act onClick={apply} disabled={count === 0}>
                {`Apply to ${count} ${count === 1 ? "token" : "tokens"} on this scene`}
              </Act>
            </Line>
            <Help>Tokens on other scenes keep theirs. Open this monster while viewing that scene to apply it there.</Help>
          </div>
        ) : null}
        {applied !== null ? <Notice role="status">{`Applied to ${applied} ${applied === 1 ? "token" : "tokens"}. Undo setup in Setup history takes them all back.`}</Notice> : null}
      </Together>
    </Fold>
  );
}
