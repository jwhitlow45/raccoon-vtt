import { useEffect, useId, useState, type ReactNode, type RefObject } from "react";
import type { Character } from "#shared/model.ts";
import { asInputs, CLASS_IDS, CLASS_NAMES, type ClassId, type CountAbility, type LevelUp } from "#shared/rules/classResources.ts";
import { ABILITY_NAMES } from "#shared/rules/skills.ts";
import { LIMITS } from "#shared/limits.ts";
import { LossRow } from "../../components/DeletePart.tsx";
import { DiscardQuestion } from "../../components/Dialog.tsx";
import { FieldRow, NUMBER_FIELD_WIDTH } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, ActionRow, ChooseLong, ChooseOne, Leave, Main, Remove, TickBox, TypeAlone } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help, Section } from "../../components/Panel.tsx";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { DiscardFoot } from "../clock/DiscardFoot.tsx";
import { useDiscard } from "../clock/useDiscard.ts";
import { Module } from "../modules/Gate.tsx";
import { useRoomActions } from "../../state/view.ts";
import { partWords, samePart } from "../edits/parts.ts";
import { sheetNews, useSheetSave } from "../edits/useSheetSave.ts";
import { CHARACTER_GONE } from "../tokens/characterPage.ts";
import { SheetDialog } from "../tokens/SheetDialog.tsx";
import { Select } from "../tokens/ui.tsx";
import {
  addOutcome,
  blockModifiers,
  editDraft,
  editOutcome,
  EMPTY_OWN,
  firstLevel,
  ownOutcome,
  pickClass,
  pickHelp,
  pickLevel,
  pickRows,
  removeOutcome,
  RESET_OPTIONS,
  startPick,
  startUpdate,
  tick,
  updateOutcome,
  updateTitle,
  type Outcome,
  type OwnDraft,
  type PickDraft,
  type Reset,
} from "./logic.ts";

/** What the sheet does: add one or more, update a class after a level rose, or edit one. */
export type SheetMode = { kind: "add" } | { kind: "update"; up: LevelUp } | { kind: "edit"; id: string };

type Tab = "class" | "own";

const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1);

const TABS: { value: Tab; label: string }[] = [
  { value: "class", label: "By class" },
  { value: "own", label: "Your own" },
];

/** What the add button can say, so a tick moves nothing beside it. Short enough to share a line with Cancel on the narrowest phone at 130%, which leaves the ticks in sight. */
const ADD_FACES = [{ words: "Add resource" }, { words: "Add resources" }];

