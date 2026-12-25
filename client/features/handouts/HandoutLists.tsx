import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { handoutPages } from "#shared/handouts.ts";
import type { Handout, HandoutDoc, Member } from "#shared/model.ts";
import { ErrorText } from "../../components/Field.tsx";
import { Act, Part, Parts } from "../../components/kinds/index.ts";
import { lineAbove } from "../../components/Row.tsx";
import { useHeldRows, usePressGuard, useRowPlaces, type HeldRows } from "../../components/rowsInPlace.ts";
import { theme } from "../../lib/theme.ts";
import { useScoped } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { SteadyLine } from "../dm/SteadyLine.tsx";
import { useLibrary } from "../images/library.ts";
import { usePanelShown } from "../panels.ts";
import { showHandoutOp } from "./handouts.ts";
import { loadRecent, offerable, recentHandoutsSlot, rememberShow, reshowInput, type RecentHandout } from "./recent.ts";
import { entryKey, entryOfShowing, heldShowing, recentRoomOf, reshowProblem, rowWords, shownOf, type HeldShow } from "./recentList.ts";

/** A handout's thumbnail in its row: a control's height, since a tap on it opens the handout. */
const THUMB_PX = 44;

/** What a row's picture opens: the showing, or the document or image that would show. */
export type HandoutLook = { kind: "handout"; id: string } | { kind: "doc"; id: string } | { kind: "image"; assetId: string; title: string };

/** A row while its show is on its way, or the words of what went wrong. */
type RowState = { busy: true } | { busy: false; problem: string };

/** Where the room search goes for Hide. */
const HIDE = { search: "dm.handouts.hide" };

const SHOW_FACES = [
  { words: "Show", players: "show" },
  { words: "Hide", players: "hide" },
] as const;

/**
 * The DM panel's handouts: those showing now, then the ones this device
 * showed in this room that are not (docs/design/design-v1-qol.md 3, Q11),
 * newest first. A list with nothing in it is not drawn.
 *
 * A row pressed here keeps its place until the panel is next opened, in
 * either list: its words say what the players see now, and its one button is
 * a Hide where the Show stood, or the other way round. A row that went to the
 * other list at once would bring the next one's button up under the finger
 * (D-261223-138).
 *
 * Members who left are dropped from a re-show's audience, and a recent
 * showing with no one left, or whose image or document is gone, is not
 * offered (recent.ts offerable).
 */
