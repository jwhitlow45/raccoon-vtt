import { ActionRow, ChooseOne, Leave, Main, type Choice } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { AlertNote, Help } from "../../components/Panel.tsx";
import { SettingRow } from "../../components/SettingRow.tsx";
import type { ExportView } from "./content.ts";
import { tooMuchText, type FloorsChoice } from "./everyFloor.ts";
import { MadeFile, type Made } from "./made.tsx";
import { PX_PER_CELL_CHOICES } from "./size.ts";
import type { ExportChoices, ExportStatus } from "./useExport.ts";

/*
 * The rows that Export as image and Export as VTT file both have, in the
 * order both show them, with what each says of its own file as `help`.
 */

const FLOORS_CHOICES: readonly Choice<FloorsChoice>[] = [
  { value: "this", label: "This floor" },
  { value: "every", label: "Every floor" },
];
const VIEW_CHOICES: readonly Choice<ExportView>[] = [
  { value: "player", label: "Player view" },
  { value: "dm", label: "DM view" },
];

/** Why neither makes a file of an empty scene. */
const NOTHING_TO_EXPORT = "Nothing to export yet. Add a map image or build some rooms first.";

export function ScaleRow(props: { choices: ExportChoices; help: string | undefined; search: string | undefined }) {
  const { pxPerCell, setPxPerCell, words } = props.choices;
  const name = `Pixels per ${words.cell}`;
  return (
    <SettingRow name={name} help={props.help} search={props.search} wide>
      {(ids) => (
        <ChooseOne<number>
          label={name}
          describedBy={ids.helpId}
          value={pxPerCell}
          choices={PX_PER_CELL_CHOICES.map((v) => ({ value: v, label: `${v} px`, title: `${v} pixels per ${words.cell}` }))}
          onChange={setPxPerCell}
        />
      )}
    </SettingRow>
  );
}

/** Nothing on a scene of one floor. */
export function FloorsRow(props: { choices: ExportChoices; help(sceneName: string, floors: number): string; sceneName: string }) {
  const { every, everyFloor, floorsChoice, setFloorsChoice } = props.choices;
  if (!every) return null;
  return (
    <SettingRow name="Floors" help={everyFloor ? props.help(props.sceneName, every.total) : undefined} wide>
      {(ids) => <ChooseOne<FloorsChoice> label="Floors" describedBy={ids.helpId} value={floorsChoice} choices={FLOORS_CHOICES} onChange={setFloorsChoice} />}
    </SettingRow>
  );
}

export function VersionRow(props: { choices: ExportChoices; help: string }) {
  const { view, setView, reached } = props.choices;
  return (
    <>
      <SettingRow name="Version" help={props.help} wide>
        {(ids) => <ChooseOne<ExportView> label="Version" describedBy={ids.helpId} value={view} choices={VIEW_CHOICES} onChange={setView} />}
      </SettingRow>
      {reached ? <Help>{reached}</Help> : null}
    </>
  );
}

/** The button that makes the file, and under it how that goes and the file once it is made. */
export function ExportFoot(props: { choices: ExportChoices; fits: boolean; makes: { words: string; busy: string }; status: ExportStatus<Made>; onMake(): void; onClose(): void }) {
  const { choices, status, makes } = props;
  const { empty, everyFloor, words } = choices;
  const busy = status.kind === "busy";
  const made = status.kind === "made" ? status.made : null;
  return (
    <>
      <ActionRow
        leave={
          <Leave disabled={busy} onClick={props.onClose}>
            Close
          </Leave>
        }
        main={
          <Main solid={made === null} busy={busy} busyWords={makes.busy} why={empty ? NOTHING_TO_EXPORT : props.fits ? undefined : tooMuchText(words.cell)} onClick={props.onMake}>
            {makes.words}
          </Main>
        }
      />
      {status.kind === "busy" && status.making ? <Loading small delay={0} text={status.making} /> : null}
      {/* No floor reached says so in its own line above. */}
      {empty && !(everyFloor && everyFloor.floors.length === 0) ? <Help>{NOTHING_TO_EXPORT}</Help> : null}
      {status.kind === "error" ? <AlertNote>{status.message}</AlertNote> : null}
      {made ? <MadeFile key={made.url} made={made} cell={words.cell} /> : null}
    </>
  );
}
