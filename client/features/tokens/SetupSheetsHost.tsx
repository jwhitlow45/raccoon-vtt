import { useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import type { Character } from "#shared/model.ts";
import { useHandBack } from "../../lib/handBack.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { useModule } from "../modules/Gate.tsx";
import { ResourceSheet } from "../resources/ResourceSheet.tsx";
import { ClassesSheet } from "../slots/ClassesSheet.tsx";
import { closeSetupSheet, setupSheetCharacter, setupSheetShown, setupSheetSlot, type OpenSetupSheet } from "./characterPage.ts";

/**
 * Draws the Classes sheet or the class resource sheet open on this Room page
 * (characterPage.ts setupSheetSlot), beside the page as PcStatsHost draws the
 * stat block editors, so what is typed in it lasts through whatever the page
 * shows. As it closes, focus goes back to what opened it (lib/handBack.ts).
 */
export function SetupSheetsHost() {
  const store = useScoped(setupSheetSlot);
  const open = useStore(store, (s) => s.open);
  useHandBack(useMemo(() => (open ? [open] : []), [open]));
  return open ? <SetupSheetOf key={open.id} open={open} onClose={() => closeSetupSheet(store, open.id)} /> : null;
}

function SetupSheetOf(props: { open: OpenSetupSheet; onClose(): void }) {
  const { characterId, sheet, back } = props.open;
  const character = useRoomView((s) => s.view?.characters[characterId]);
  const you = useRoomView((s) => s.you);
  const known = useRef<Character | null>(null);
  const works = setupSheetCharacter(known.current, character, you);
  known.current = works?.character ?? null;
  const opener = useRef(back.opener);
  const shown = setupSheetShown(sheet, { classResources: useModule("classResources"), spellSlots: useModule("spellSlots"), hitDice: useModule("hitDice") });
  const drawn = shown && works !== null;
  const { onClose } = props;
  // A part hidden here or from another window closes its sheet for good, so showing it again opens none (docs/design/design-v1-features.md 5, Effect).
  useEffect(() => {
    if (!drawn) onClose();
  }, [drawn, onClose]);
  if (!shown || !works) return null;
  const common = { ...works, opener, onClose };
  return sheet.kind === "classes" ? <ClassesSheet {...common} /> : <ResourceSheet {...common} mode={sheet.mode} />;
}
