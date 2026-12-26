import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ABILITY_KEYS, SKILL_KEYS, type AbilityKey, type SkillKey } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { ABILITY_ABBR, ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import { BODY_PAD, Dialog } from "../../components/Dialog.tsx";
import { NUMBER_FIELD_WIDTH } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, ActionRow, Add, ChooseLong, FillIn, Fold, Leave, Line, Main, PickAny, Pill, Remove, TickBox, Together, Type, TypeAlone } from "../../components/kinds/index.ts";
import { Help, Note } from "../../components/Panel.tsx";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { useLayoutSize } from "../device/layout.ts";
import { PickGrid } from "./PickGrid.tsx";
import { RecentDcs } from "./RecentDcs.tsx";
import {
  addChoice,
  allSaves,
  answerAsk,
  askOp,
  askStatus,
  closedAskText,
  defaultTargets,
  draftInput,
  editAsk,
  emptyDraft,
  fillDraft,
  missingPick,
  pendingAskCloseText,
  pickerSteps,
  pickerView,
  readRecent,
  readRecentDcs,
  recentLabel,
  recentOf,
  rememberSaveDc,
  removeChoice,
  recentSaveDcs,
  seenSummary,
  sendLabel,
  switchesOf,
  typicalDcs,
  withRecent,
  writeRecent,
  type AskDraft,
  type AskFrom,
  type AskSheet,
  whoSummary,
} from "./logic.ts";
import { useLabels } from "../../state/labels.ts";

/**
 * The DM's "Request a roll" (docs/design/design-v1-dm-tools.md 3.3,
 * docs/design/design-v1-roll-request.md 4): what to roll, picked whole in one of
 * three groups (a save, a check, or one of the 18 skills), "Or a second
 * choice" for one the creature picks from, who is asked and what players
 * see as folds that say what they hold, and in the foot the DC or none and
 * what Send sends. Send asks every ticked creature's player and opens the
 * live card.
 *
 * The sheet is as tall as what it holds as it opens, with room for the line
 * the typical DCs take on a phone with the first pick. It keeps that height,
 * so no cell of the grid moves under a finger.
 */