/** A modifier as typed: a whole number, a plus sign allowed, within what a score of 1 to 30 gives. */
function modifierOf(text: string | undefined): number | null {
  const t = (text ?? "").trim().replace(/^\+/, "").replace(/[\u2212\u2013]/g, "-");
  if (!/^-?\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= -5 && n <= 10 ? n : null;
}

/**
 * The sheet that adds, updates and edits a character's class resources
 * (docs/design/design-v1-combat-controls.md 7.1). Add picks one of the twelve
 * SRD classes and its level, and ticks that class's resources there, their
 * counts from Appendix A, or makes one of the player's own. Update reads a
 * class's resources again at a new class level. Edit changes one, or
 * removes it with a second tap.
 *
 * Every change is one character.update holding the whole list, so the
 * sheet waits for the server's answer: its main button is busy, a refusal
 * stays in its status line beside what was set, and taken closes it. Cancel
 * with something typed or picked asks before it drops it.
 *
 * With `gone` the character is the viewer's no longer: `character` is its
 * last copy, what was typed and picked stays, and nothing can be saved.
 */
export function ResourceSheet(props: { character: Character; gone?: boolean; mode: SheetMode; opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const { character, mode } = props;
  const gone = props.gone === true;
  const actions = useRoomActions();
  const resources = character.resources;
  const editing = mode.kind === "edit" ? resources?.find((r) => r.id === mode.id) : undefined;
  const [tab, setTab] = useState<Tab>("class");
  const [pick, setPick] = useState<PickDraft>(() => (mode.kind === "update" ? startUpdate(resources, mode.up) : startPick(resources, character.level, character.classes)));
  const [modText, setModText] = useState<Partial<Record<CountAbility, string>>>({});
  const [own, setOwn] = useState<OwnDraft>(() => (editing ? editDraft(editing) : EMPTY_OWN));
  // The resource the fields were taken from, which the room's may leave behind.
  const [from, setFrom] = useState(editing);
  const [opened, setOpened] = useState(() => JSON.stringify({ pick, own }));
  // The list as the room holds it, with the resource being edited as the fields were taken from it.
  const now = asInputs(resources);
  const base = now.map((r) => (r.id === from?.id ? asInputs([from])[0]! : r));
  const edited = mode.kind === "edit" ? editOutcome(own, { resources, id: mode.id }) : null;
  const news = edited?.ok ? sheetNews("This resource has", "resources", { base, now, mine: edited.resources }, partWords("resources", asInputs([editing!]))) : null;
  const { sending, error: refused, discard, onNews, submit: save } = useSheetSave({ name: `Class resources of ${character.name}`, target: { t: "character.update", characterId: character.id }, part: "resources", now, news, onClose: props.onClose });
  const [invalid, setInvalid] = useState<string | null>(null);
  const error = invalid ?? refused;
  const formId = useId();
  const block = blockModifiers(character.stats);
  const draft: PickDraft = { ...pick, modifiers: { wis: modifierOf(modText.wis), cha: modifierOf(modText.cha) } };
  const unsaved = !sending && (JSON.stringify({ pick, own }) !== opened || Object.values(modText).some((t) => t?.trim()));
  // Fields nobody touched follow the room's.
  const follows = editing !== undefined && !unsaved && !sending && !samePart(asInputs([editing]), from && asInputs([from]));
  useEffect(() => {
    if (!follows) return;
    setOwn(editDraft(editing));
    setOpened(JSON.stringify({ pick, own: editDraft(editing) }));
    setFrom(editing);
  }, [follows, editing, pick]);
  const { armed, leave, onClose, stay } = useDiscard(unsaved, () => (discard(), props.onClose()), tab, pick, own, modText);
  const pickMode = mode.kind === "update" ? "update" : "add";
  const rows = pickRows(draft, resources, block);

  const sendOutcome = (outcome: Outcome) => {
    stay();
    setInvalid(outcome.ok ? null : outcome.error);
    if (!outcome.ok) return;
    if (!sending && !gone) save({ base, now, mine: outcome.resources });
  };

  const submit = () => {
    const ctx = { resources, block, characterLevel: character.level, newId: () => actions.newId() };
    const outcome =
      mode.kind === "edit"
        ? editOutcome(own, { resources, id: mode.id })
        : mode.kind === "update"
          ? updateOutcome(draft, { ...ctx, characterLevel: character.level ?? mode.up.guess })
          : tab === "own"
            ? ownOutcome(own, ctx)
            : addOutcome(draft, ctx);
    sendOutcome(outcome);
  };

  const fresh = rows.filter((r) => r.ticked && !r.have).length;
  const mainLabel =
    mode.kind === "edit" ? "Save" : mode.kind === "update" ? "Update" : tab === "own" || fresh < 2 ? "Add resource" : "Add resources";
  const title = mode.kind === "edit" ? `Edit ${editing?.name ?? "a class resource"}` : mode.kind === "update" ? updateTitle(mode.up.classId) : "Add a class resource";
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setInvalid(null);
  };

  // The part's own sheet, drawn only while Class resources shows here, wherever it is opened from (docs/design/design-v1-features.md 3).
  return (
    <Module id="classResources">
      <SheetDialog
        title={title}
        onClose={onClose}
        opener={props.opener}
        width={theme.layout.dialog.md}
        news={news?.text ?? null}
        onNews={onNews}
        statusGrow
        statusAbove={armed}
        status={
          armed ? (
            <DiscardQuestion />
          ) : error ? (
            <span role="alert" style={{ color: theme.color.dangerText }}>
              {error}
            </span>
          ) : null
        }
        footer={
          <DiscardFoot asking={armed} about={aboutOf(tab, pick, own, modText)} onStay={stay} onDiscard={props.onClose}>
            <ActionRow
              leave={<Leave onClick={leave}>Cancel</Leave>}
              main={
                <Main submit form={formId} faces={mode.kind === "add" ? ADD_FACES : undefined} busy={sending} busyWords="Saving" disabled={gone}>
                  {mainLabel}
                </Main>
              }
            />
          </DiscardFoot>
        }
      >
        <UnsavedInput unsaved={unsaved} />
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => {
            // Enter saves from a text field alone: on a checkbox or a radio a browser would send the form too.
            const target = e.target as HTMLElement;
            if (e.key === "Enter" && target instanceof HTMLInputElement && (target.type === "radio" || target.type === "checkbox")) e.preventDefault();
          }}
        >
          <Held held={sending}>
            <div style={{ display: "grid", gap: theme.space(4) }}>
              {gone ? (
                <Notice tone="warning" role="alert">
                  {CHARACTER_GONE}
                </Notice>
              ) : null}
              {mode.kind === "add" ? <ChooseOne<Tab> label="Add from" value={tab} choices={TABS} onChange={change(setTab)} fill /> : null}
              {mode.kind === "edit" ? (
                editing ? (
                  <OwnFields draft={own} onChange={change(setOwn)} />
                ) : (
                  <Help>It was removed meanwhile.</Help>
                )
              ) : mode.kind === "add" && tab === "own" ? (
                <>
                  <OwnFields draft={own} onChange={change(setOwn)} />
                  <Help>For Superiority Dice, a species trait, a feat or anything else counted.</Help>
                </>
              ) : (
                <ClassFields
                  draft={draft}
                  mode={pickMode}
                  rows={rows}
                  characterLevel={character.level}
                  modText={modText}
                  onModText={change(setModText)}
                  onClass={(classId) => change(setPick)(pickClass(pick, classId, resources, character.level, character.classes))}
                  onLevel={(level) => change(setPick)(pickLevel(pick, level, resources))}
                  onTick={(id, on) => change(setPick)(tick(pick, id, on))}
                  upFrom={mode.kind === "update" ? mode.up.classLevel : undefined}
                />
              )}
              {mode.kind === "edit" && editing && !gone ? (
                <Section label="Remove" divider={false}>
                  <LossRow lost="Removing it takes its count and what is spent of it.">
                    <Remove about={aboutOf(character.id, editing.id)} onRemove={() => sendOutcome(removeOutcome(resources, editing.id))}>
                      {`Remove ${editing.name}`}
                    </Remove>
                  </LossRow>
                </Section>
              ) : null}
            </div>
          </Held>
        </form>
      </SheetDialog>
    </Module>
  );
}

