import { useId, type CSSProperties, type Ref } from "react";
import type { KindState } from "../../lib/kindLooks.ts";
import { useHeld } from "../Held.tsx";
import { leadSign, type Lead } from "./Actions.tsx";
import { wear } from "./look.ts";
import { Faces, WITH_WORDS, type Busy, type Why } from "./Press.tsx";
import { Said } from "./Said.tsx";

/**
 * An Act that takes a file: Choose a map image, Import. The browser's own
 * file field lies unseen over it, so a tap opens the picker, a file can be
 * dropped on it, and a screen reader hears the words as the field's name.
 * A tap passed on to a hidden field would take no drop.
 *
 * Busy, or off with a reason, it keeps the focus and takes no file.
 */
export function ActFile(props: Lead & Busy & Why & {
  children: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** The room search's anchor id (features/search/entry.ts), on the field, which takes the focus. */
  search?: string;
  "data-opener"?: string;
  "aria-describedby"?: string;
  ref?: Ref<HTMLInputElement>;
  /** Never none. */
  onFiles(files: readonly File[]): void;
}) {
  const { children, icon, players, busy, busyWords, why } = props;
  const disabled = useHeld(props.disabled);
  const inert = !disabled && why !== undefined;
  const deaf = busy === true || inert;
  const state: KindState = disabled || inert ? "off" : busy ? "busy" : "rest";
  const { style, ...marks } = wear("act", state);
  const before = leadSign({ icon, players });
  const whyId = useId();
  return (
    <>
      <label className="rvtt-choice" {...marks} style={{ ...style, ...BOX, ...(before ? { textAlign: "start" } : null) }}>
        <Faces face={{ before, words: children }} busy={busy} />
        <input
          ref={props.ref}
          type="file"
          accept={props.accept}
          multiple={props.multiple}
          disabled={disabled}
          data-search={props.search}
          data-opener={props["data-opener"]}
          aria-describedby={[props["aria-describedby"], inert ? whyId : null].filter(Boolean).join(" ") || undefined}
          aria-disabled={inert ? true : undefined}
          aria-busy={busy ? true : undefined}
          // An empty title, or Chrome shows "No file chosen" under a mouse.
          title=""
          onClick={deaf ? (e) => e.preventDefault() : undefined}
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            // Cleared, so the same file can be picked again.
            e.currentTarget.value = "";
            if (files.length > 0 && !deaf) props.onFiles(files);
          }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" }}
        />
      </label>
      {inert ? (
        <span id={whyId} hidden>
          {why}
        </span>
      ) : null}
      <Said busy={busy} busyWords={busyWords} />
    </>
  );
}

const BOX: CSSProperties = { ...WITH_WORDS, position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center", maxWidth: "100%" };