export function RequestSheet(props: { from: AskFrom; onClose(): void }) {
  const labels = useLabels();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  const members = useRoomView((s) => s.view?.members);
  const characters = useRoomView((s) => s.view?.characters);
  const tokens = useRoomView((s) => s.view?.tokens);
  const meta = useRoomView((s) => s.view?.meta);
  const scenes = useRoomView((s) => s.view?.scenes);
  const viewing = useRoomView((s) => s.sceneId);
  const open = useRoomView((s) => Object.keys(s.view?.rolls ?? {}).length);
  // Worked out once, when the sheet opens: a creature that moves meanwhile keeps the tick the DM gave it.
  const [options] = useState(() =>
    members && characters && tokens && meta && scenes ? defaultTargets({ members, characters, tokens, meta, scenes }, props.from, labels, viewing) : [],
  );
  const [recent] = useState(() => readRecent(roomId));
  // Read once as the sheet opens, as its recent requests are, so a chip never moves under the DM's finger.
  const [recentDcs] = useState(() => readRecentDcs(roomId));
  const [sheet, setSheet] = useState<AskSheet>(() => {
    const draft = emptyDraft(
      options.filter((o) => o.ticked).map((o) => o.ref),
      switchesOf(recent),
    );
    return { draft: props.from.fill ? fillDraft(draft, props.from.fill) : draft, sending: false, error: null };
  });
  const { draft, sending, error } = sheet;
  // What the DM set up, as it was when the sheet opened: a swipe springs back once that has changed, until Send has it (docs/design/design-v1-sheet-swipe.md 4.5).
  const [opened] = useState(() => JSON.stringify(sheet.draft));
  const unsaved = !sending && JSON.stringify(draft) !== opened;
  const connected = useRoomView((s) => s.connection === "open");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const formId = useId();
  const set = (patch: Partial<AskDraft>) => setSheet((s) => editAsk(s, patch));
  const setError = (problem: string) => setSheet((s) => ({ ...s, error: problem }));
  // Every change to a choice goes through the draft's own rules (logic.ts), so a pick a rule refuses changes nothing here either.
  const change = (next: (d: AskDraft) => AskDraft) => setSheet((s) => (s.sending ? s : { ...s, draft: next(s.draft), error: null }));
  const pickers = useRef<HTMLDivElement>(null);
  const orButton = useRef<HTMLButtonElement>(null);
  // Or and Remove each take their own button away, so focus goes to what stands in its place rather than falling to the page.
  const [focusAfter, setFocusAfter] = useState<"second" | "or" | null>(null);
  useEffect(() => {
    if (focusAfter === null) return;
    setFocusAfter(null);
    if (focusAfter === "or") orButton.current?.focus();
    else pickers.current?.querySelector<HTMLElement>('[data-choice="1"] :is(input, select):not(:disabled)')?.focus();
  }, [focusAfter]);
  const [seenOpen, setSeenOpen] = useState(false);
  // With nobody asked yet the sheet can't send, so it shows who there is to ask.
  const [whoOpen, setWhoOpen] = useState(() => sheet.draft.ticked.length === 0);
  const size = useLayoutSize();
  const dcInFoot = useHeldWhileTyping(size.height >= (size.width < 320 ? FOOT_HOLDS_DC.narrow : FOOT_HOLDS_DC.wide));
  const ticked = (ref: ActorTarget) => draft.ticked.some((t) => sameRef(t, ref));
  const tick = (ref: ActorTarget, on: boolean) => set({ ticked: on ? [...draft.ticked, ref] : draft.ticked.filter((t) => !sameRef(t, ref)) });
  const status = useMemo(() => askStatus(draft), [draft]);
  const seen = useMemo(() => seenSummary(draft), [draft]);
  const who = whoSummary(options, draft.ticked);
  const hasDc = draft.dc.trim() !== "";
  const typical = typicalDcs(draft);
  const saveDcs = recentSaveDcs(draft, recentDcs);
  const saves = allSaves(draft);
  const spare = dcInFoot && typical === null && saveDcs === null && size.width < DCS_BESIDE ? theme.touch + theme.space(2) : 0;

  const send = () => {
    if (sending) return;
    const input = draftInput(draft);
    if (!input.ok) {
      setError(input.error);
      return;
    }
    const check = askOp(input.input, actions.newId(), open);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    // Closes on the server's answer, not at once, so a refusal keeps what the DM set up beside the reason.
    const n = actions.dispatch(check.op, {
      quiet: true,
      onAnswer: (answer, refusal) => {
        // Kept once the server takes it, whether or not the sheet is still open, so a repeat is one tap next time (4.7).
        if (answer === "taken") {
          writeRecent(roomId, withRecent(readRecent(roomId), recentOf(input.input)));
          if (input.input.test.kind === "save" && input.input.dc !== undefined) rememberSaveDc(roomId, input.input.dc);
        }
        if (!mounted.current) {
          // Closed while sending: no sheet is left to show why, so a failure says so in a toast.
          const text = closedAskText(answer, refusal);
          if (text) ui.notify(text, "error");
          return;
        }
        const outcome = answerAsk(sheet, answer, refusal);
        if (outcome.close) props.onClose();
        else setSheet((s) => ({ ...s, sending: false, error: outcome.sheet.error }));
      },
    });
    if (n === null) {
      setError("That request could not be sent. Check it and try again.");
      return;
    }
    setSheet((s) => ({ ...s, sending: true, error: null }));
  };

  // A request already sent goes out whatever the sheet does, so closing then cancels nothing: a word on where it stands instead.
  const close = () => {
    if (sending) ui.notify(pendingAskCloseText(connected));
    props.onClose();
  };

  const dcRow = (
    <Held held={sending}>
      <div style={{ containerType: "inline-size", minWidth: 0, width: "100%" }}>
        <PickRow label="DC">
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
            <div style={{ width: NUMBER_FIELD_WIDTH, flex: "none" }}>
              <TypeAlone
                aria-label="DC"
                form={formId}
                value={draft.dc}
                inputMode="numeric"
                enterKeyHint="send"
                autoComplete="off"
                placeholder="None"
                maxLength={2}
                onChange={(e) => set({ dc: e.target.value })}
              />
            </div>
            {/* A save's DC is the effect's (SRD 5.2.1 page 7), so only checks get the typical ones (page 6). A save has the ones this device sent last instead (docs/design/design-v1-qol.md 3, Q9). */}
            {typical ? (
              // Six in one line, else three over three, so that none stands alone on a phone with larger text.
              <Line dense label="Typical DCs">
                {[typical.slice(0, 3), typical.slice(3)].map((half) => (
                  <Line key={half[0]!.dc} dense>
                    {half.map((t) => (
                      <FillIn key={t.dc} aria-label={`${t.dc}, ${t.name}`} title={t.name} onClick={() => set({ dc: String(t.dc) })}>
                        {String(t.dc)}
                      </FillIn>
                    ))}
                  </Line>
                ))}
              </Line>
            ) : saveDcs ? (
              <RecentDcs dcs={saveDcs} onTap={(dc) => set({ dc: String(dc) })} />
            ) : null}
          </div>
        </PickRow>
      </div>
    </Held>
  );

  return (
    <Dialog
      title="Request a roll"
      onClose={close}
      width={theme.layout.dialog.md}
      phone="tall"
      fits={spare}
      backClose
      // It ends in a fold's line, which closes it itself.
      bodyStyle={{ fontSize: theme.font.body14, padding: `${BODY_PAD}px ${BODY_PAD}px 0` }}
      footer={
        // The page's own edge, 4 px further in than a foot of buttons stands, since the DC goes on the column of labels over it.
        <div style={{ flex: "1 1 100%", minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), paddingInline: theme.space(1) }}>
          {dcInFoot ? dcRow : null}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: theme.space(2), minWidth: 0 }}>
            {/* As high as the buttons beside it, so a line that wraps moves neither them nor the DC over it. Under 180 px a skill's line with its DC runs to three, so there it stands over the buttons instead. */}
            <div style={{ flex: "999 1 180px", minWidth: 0, minHeight: theme.touch, display: "grid", alignItems: "center", fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
              {error ? (
                <span role="alert" style={{ color: theme.color.dangerText }}>
                  {error}
                </span>
              ) : (
                <span>{status}</span>
              )}
            </div>
            {/* In 160 px and less a row of actions stands as a column (globals.css, rvtt-actions). At 168 px Cancel and Send stay side by side, beside the status on a 390 px phone and under it on a smaller one. */}
            <div style={{ flex: "1 1 168px", minWidth: "min(100%, 168px)" }}>
              <ActionRow
                leave={<Leave onClick={close}>{sending ? "Close" : "Cancel"}</Leave>}
                main={
                  // The form's submit, so Enter in the DC or the note sends (section 8).
                  <Main submit form={formId} busy={sending} busyWords={sendLabel(true, connected)} why={missingPick(draft) ?? undefined}>
                    Send
                  </Main>
                }
              />
            </div>
          </div>
        </div>
      }
    >
      <UnsavedInput unsaved={unsaved} />
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        onKeyDown={(e) => {
          // Enter sends from the DC and the note alone: on a radio or a checkbox a browser would submit the form too.
          const target = e.target as HTMLElement;
          if (e.key === "Enter" && target instanceof HTMLInputElement && (target.type === "radio" || target.type === "checkbox")) e.preventDefault();
        }}
      >
        {/* Locked while the request waits for the server, so nothing set after Send is lost when the sheet closes on the answer. Closing stays, outside it. */}
        <Held held={sending}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4) }}>
            {recent.length > 0 ? (
              <div style={{ containerType: "inline-size", minWidth: 0 }}>
                <PickRow label="Recent">
                  <Line dense label="Recent requests">
                    {recent.map((entry) => {
                      const label = recentLabel(entry);
                      return (
                        <FillIn key={label} title={entry.note ? `${label}: ${entry.note}` : label} onClick={() => change((d) => fillDraft(d, entry))}>
                          {label}
                        </FillIn>
                      );
                    })}
                  </Line>
                </PickRow>
              </div>
            ) : null}
            <div ref={pickers} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4) }}>
              {draft.choices.map((_, i) => (
                <ChoicePicker
                  key={i}
                  draft={draft}
                  index={i}
                  narrow={size.width < theme.layout.wideMinWidth}
                  onStep={(step) => change((d) => step(d, i))}
                  onRemove={() => {
                    change((d) => removeChoice(d, i));
                    setFocusAfter("or");
                  }}
                  add={
                    draft.choices.length < LIMITS.rollChoices ? (
                      <Add
                        ref={orButton}
                        onClick={() => {
                          change(addChoice);
                          setFocusAfter("second");
                        }}
                      >
                        Or a second choice
                      </Add>
                    ) : null
                  }
                />
              ))}
            </div>
            {dcInFoot ? null : dcRow}
            <div>
              <Fold title="Who" value={who} open={whoOpen} onToggle={() => setWhoOpen((v) => !v)}>
                {options.length === 0 ? (
                  <Help>No player plays a character yet.</Help>
                ) : (
                  <PickAny label="Creatures">
                    {options.map((o) => (
                      <Pill key={o.key} picked={ticked(o.ref)} disabled={o.blocked} onClick={() => tick(o.ref, !ticked(o.ref))}>
                        {o.why ? `${o.name}, ${o.why}` : o.name}
                      </Pill>
                    ))}
                  </PickAny>
                )}
              </Fold>
              <Fold title="Player view" value={seen} open={seenOpen} onToggle={() => setSeenOpen((v) => !v)}>
                {/* Options that Send reads, so checkboxes rather than switches (docs/design/design-v1-visual.md 3.7). Each shows only while it applies (4.6). */}
                <Together>
                  {hasDc ? <TickBox label="Players see the DC" checked={draft.dcShown} onChange={(dcShown) => set({ dcShown })} /> : null}
                  <TickBox label="Players see pass or fail" checked={draft.resultShown} onChange={(resultShown) => set({ resultShown })} />
                  {hasDc && !draft.dcShown && draft.resultShown ? (
                    <Note>With the DC hidden, a typed answer is final once it passes or fails, and a rolled one at once, so changed totals cannot find the DC. You can reopen one from its card.</Note>
                  ) : null}
                  {saves ? <TickBox label="Against a spell" checked={draft.spell} onChange={(spell) => set({ spell })} /> : null}
                </Together>
                <Type
                  label="Note for the players"
                  value={draft.note}
                  maxLength={LIMITS.rollNoteChars}
                  placeholder="Such as against the poison"
                  autoComplete="off"
                  enterKeyHint="send"
                  onChange={(e) => set({ note: e.target.value })}
                />
              </Fold>
            </div>
          </div>
        </Held>
      </form>
    </Dialog>
  );
}