export function HandoutLists(props: {
  members: Record<string, Member | undefined>;
  docs: Record<string, HandoutDoc | undefined>;
  handouts: Record<string, Handout | undefined>;
  onView(what: HandoutLook, opener: HTMLElement | null): void;
}) {
  const { members, docs, handouts, onView } = props;
  const roomId = useRoomView((s) => s.roomId);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const assets = useAssets();
  const recent = useScoped(recentHandoutsSlot);
  // This device's list for the room, read once, which the DM menu reads too.
  useEffect(() => loadRecent(recent, roomId), [recent, roomId]);
  const entries = useStore(recent, (s) => s.entries);
  const seen = usePanelShown();
  const hidden = useHeldRows<HeldShow>(seen);
  const again = useHeldRows<HeldShow>(seen);
  const [states, setStates] = useState<ReadonlyMap<string, RowState>>(new Map());
  const [images, setImages] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const room = recentRoomOf(
    { members, handoutDocs: docs, handouts },
    images === null
      ? null
      : images
          .split(" ")
          .filter(Boolean)
          .map((id) => ({ id, kind: "handout" as const })),
  );
  const showing = useMemo(
    () => Object.values(handouts).filter((h): h is Handout => h !== undefined).sort((a, b) => (a.shownAt < b.shownAt ? 1 : -1)),
    [handouts],
  );
  const heldIds = new Set([...heldShowing(hidden.held, handouts), ...heldShowing(again.held, handouts)]);
  /** The handout a row stands for, while it shows. */
  const shownAt = (rows: HeldRows<HeldShow>, key: string) => {
    if (handouts[key]) return key;
    const id = rows.held.get(key)?.value.handoutId;
    return id !== undefined && handouts[id] !== undefined ? id : null;
  };
  const offers = (entry: RecentHandout | undefined) => entry !== undefined && reshowInput(entry, room, "") !== null;
  // A held row whose handout was hidden and can't be offered again, such as one whose image was deleted since, has nothing left to say.
  const nowKeys = useRowPlaces(
    showing.filter((h) => !heldIds.has(h.id)).map((h) => h.id),
    hidden.held,
  ).filter((key) => shownAt(hidden, key) !== null || offers(hidden.held.get(key)?.value.entry));
  const stay = new Set([...hidden.held.values()].map((row) => entryKey(row.value.entry)));
  const offered = new Map(
    offerable(entries, room)
      .map((e) => [entryKey(e), e] as const)
      .filter(([key]) => !stay.has(key)),
  );
  const recentKeys = useRowPlaces([...offered.keys()], again.held).filter((key) => !stay.has(key) && (offered.has(key) || shownAt(again, key) !== null));
  // One guard over both, since a row more in the first list moves the second.
  const guard = usePressGuard([...nowKeys, "recent", ...recentKeys]);

  const settle = (key: string, state: RowState | null) =>
    setStates((old) => {
      const next = new Map(old);
      if (state) next.set(key, state);
      else next.delete(key);
      return next;
    });
  const show = (rows: HeldRows<HeldShow>, key: string, entry: RecentHandout, row: HTMLElement | null) => {
    if (states.get(key)?.busy) return;
    const input = reshowInput(entry, room, actions.newId());
    const result = input ? showHandoutOp(input) : null;
    if (!result?.ok) return settle(key, { busy: false, problem: result?.error ?? "That handout can no longer be shown." });
    const op = result.op;
    const n = actions.dispatch(op, {
      quiet: true,
      onAnswer: (answer, refusal) => {
        if (answer === "taken") {
          loadRecent(recent, roomId);
          rememberShow(recent, shownOf(op, entry), Date.now());
        }
        const problem = answer === "taken" ? null : reshowProblem(answer, refusal);
        // Closed while it went: no row is left to say so, so a toast does.
        if (!mounted.current && problem) ui.notify(problem, "error");
        settle(key, problem ? { busy: false, problem } : null);
      },
    });
    if (n === null) return settle(key, { busy: false, problem: "That handout could not be sent." });
    rows.hold(key, { entry, handoutId: op.handout.id }, row);
    settle(key, { busy: true });
  };
  const hide = (rows: HeldRows<HeldShow>, key: string, id: string, entry: RecentHandout | null, row: HTMLElement | null) => {
    if (entry && offers(entry)) rows.hold(key, { entry, handoutId: id }, row);
    settle(key, null);
    actions.dispatch({ t: "handout.close", handoutId: id });
  };

  /**
   * Where the search's Shift+Enter comes to for Hide and for Show again
   * (features/search/catalog/dm.ts): the list's title. On one row's button an
   * Enter would hide, or show the players, another handout than the one that
   * was looked for. One shown again from the list below stays there, and with
   * none showing above, where a hidden one's row may still keep its place,
   * Hide comes to its button.
   */
  const shownAbove = nowKeys.some((key) => shownAt(hidden, key) !== null);
  const shownBelow = !shownAbove ? recentKeys.find((key) => shownAt(again, key) !== null) : undefined;
  const list = (label: string, rows: HeldRows<HeldShow>, keys: readonly string[]) => (
    <ul aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      {keys.map((key, i) => {
        const hold = rows.held.get(key);
        const shownId = shownAt(rows, key);
        const h = shownId === null ? undefined : handouts[shownId];
        const entry = (h ? entryOfShowing(h, docs) : null) ?? offered.get(key) ?? hold?.value.entry ?? null;
        if (!h && !entry) return null;
        const input = !h && entry ? reshowInput(entry, room, "") : null;
        const pages = h ? handoutPages(h) : input && "pages" in input ? input.pages : entry?.kind === "image" ? [{ assetId: entry.assetId }] : [];
        const title = h?.title ?? entry!.title;
        const words = rowWords({ title, to: h?.to ?? input?.audience ?? entry!.to, pages: pages.length }, members);
        const state = states.get(key);
        const thumb = pages[0]?.assetId;
        return (
          <li key={key} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1), alignContent: "start", boxSizing: "border-box", minHeight: hold?.height, paddingBlock: theme.space(2), ...lineAbove(i === 0) }}>
            <EndRow
              end={
                // One button in both states, so a press by keys keeps the focus here and never lands on the next row's.
                <SwapGuard now={h ? "hide" : "show"}>
                  <Act
                    players={h ? "hide" : "show"}
                    faces={SHOW_FACES}
                    aria-label={h ? words.hide : words.show}
                    {...(key === shownBelow ? HIDE : null)}
                    busy={!h && state?.busy === true}
                    busyWords="Showing"
                    onClick={(e) => {
                      const row = e.currentTarget.closest("li");
                      if (h) hide(rows, key, h.id, entry, row);
                      else if (entry) show(rows, key, entry, row);
                    }}
                  >
                    {h ? "Hide" : "Show"}
                  </Act>
                </SwapGuard>
              }
            >
              <span style={{ display: "flex", alignItems: "center", gap: theme.space(3) }}>
                <button
                  type="button"
                  aria-label={`View ${title}`}
                  onClick={(e) => onView(h ? { kind: "handout", id: h.id } : entry!.kind === "doc" ? { kind: "doc", id: entry!.docId } : { kind: "image", assetId: entry!.assetId, title }, e.currentTarget)}
                  style={{ flex: "none", display: "block", padding: 0, border: "none", background: "transparent", cursor: "pointer", borderRadius: theme.radius.sm }}
                >
                  <img src={thumb ? assets.url(thumb, "thumb") : undefined} alt="" width={THUMB_PX} height={THUMB_PX} style={{ display: "block", objectFit: "cover", borderRadius: theme.radius.sm, background: theme.color.bg }} />
                </button>
                <span style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5) }}>
                  <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}>{title}</span>
                  <SteadyLine strong={h !== undefined} other={h ? words.to : words.shown}>
                    {h ? words.shown : words.to}
                  </SteadyLine>
                </span>
              </span>
            </EndRow>
            {state && !state.busy ? <ErrorText>{state.problem}</ErrorText> : null}
          </li>
        );
      })}
    </ul>
  );
  const library = entries.some((e) => e.kind === "image") ? <LibraryImages onImages={setImages} /> : null;
  if (nowKeys.length === 0 && recentKeys.length === 0) return library;
  return (
    <div {...guard}>
      {library}
      <Parts>
        {nowKeys.length > 0 ? <Part title="Showing now" {...(shownBelow === undefined ? HIDE : null)}>{list("Handouts showing", hidden, nowKeys)}</Part> : null}
        {recentKeys.length > 0 ? <Part title="Recent handouts" search="dm.handouts.recent">{list("Recent handouts", again, recentKeys)}</Part> : null}
      </Parts>
    </div>
  );
}

/** Around a row's one button, which turns from Show into Hide where it stands: the second tap of a double tap does nothing in this row, while the other rows take a press at once. */
function SwapGuard(props: { now: "show" | "hide"; children: ReactNode }) {
  return <span {...usePressGuard([props.now])}>{props.children}</span>;
}

/**
 * Reads the room's library, only while an image is among the recent ones, to
 * leave out one deleted since. It draws nothing, and stands beside the lists
 * so that they stay mounted as the first image joins them. The ids go as one
 * string, which is the same until the images change.
 */
function LibraryImages(props: { onImages(ids: string | null): void }) {
  const roomId = useRoomView((s) => s.roomId);
  const { rows } = useLibrary(roomId);
  const ids = rows
    ? rows
        .filter((a) => a.kind === "handout")
        .map((a) => a.id)
        .join(" ")
    : null;
  const { onImages } = props;
  useEffect(() => onImages(ids), [ids, onImages]);
  return null;
}
