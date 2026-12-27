import { useState, type RefObject } from "react";
import type { Scene } from "#shared/model.ts";
import { Act, ActionRow, Main, type Choice } from "../../components/kinds/index.ts";
import { AlertNote, Help } from "../../components/Panel.tsx";
import type { ExportView } from "./content.ts";
import type { FloorsChoice } from "./everyFloor.ts";
import { shareFile } from "./save.ts";
import { plural } from "./vttNotes.ts";

/**
 * What Export as image and Export as VTT file show once a file is made:
 * its name, size and notes, then Save or share where the device prefers
 * it, and Download (save.ts says why a second tap saves).
 */

/** What a format's options take. `search` is their place in the room search while they are the ones on screen, and focus lands `inside` as they open. */
export type OptionsProps = { scene: Scene; inside: RefObject<HTMLDivElement | null>; search: string | undefined; onClose(): void };

/** A made file: one floor's, or every floor's zip (`floors`). */
export type Made = { file: File; url: string; width: number; height: number; pxPerCell: number; share: boolean; notes: string[]; floors?: number };

/** What both forms offer, and why neither makes a file of an empty scene. */
export const FLOORS_CHOICES: readonly Choice<FloorsChoice>[] = [
  { value: "this", label: "This floor" },
  { value: "every", label: "Every floor" },
];
export const VIEW_CHOICES: readonly Choice<ExportView>[] = [
  { value: "player", label: "Player view" },
  { value: "dm", label: "DM view" },
];
export const NOTHING_TO_EXPORT = "Nothing to export yet. Add a map image or build some rooms first.";

/** What Export's line says of a file while the group is shut. An error says itself there (AlertNote). */
export const FOLD_MARKS = { idle: null, busy: "Making the file", made: "File ready to save", error: null } as const;

/** A run that a newer one overtook, which drops its result without a word. */
export class Overtaken extends Error {}

export function MadeFile(props: { made: Made; cell: string }) {
  const { made, cell } = props;
  const [shareFailed, setShareFailed] = useState(false);
  /** The share sheet is open. A second tap would be refused while it is, and read as a failure. */
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    if (sharing) return;
    setSharing(true);
    setShareFailed(false);
    try {
      if ((await shareFile(made.file)) === "failed") setShareFailed(true);
    } finally {
      setSharing(false);
    }
  };
  const file = { href: made.url, download: made.file.name };
  return (
    <>
      <Help>
        {made.floors !== undefined
          ? `Made ${made.file.name}: ${plural(made.floors, "floor")} at ${made.pxPerCell} px per ${cell}, ${formatBytes(made.file.size)}.`
          : `Made ${made.file.name}: ${made.width} × ${made.height} px at ${made.pxPerCell} px per ${cell}, ${formatBytes(made.file.size)}.`}
      </Help>
      {made.notes.map((n) => (
        <Help key={n}>{n}</Help>
      ))}
      {/* Where the device has no share sheet, Download is the one way to save. */}
      <ActionRow
        act={made.share ? <Act {...file}>Download</Act> : undefined}
        main={<Main {...(made.share ? { disabled: sharing, onClick: () => void share() } : file)}>{made.share ? "Save or share" : "Download"}</Main>}
      />
      {shareFailed ? <AlertNote>Sharing did not work here. Use Download instead.</AlertNote> : null}
    </>
  );
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