/**
 * The lowest screens whose foot holds the DC too, so that 200 px of the page
 * stay over it: with the header (61 px) and the sheet's gap (12 px), a foot
 * is at most 187 px, and 293 px where the screen is narrower than a phone at
 * 100% and every part of it takes a line. On a lower one the DC is a row of
 * the page.
 */
const FOOT_HOLDS_DC = { wide: 460, narrow: 570 };

/** The narrowest sheet with the six typical DCs beside their field: 34 px of its own edges, the label's 48, the field's 88 and, after 8 px, six of 44 px 4 px apart. */
const DCS_BESIDE = 462;

/** Keeps where the DC stands while someone types in it, since moving it would start the field anew and drop its focus. */
function useHeldWhileTyping(now: boolean): boolean {
  const [held, setHeld] = useState(now);
  useEffect(() => {
    if (held === now) return;
    const settle = () => {
      if (document.activeElement?.getAttribute("aria-label") !== "DC") setHeld(now);
    };
    settle();
    document.addEventListener("focusout", settle);
    return () => document.removeEventListener("focusout", settle);
  }, [held, now]);
  return held;
}

/** The 18 skills by name, each with its usual ability: "Perception (WIS)". */
const SKILLS_BY_NAME: readonly SkillKey[] = [...SKILL_KEYS].sort((a, b) => SKILLS[a].name.localeCompare(SKILLS[b].name));