/**
 * A class, its level and its resources there (7.1). The level starts at
 * the character's, or at 1 with a word on where to set it, and a class
 * with nothing at that level says where its first comes. A count from a
 * modifier asks for it while ticked, unless the stat block gives it.
 */
function ClassFields(props: {
  draft: PickDraft;
  mode: "add" | "update";
  rows: ReturnType<typeof pickRows>;
  characterLevel: number | undefined;
  modText: Partial<Record<CountAbility, string>>;
  onModText(next: Partial<Record<CountAbility, string>>): void;
  onClass(classId: ClassId): void;
  onLevel(level: number): void;
  onTick(id: string, on: boolean): void;
  upFrom?: number;
}) {
  const { draft, rows } = props;
  const classId = draft.classId;
  const asked = new Set(rows.flatMap((r) => (r.ticked && !r.have && r.asks ? [r.asks] : [])));
  const levelHint =
    props.upFrom !== undefined
      ? `It was ${props.upFrom}. Leveled another class? Keep it at ${props.upFrom}.`
      : props.characterLevel === undefined
        ? "Set the character's level in Stats to fill this in."
        : undefined;
  return (
    <>
      {props.mode === "add" ? (
        <FieldRow label="Class" fill>
          <Select<ClassId | ""> label="Class" value={classId ?? ""} options={[...(classId === null ? [{ value: "" as const, label: "Choose a class" }] : []), ...CLASS_IDS.map((c) => ({ value: c, label: CLASS_NAMES[c] }))]} onChange={(c) => c && props.onClass(c)} />
        </FieldRow>
      ) : null}
      {classId ? (
        <>
          <FieldRow label={`${CLASS_NAMES[classId]} level`} hint={levelHint}>
            {/* A native picker of the twenty levels: a phone's own wheel, and nothing typed that a press must first commit. */}
            <ChooseLong aria-label={`${CLASS_NAMES[classId]} level`} value={String(draft.classLevel)} onChange={(e) => props.onLevel(Number(e.target.value))}>
              {LEVELS.map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </ChooseLong>
          </FieldRow>
          <Section label={`${CLASS_NAMES[classId]} ${draft.classLevel}`} divider={false}>
            {rows.length === 0 ? (
              <Help>{`No ${CLASS_NAMES[classId]} resources yet. The first comes at level ${firstLevel(classId)}.`}</Help>
            ) : (
              <div style={{ display: "grid" }}>
                {rows.map((row) => (
                  <TickBox
                    key={row.preset.id}
                    label={row.preset.name}
                    help={pickHelp(row, props.mode)}
                    checked={row.have !== undefined || row.ticked}
                    aria-disabled={row.have !== undefined}
                    onChange={(on) => props.onTick(row.preset.id, on)}
                  />
                ))}
              </div>
            )}
            {[...asked].map((ability) => (
              <ModifierField key={ability} ability={ability} text={props.modText[ability] ?? ""} onText={(text) => props.onModText({ ...props.modText, [ability]: text })} />
            ))}
          </Section>
        </>
      ) : (
        <Help>Choose a class to see its resources at its level.</Help>
      )}
    </>
  );
}

function ModifierField(props: { ability: CountAbility; text: string; onText(text: string): void }) {
  const name = `${ABILITY_NAMES[props.ability]} modifier`;
  return (
    <FieldRow label={name} hint="No stat block to read it from. Below +1 counts once.">
      <NumberBox>
        <TypeAlone aria-label={name} inputMode="numeric" enterKeyHint="done" autoComplete="off" placeholder="+3" value={props.text} onChange={(e) => props.onText(e.target.value)} />
      </NumberBox>
    </FieldRow>
  );
}

/** Where a typed number stands, as wide as every number field. */
function NumberBox(props: { children: ReactNode }) {
  return <div style={{ width: NUMBER_FIELD_WIDTH }}>{props.children}</div>;
}

/** A resource's own fields: its name, whether it spends an amount, its count and the rest that brings it back (7.1). */
export function OwnFields(props: { draft: OwnDraft; onChange(next: OwnDraft): void }) {
  const { draft } = props;
  const set = (patch: Partial<OwnDraft>) => props.onChange({ ...draft, ...patch });
  const most = draft.pool ? LIMITS.resourcePoolMax : LIMITS.resourceMax;
  return (
    <>
      <FieldRow label="Name" fill>
        <TypeAlone aria-label="Name" value={draft.name} maxLength={LIMITS.resourceNameChars} placeholder="Superiority Dice" autoComplete="off" enterKeyHint="done" onChange={(e) => set({ name: e.target.value })} />
      </FieldRow>
      <TickBox checked={draft.pool} onChange={(pool) => set({ pool })} label="Spend an amount" help="For a pool of points, such as Lay on Hands, where a use spends any amount." />
      <FieldRow label={draft.pool ? "Amount" : "Count"} hint={`1 to ${most}`}>
        <NumberBox>
          <TypeAlone aria-label={draft.pool ? "Amount" : "Count"} inputMode="numeric" enterKeyHint="done" autoComplete="off" value={draft.count} onChange={(e) => set({ count: e.target.value })} />
        </NumberBox>
      </FieldRow>
      <FieldRow label="Comes back on" fill>
        <Select<Reset> label="Comes back on" value={draft.reset} options={RESET_OPTIONS} onChange={(reset) => set({ reset })} />
      </FieldRow>
    </>
  );
}