const SKILL_CHOICES = SKILLS_BY_NAME.map((s) => ({ value: s, label: SKILLS[s].name, title: ABILITY_NAMES[SKILLS[s].ability] }));

/**
 * One choice's picker (docs/design/design-v1-roll-request.md 4.2): Save, Check and
 * Skill, each a view of the choice's one pick (`pickerView`), so a tap in
 * any group replaces the whole pick. With two choices each is a named group
 * with Remove. The line under the skills holds the second choice's Add and
 * the picked skill's ability, and stands from the start, so a pick moves
 * nothing.
 */
function ChoicePicker(props: { draft: AskDraft; index: number; narrow: boolean; add: ReactNode; onStep(step: (draft: AskDraft, i: number) => AskDraft): void; onRemove(): void }) {
  const two = props.draft.choices.length > 1;
  const view = pickerView(props.draft, props.index);
  const whyId = useId();
  const title = props.index === 0 ? "First choice" : "Second choice";
  const pick = props.draft.choices[props.index];
  const abilities = (disabled: readonly AbilityKey[]) => ABILITY_KEYS.map((a) => ({ value: a, label: ABILITY_ABBR[a], title: ABILITY_NAMES[a], disabled: disabled.includes(a) }));
  return (
    <div
      role={two ? "group" : undefined}
      aria-label={two ? title : undefined}
      aria-describedby={view.why ? whyId : undefined}
      data-choice={props.index}
      // The groups measure the room they share, so each label stands beside its options or above them (globals.css .rvtt-pick-row).
      style={{ containerType: "inline-size", minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}
    >
      {two ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: theme.space(2) }}>
          <h3 style={{ margin: 0, fontSize: theme.font.body14, fontWeight: theme.weight.bold }}>{title}</h3>
          <Line>
            <Remove alone about={aboutOf(pick)} onRemove={props.onRemove}>
              {`Remove the ${props.index === 0 ? "first" : "second"} choice`}
            </Remove>
          </Line>
        </div>
      ) : null}
      <PickRow label="Save">
        <PickGrid label="Saving throw" columns="abilities" value={view.save.value} choices={abilities(view.save.disabled)} onChange={(ability) => props.onStep((d, i) => pickerSteps.save(d, i, ability))} />
      </PickRow>
      <PickRow label="Check">
        <PickGrid label="Ability check" columns="abilities" value={view.check.value} choices={abilities(view.check.disabled)} onChange={(ability) => props.onStep((d, i) => pickerSteps.check(d, i, ability))} />
      </PickRow>
      <PickRow label="Skill" table>
        <PickGrid
          label="Skill check"
          columns="skills"
          value={view.skill.value}
          choices={SKILL_CHOICES.map((c) => ({ ...c, disabled: view.skill.disabled.includes(c.value) }))}
          onChange={(skill) => props.onStep((d, i) => pickerSteps.skill(d, i, skill))}
        />
      </PickRow>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: theme.space(2), minHeight: theme.touch }}>
        <div style={{ flex: "none" }}>{props.add ? <Line>{props.add}</Line> : null}</div>
        {view.with ? (
          // A long skill takes two lines beside the Add rather than a line of its own, down to a 390 px phone.
          <div style={{ flex: "1 1 160px", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: theme.space(2), minWidth: 0 }}>
            <span aria-hidden="true" style={{ minWidth: 0, fontSize: theme.font.small, lineHeight: theme.leading.tight, color: theme.color.textMuted, textAlign: "end" }}>
              {SKILLS[view.with.skill].name} with
            </span>
            <div style={{ flex: "none" }}>
              <ChooseLong
                aria-label={`Ability for ${SKILLS[view.with.skill].name}`}
                value={view.with.value}
                onChange={(e) => {
                  const ability = e.target.value as AbilityKey;
                  props.onStep((d, i) => pickerSteps.with(d, i, ability));
                }}
              >
                {ABILITY_KEYS.map((a) => (
                  <option key={a} value={a} disabled={view.with!.disabled.includes(a)}>
                    {props.narrow ? ABILITY_ABBR[a] : ABILITY_NAMES[a]}
                  </option>
                ))}
              </ChooseLong>
            </div>
          </div>
        ) : null}
      </div>
      {view.why ? <Help id={whyId}>{view.why}</Help> : null}
    </div>
  );
}

/** One row of a picker: its label at the start while six options fit beside it, else above them, and above a `table` on every phone (globals.css). */
function PickRow(props: { label: string; table?: boolean; children: ReactNode }) {
  return (
    <div className={props.table ? "rvtt-pick-row rvtt-pick-table" : "rvtt-pick-row"}>
      <span aria-hidden="true" className="rvtt-pick-label" style={{ fontSize: theme.font.small, fontWeight: theme.weight.strong, color: theme.color.textMuted }}>
        {props.label}
      </span>
      {props.children}
    </div>
  );
}

function sameRef(a: ActorTarget, b: ActorTarget): boolean {
  return "tokenId" in a ? "tokenId" in b && a.tokenId === b.tokenId : "characterId" in b && a.characterId === b.characterId;
}
