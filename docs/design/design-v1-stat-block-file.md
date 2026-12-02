# raccoon-vtt: the stat block shape from core, and opening a stat block file

Status: built (2026-12-01). Decisions D-261201-001 to 039, D-261201-159, and the build's D-261201-160 to 177. The stat block fields, their text rules, the image shape and the file's reader come from raccoon-core, vendored in `core/` by `pnpm core:sync` at v0.3.0. The "As built" section at the end says where the build went its own way.

## 1. Summary

Two parts. First, the stat block's shape moves to core: the text rules every name and note follows, the image reference, the challenge ratings and the stat block fields, which RaccoonVTT now imports, with a test beside `OP_VERSION` that stops a change to them from reaching a room without a version step (section 5). No stored byte changes.

Second, the monster editor, which fills its fields from pasted text today (`client/features/monsters/parse.ts`), gains **Open a stat block file** beside **Paste a stat block**. It reads a `.statblock.json` file, a stat block another program saved in the `raccoon-stat-block` format, and fills every field at once, for the DM to check before **Save**. A file can also be dropped on the open editor. It works in every stat block editor: **New monster**, a room monster's **Edit**, and a companion's stat block for the DM or the character's players. The file is read on the device. Nothing reaches the room before **Save**, which sends the editor's usual op. No op, protocol, snapshot or server change.

## 2. The import in the monster editor

### 2.1 What a DM sees (D-261201-015, 016, 017, 024, 036, 037)

The editor's top box holds "Paste a stat block". A second control sits beside it in a row that wraps: **Open a stat block file**, the app's `FileButton` (`client/features/dm/controls.tsx`). When the editor replaces a saved monster or block, it reads **Open a file and replace every field**, as the paste box's button reads "Read it and replace every field".

Picking a file reads it and fills every field at once, as **Read the stat block** does. The token image already chosen stays, as a paste keeps it. Nothing is saved: **Save** is the commit point, **Cancel** asks to discard, and the byte notice and problem list work as for a paste. Rejected: a confirm step between reading and filling.

`FileButton` reads `useHeld` as `Button` does, so inside the editor's `Held` it takes the locked look and refuses picks. It is size md, so its text is 16 px, and the paste toggle and **Read the stat block** are md beside it, as dialogs use md. The picker's filter is `.json,application/json` on a computer and `accept=""` on a phone or iPad, as the Universal VTT picker does, since some phone file apps grey out JSON. While a read runs the button is not disabled, which would drop focus. A ref ignores a second pick, the label carries `aria-busy="true"`, and focus stays on it.

### 2.2 What it shows

The file's notices show whether the paste box is open or closed, in the top box under the buttons. A read of either kind clears the other's notice.

On a read, in a `role="status"` notice like the paste's read-back:
- "Read {name} from the file. Check every field below before you save."
- With an SRD mark, a help line: "The file marks it as a creature from the SRD {5.2.1 | 5.1}."

The SRD mark is shown and nothing about it is stored (D-261201-021).

On a refusal, a `role="alert"` danger notice, the fields left as they were: "This file could not be read." and one line:

| Case | Line |
| --- | --- |
| `empty` | "The file is empty." |
| `tooBig` | "The file is {n} KiB, and a stat block file is at most 64 KiB." (whole KiB, rounded up, or "{n.n} MiB" past 1,024 KiB) |
| `notText`, `notFile` | "It is not a stat block file." |
| `notJson` | "It is not a stat block file, or its JSON is broken." |
| `newerVersion`, `newerSchema` | "It was saved in a newer format than this app reads. An update to the app may read it." |
| `otherSystem` | "It holds a stat block for another game. This app reads D&D 5e stat blocks." |
| `halfCharacter` | "Its text holds half a character, which a stat block cannot hold." |
| `badSrd` | "Its SRD mark is not one this app can read." |
| `unknownKey` | "It holds fields a stat block file does not have." |
| `fields` | "Its stat block has lines this app cannot take:" then up to 5 lines, then "And {n} more." |
| the read fails, or anything after it throws | "The file could not be opened. Try again." |
| two or more dropped | "Drop one file at a time." |

**Field words (D-261201-022, 034).** Only issues whose path starts with `statBlock` and has length 2 or more reach the field words, with `statBlock` cut. `client/features/monsters/statBlockFile.ts` words two codes itself before `issueText` (`draft.ts`) sees the rest: `invalid_type` with no value ("{where} is missing.") or a value of another kind ("{where} holds the wrong kind of value."), told apart by `issue.input === undefined`, since core's reader parses with `{ reportInput: true }`, and `invalid_value` ("{where} is not one of the choices it can take."). `{where}` is `placeOf`'s name for the field, as the editor's problem list names it. "Up to 5" counts the distinct lines shown, and "{n} more" counts the distinct lines left. A file with bad fields is refused whole. Rejected: filling the valid fields and listing the rest.

An issue carries the value it refused, which can be the whole parsed file, nested about 32,000 deep. The words never hold it, and no issue is kept in state, logged, serialized or cloned: each is turned into words at once, through a new object that holds only what `issueText` reads.

A file over the room's monster budget (D-261201-023): 16 KiB (`LIMITS.monsterBytes`) is less than the file cap. Such a file fills the editor, the byte notice shows at once, and Save lists the problem.

### 2.3 Reads and saves never overlap (D-261201-036)

- While a read runs, **Save** shows busy and refuses a press, as it does while a companion save waits.
- A read starts only when the editor may take one: not held, not asking whether to discard, not gone, not in preview, and not already reading. The button is locked or hidden in each of those states.
- A read that answers after the editor entered any of those states, or after Cancel, is thrown away and changes nothing.
- The read path goes through `startRead` and `finishRead` in `statBlockFile.ts`, so both orders are unit-tested with a deferred read and a deferred save answer from `blockSave.ts`.

### 2.4 Drops (D-261201-017, 036)

While an editor is open, a window listener on every device stops the browser from opening a dropped file in the tab, which would lose the draft. A drag that holds no files (text dragged into a field) passes through untouched. A file drop is read when `event.target` is anywhere inside this editor's own `<dialog>` element and the editor may read. The dimmed backdrop is that `<dialog>` itself, so a drop on it reads too. A drop whose target is inside another dialog (the image picker or crop dialog over the editor), outside every dialog, or made in a state above, is stopped and ignored. Two or more files are refused. While files are dragged over the dialog, the top box is outlined and reads "Drop the file to read it". The outline clears on drop, on `dragend`, and 100 ms after a window `dragleave` whose `relatedTarget` is null unless another drag event comes first, since older Safari versions may send no `relatedTarget` on a `dragleave`, even between the editor's own parts. The listeners are removed when the editor unmounts. Drops read on any device where the browser delivers them, iPad split view included. Rejected: a drop zone in the box only.

### 2.5 UI checklist

- Loading: the read of at most 64 KiB is local. While it runs, the shared indicator ("Reading the file…") shows after its 200 ms delay, Save is busy, and the button is `aria-busy`.
- Keys and focus: the file input stays in the page inside its label, so Tab reaches it and Enter or Space opens the picker. Focus stays on the button through a read. No new key, so the shortcut sheet is unchanged: a file drop is a plain drag, which the sheet leaves to FEATURES.md.
- Screen readers: the status and alert notices are announced. The drop outline is a pointer extra, with the button as the way for everyone.
- Large interface sizes: at 130% the row wraps the two buttons onto two lines. 44 px targets, 16 px text.
- Alignment: the alignment sweep (`e2e/alignmentRoom.ts`) measures the top box with the read-back, with a refusal and with the drop outline, at 390 x 844, 320 x 568 and 1440 x 900, at 100% and 130%.
- Words: every line in 2.2, the two button labels, "Drop the file to read it" and "Reading the file…".

## 3. Privacy and security

- The file is untrusted. It is read on the device only, with no network fetch, and nothing leaves the device until Save, which sends the usual `monster.create`, `monster.update` or `companionBlock.*` op that the server checks again.
- Bounded before parsing: `File.size` is checked before `arrayBuffer()` is called, and core's reader checks the byte length again, decodes with `TextDecoder("utf-8", { fatal: true })` (a leading BOM is dropped), then calls `JSON.parse`. Nothing is executed or evaluated.
- The envelope is strict at every level, so an own `__proto__` key from `JSON.parse` is an unknown key and refused, never assigned.
- Text goes through core's text rules, and Save runs the editor's checks (`monsterInputSchema`, `companionBlockInputSchema`).
- Half characters (D-261201-035): the reader refuses any string, object key or value, holding a lone surrogate. The walk keeps an explicit stack, so the deepest nesting a file within 64 KiB can hold cannot overflow the call stack. A root that is nested arrays is `notFile` before the walk runs. The `try` around `JSON.parse` maps any error it throws, `RangeError` included, to `notJson`. The text rules refuse half characters too, and the walk gives the file its own words for it.
- A player can use the control for their own companion block. It grants nothing new.

## 4. The file format (D-261201-018, 019, 020, 021, 025, 033, 038)

Core holds the format, its reader and its writer in `core/rules/dnd5e/statBlockFile.ts`. The reader and the writer answer codes and never throw, and each program that reads the format gives the codes its own words (section 2.2). Rejected: core returning sentences.

1. **`statBlock` is the stat block fields without `defaultImage`.** A file with an image is refused as an unknown key, since an image is an asset of the program that wrote it.
2. **The SRD mark is `"srd": { "version": "5.2.1", "id": "goblin-warrior" }`.** `version` is `"5.1"` or `"5.2.1"`. `id` follows RaccoonVTT's stored SRD id rule exactly, so it matches the ids RaccoonVTT stores. A system prefix cannot tell the two SRDs apart.
3. **The 64 KiB cap is the format's.** `STAT_BLOCK_FILE_BYTES = 64 * 1024`. The writer and every reader refuse past it. RaccoonVTT's stored budgets stay its own.
4. **Text must be whole characters**, refused by reader and writer.
5. **The writer is pinned**: `JSON.stringify(file, null, 2)` and a newline, keys in the order `format`, `version`, `system`, `schemaVersion`, `statBlock`, `srd`. The reader ignores the file's name. A writer's caller names the file `<name>.statblock.json`, with `STAT_BLOCK_FILE_SUFFIX`.

```ts
export const STAT_BLOCK_FILE_FORMAT = "raccoon-stat-block";
export const STAT_BLOCK_FILE_VERSION = 1;
export const STAT_BLOCK_FILE_BYTES = 64 * 1024;
const srdMark = z.strictObject({ version: z.enum(["5.1", "5.2.1"]), id: z.string().min(1).max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/) });
export const statBlockFile = z.strictObject({
  format: z.literal(STAT_BLOCK_FILE_FORMAT),
  version: z.literal(STAT_BLOCK_FILE_VERSION),
  system: z.literal("dnd5e"),
  schemaVersion: z.literal(STAT_BLOCK_SCHEMA_VERSION),
  statBlock: z.strictObject(fileFields),
  srd: srdMark.optional(),
});
export function readStatBlockFile(bytes: Uint8Array): StatBlockFileRead;
export function writeStatBlockFile(file: StatBlockFile): StatBlockFileWrite;
```

**The reader** answers `{ ok: true, file }` or `{ ok: false, problem, issues? }`. It checks in this order:

1. `empty` (no bytes), then `tooBig`
2. `notText` (the decoder refuses the bytes), then `notJson` (any error `JSON.parse` throws, `RangeError` included)
3. `notFile`: not a plain object, or `format` is not the format's name. A wrong format with `version: 99` is `notFile`.
4. `newerVersion` for an integer `version` above 1, else `notFile` for any other value
5. `otherSystem` for a string other than `"dnd5e"`. `notFile` for an absent or non-string `system`.
6. `newerSchema` for an integer `schemaVersion` above core's, else `notFile`
7. `notFile` when `statBlock` is absent or not a plain object
8. `halfCharacter` (the walk)
9. `unknownKey` for a key the envelope or `statBlock` does not have, at any level
10. `badSrd` for an issue under `srd`
11. `fields` with zod's issues under `statBlock`. The parse runs with `{ reportInput: true }`, so each issue carries the value it refused.

**The writer** answers `{ ok: true, text }` or `{ ok: false, problem, issues? }`. It runs the same walk first (`halfCharacter`), then parses its input with `statBlockFile` (`invalid`, with zod's issues), writes the pinned text, and measures it as UTF-8 bytes against the cap (`tooBig`). It writes the lowest schema version that holds the block. RaccoonVTT does not write stat block files in this run (D-261201-026). Its tests use the writer to make their files.

**Later schema versions (D-261201-025, 033).** A block holds at version k when it parses under version k's file schema, which covers both a field the newer version added and a bound it widened. The step that raises the version keeps the older version's file schema beside its read step, for the writer's check and for reading older files. A block that holds at an older version is written at it, so RaccoonVTT keeps reading files from a newer core until a block needs the new version. Such a block is refused by an older RaccoonVTT, with the "newer format" words, until its build deploys.

Public words (D-261201-027): the app says "stat block file" and `.statblock.json`, and never where such files come from beyond "another program".

## 5. The stat block shape from core (D-261201-001 to 014, 029 to 032)

### 5.1 What moved

| File in `core/rules/` | Holds |
| --- | --- |
| `text.ts` | `LONE_SURROGATE`, `BROKEN_CHARACTER`, `whole`, `storable`, `SINGLE_LINE`, `NAME_CHARS`, `MULTI_LINE`, `wholeText`, `line`, `name`, `notes`, `MAX_NAME`, `MAX_NOTES` |
| `imageBounds.ts` | `ICON_KEY_RE`, and `MODEL_SHAPE` (`frames: 8`, `boxMax: 100`, `minSide: 0.25`, `maxSide: 4`), the stored format of a model frame. No zod |
| `image.ts` | `boxEdge`, `modelRef`, `assetImage`, `iconKey`, `iconImage`, `imageRef`, with a private asset id rule |
| `dnd5e/cr.ts` | `CR_VALUES`. No zod |
| `dnd5e/statBlock.ts` | `MAX_STAT_BLOCK_ENTRIES`, `hpValue`, the line schemas from `statLine` to `statEntries`, `statBlockFields` (with `defaultImage`), and `STAT_BLOCK_SCHEMA_VERSION = 1` |
| `dnd5e/statBlockFile.ts` | the file's envelope, reader and writer (section 4) |

Each definition is RaccoonVTT's, line for line with its doc comment. Only the file headers, the imports, `export`, and `MODEL_LIMITS.` becoming `MODEL_SHAPE.` (four tokens) differ. Core pins zod 4.6.7, and inside the app it resolves the app's own zod, so there is one zod instance. The converters (`shared/statBlock.ts`), the paste parser and the SRD data stay in RaccoonVTT for now. Rejected: moving them now (no consumer, no speed shape yet), and the fields without the text rules (a second copy of the rules every schema uses).

### 5.2 How RaccoonVTT reads it

- `shared/protocol.ts` imports the text rules, `imageRef`, `iconKey` and the stat block schemas from core, so every name, single-line text, note, image, hit point value and stat block line an op or a stored room carries is checked by core's rules. One copy of the text rules serves the whole app (D-261201-003, 030). It re-exports `MAX_NAME`, `MAX_NOTES` and `MAX_STAT_BLOCK_ENTRIES` for their importers, and `textSchemas` and `dmToolSchemas.iconKey` hold core's schemas.
- `server/rooms/stateSchema.ts` reads `statBlockFields` from core for stored monsters and companion blocks.
- Old paths keep working (D-261201-014): `shared/model.ts` re-exports `CR_VALUES` and `shared/imageRef.ts` re-exports `ICON_KEY_RE`. `shared/limits.ts`'s `MODEL_LIMITS` takes `frames`, `boxMax`, `minSide` and `maxSide` from `MODEL_SHAPE` (D-261201-004).
- `shared/saveOutcomeContract.ts` and `client/features/clock/calendarDraft.ts` use core's `SINGLE_LINE` and `NAME_CHARS` in place of their own copies.
- `shared/model.ts` keeps its hand-written `StatBlock`, `CustomMonster` and `ImageRef` types (D-261201-008), checked against core's fields at compile time (5.3).
- No stored byte changes (D-261201-011): `OP_VERSION` stays 70 and `SNAPSHOT_VERSION` 53, no migration step changes, and the client op, server op and stored room schemas' JSON shapes are byte-equal before and after.

### 5.3 The shape gate (D-261201-009, 010, 031)

`shared/migrate.statBlockShape.test.ts` sits beside `OP_VERSION` and fails when core's shape changes without the versions moving with it:

- **The hash.** `treeHash` (`core/sync.ts`) over the five shape files, `text.ts`, `imageBounds.ts`, `image.ts`, `dnd5e/cr.ts` and `dnd5e/statBlock.ts`: their whole source, comments too, since zod's JSON shape drops every refine and regex flag. `statBlockFile.ts` is outside it, since a file's envelope never reaches a room. `SHAPES` holds one row per shape rooms were stored with, today `{ sha256: "79b10716…", opVersion: 70, snapshotVersion: 53, schemaVersion: 1 }`. A hash that is not the last row's fails with the sync rule in its words.
- **The rows rule.** `opVersion`, `snapshotVersion` and `schemaVersion` rise strictly from row to row, the last row exceeds none of `OP_VERSION`, `SNAPSHOT_VERSION` and `STAT_BLOCK_SCHEMA_VERSION`, each later row's op and snapshot versions are where a step in `opMigrations` and `snapshotMigrations` ends, and the last row's `schemaVersion` is `STAT_BLOCK_SCHEMA_VERSION`. It is a guardrail for careful work, not a lock: it sees that versions rise and name real steps, not that the change made them.
- **The import guard.** Each shape file's value imports (`import … from`, `export … from`, a bare `import "…"` and `import()`) may name only `zod` or another of the five, so nothing outside the hash can change the shape.
- **The zod tripwire.** `ZOD = "4.6.7"`, kept apart from `SHAPES`, against the zod `shared/` loads. A new zod fails with words asking to move the pin with the protocol, replay and differential suites green, and to step versions only if they fail. Rejected: zod's version inside `SHAPES`, where every patch release would force version steps.
- **The types.** `StatBlock` and the output of core's fields are assignable both ways and have the same keys.

**Core's own pin (D-261201-032).** Core's `rules/dnd5e/schemaVersion.test.ts` pins `{ sha256, schemaVersion }` over the same five files, so core's own CI fails an edit to them that does not raise `STAT_BLOCK_SCHEMA_VERSION`, before any tag reaches RaccoonVTT. Image-only edits count, since RaccoonVTT's gate counts all five.

**A sync that changes the shape** does, in one change, what the comment above `SHAPES` lists: the tag with core's raised schema version, `OP_VERSION` and `SNAPSHOT_VERSION` steps as named constants with `migrate.test.ts`'s pins moved, a migration step for each (the identity where the shape only widens, a real step where it narrows), a new `SHAPES` row, `model.ts`'s types, the update note in `docs/self-hosting.md`, and every differential and replay fixture passing as recorded. The same comment lists the sanitizers that clean text with character classes of their own before it reaches a schema, which a change to the text rules checks by hand.

Rejected: hashing zod's JSON shape alone (it drops refines and regex flags), a single pinned hash with no versions, deriving `model.ts`'s types from core, and RaccoonVTT keeping its own text rules beside core's.

## 6. Cases

| Case | Expected | Test |
| --- | --- | --- |
| A valid file, picked | Every field filled, image kept, read-back shown, no frame or request sent | `e2e/statBlockFile.e2e.ts` SBF-1 |
| Save after a pick | `monster.create`, monster listed after a reload | SBF-1 |
| Replace on a saved monster | Replace label, fields replaced, Cancel asks to discard | SBF-2 |
| Read-back with the paste box closed, then a paste read | File notice shown, then cleared by the paste's | SBF-2 |
| Drop inside the editor's dialog, and on its backdrop | Fills as a pick. A text drag into a field is not stopped | SBF-3 |
| Drop inside the image picker over the editor, outside every dialog, two files dropped | Stopped, ignored, "Drop one file at a time." | SBF-3 |
| Too big, bad JSON, other system, newer format, empty, bad fields | Each line, fields kept | SBF-4 |
| A slow read | Save busy and refused, a second pick ignored, focus kept, Preview throws the read away | SBF-5 |
| A player's companion block on a phone | No filter, fills and saves through `companionBlock.create` | SBF-6 |
| Each code to words, the path filter, `invalid_value`, 5 distinct lines and "{n} more" | Exact words | `client/features/monsters/statBlockFile.test.ts` |
| A file with `name` missing, `name: 7` and `name: null`, through core's real reader | "Name is missing.", then "Name holds the wrong kind of value." twice | same |
| `tooBig` words of 66,560 bytes, 921,600 bytes and 50 MiB | "65 KiB", "900 KiB", "50.0 MiB" | same |
| `File.size` over the cap | Refused with `arrayBuffer()` called zero times | same |
| Read pending, then Save pressed | Save waits, then the read fills | same, deferred read |
| Companion save pending, then a pick or drop | Ignored, draft held | same, deferred save answer |
| Read pending, then Preview, discard question, gone or Cancel | Read thrown away | same |
| Any order of picks, answers, drops and state changes | One read at a time, a fill only for the read in progress while the editor may read, Save waits exactly while a read runs | same, randomized |
| Drop listeners after the editor closes | None left on the window, and no leave waiting | same, fake window |
| A dragleave with no related target, then nothing for 100 ms, or a drag event within 100 ms | Outline cleared, or kept | same, fake clock |
| A read that throws after the browser hands the bytes over | "The file could not be opened. Try again.", never a rejection | same |
| Core's shape files edited, a row that does not raise its versions or names no step, a shape file importing outside the five, another zod, `StatBlock` and core's fields apart | Fails with its words, or the typecheck fails | `shared/migrate.statBlockShape.test.ts` |
| A shape file edited without a raised schema version | Core's pin fails | `core/rules/dnd5e/schemaVersion.test.ts` |
| `shared/storable.ts`'s copies and core's | Equal source, flags, words and answers | `shared/storable.core.test.ts` |
| The editor's top box with a read-back, a refusal and the drop outline | Within 1 px | `e2e/alignmentRoom.ts` `sbf-read`, `sbf-refused`, `sbf-drop` |
| Each reader code, in order, and the writer's | Right code at each step | `core/rules/dnd5e/statBlockFile.test.ts` |
| Write then read, random blocks under the cap | Equal block | `core/rules/dnd5e/statBlockFile.prop.test.ts` |

## 7. Decisions and rejected options

- D-261201-001, 002: the shape moves to core in six files, the zod-free constants in files of their own so `model.ts` and `imageRef.ts` gain no zod. Rejected: the converters and parser now, one file for everything.
- D-261201-003, 030: one set of text rules for the whole app, core's. Rejected: RaccoonVTT keeping its own beside core's.
- D-261201-008: hand-written types in `model.ts`, checked both ways against core's at compile time. Rejected: types derived from core.
- D-261201-009, 010, 031: the source hash with an import guard and a `SHAPES` table of rising versions, and a zod tripwire apart from it. Rejected: zod's JSON shape, a single pinned hash, zod's version inside `SHAPES`.
- D-261201-011: no stored byte change, shown by the unchanged replay, differential and snapshot suites and one-time schema checks. Rejected: a committed JSON golden of the op schema.
- D-261201-032: core pins the same five files against its schema version. Rejected: core pinning only three of them.
- D-261201-159: `shared/storable.ts` keeps pinned copies of core's four half-character definitions, so the first page loads no zod. Rejected: importing core's, which put zod on every first page.
- D-261201-015: the button beside "Paste a stat block" in every monster and companion editor. Rejected: an entry in the Monsters panel.
- D-261201-016: a pick fills every field at once with a read-back, Save the commit point. Rejected: a confirm step.
- D-261201-017, 036: drops anywhere in this editor's own dialog, the guard on every device. Rejected: a drop zone in the box only, drops on computers only.
- D-261201-021: the SRD mark is a read-back line only. Rejected: storing where the block came from, offering the SRD monster instead.
- D-261201-022, 034: a file with bad fields is refused whole. Rejected: filling the valid fields.
- D-261201-023: a file over the room's 16 KiB monster budget fills the editor, and Save shows the problem. Rejected: refusing it at read.
- D-261201-024: the picker filters `.json` on computers only. Rejected: a filter on phones.
- D-261201-026: no stat block file export in this run. Rejected: a Download button now.
- D-261201-037: `FileButton` reads `useHeld`, size md, not disabled during a read. Rejected: disabling it during a read (drops focus), size sm (14 px).

## 8. As built

Where the build went its own way, with the decision ids from the decisions log.

### 8.1 The stat block shape from core

- **`shared/storable.ts` keeps copies** of core's `LONE_SURROGATE`, `BROKEN_CHARACTER`, `whole` and `storable` rather than importing them (D-261201-159). Importing `core/rules/text.ts` there, which builds zod schemas as it loads, pulled zod into a chunk every first page loads, 26.7 kB gzip more. `shared/storable.core.test.ts` holds each copy equal to core's: the regex's source and flags, the words, and the answers on pairs, lone halves at either end and in the wrong order, U+0000 and plain text. So the text rules exist once, and these four twice, pinned. `protocol.ts` imports `storable`, `whole` and `wholeText` from core itself.
- **`CR_VALUES` by a relative path.** `shared/model.ts` re-exports it from `../core/rules/dnd5e/cr.ts`, not `#core/…`, since the determinism check in `shared/rules/heights.test.ts` reaches `model.ts` and follows only relative imports.
- **The `StatBlock` check compares key sets too**, since two-way assignability lets through an optional key only one side has.
- **`shared/storable.schemas.test.ts`** walks core's `statBlockFields`, since `statBlockFieldsForImport` is gone.
- **The tripwire reads zod's version through `import.meta.resolve("zod/package.json")`**, the zod `shared/` actually loads, rather than a fixed `node_modules` path.
- **The sanitizers above `SHAPES`** are ten, three more than first counted (the PDF handout title's `cleanTitle`, and the image search's `clean` and `text`), named by file and function rather than line, so the list does not go stale.
- **`MODEL_LIMITS`** keeps one short comment per pair of shape keys, pointing to core.

### 8.2 The import in the monster editor

- **The button row.** Both buttons grow into the row (`flex: 1 1 auto`), so they fill it side by side on a computer and each fills its own line once they wrap, as the paste toggle filled the box before (D-261201-160).
- **Save during a read** keeps its "Save" label with the busy spinner, since "Saving…" would say something else (D-261201-161).
- **A refusal keeps the paste's read-back**, since the fields it describes are unchanged. Only a file that fills the fields clears it (D-261201-162).
- **A paste read throws away a file read in progress**, so the later choice wins (D-261201-163).
- **The drop outline** is the top box's border in the accent with the accent tint behind it, and "Drop the file to read it" as a help line under the buttons. A drag over the editor shows the copy cursor, and one elsewhere the no-drop cursor (`dropEffect`) (D-261201-164).
- **The one-file rule** lives in `guardDrops` (`statBlockFile.ts`), which hands the editor one file to pick or the refusal, so a unit test covers it (D-261201-165).
- **When a read is thrown away.** The editor drops the read in progress at once when Preview or the discard question opens, and an effect drops it when the editor is held or gone. `finishRead` also checks the editor's state as of its last render (D-261201-166).
- **A `fields` refusal with no field lines**, which core's reader never gives, since no rule sits above the block's fields, reads "It is not a stat block file." (D-261201-167).
- **"1,024 KiB"** takes a thousands separator, the one size it can show past 999 KiB (D-261201-168).
- **`FileButton` reads `useHeld` everywhere**, so the room import's and the handouts' pickers take the locked look inside a held group too, and it takes a `style`, as `Button` does (D-261201-169).
- **`FileButton`'s input covers its label**, see-through, as the Universal VTT picker's does, where it was a clipped pixel. The accessibility sweep's Tab walk files focus on a box under 2 px as focus on something that does not show, and the monster editor is the first surface it walks with a `FileButton` in it. The fix holds for every `FileButton` (D-261201-172).
- **Empty titles on file inputs laid over their buttons**, `FileButton`'s, the Universal VTT picker's, New scene's, Scene settings' map image, map phases' and the animated map's, so Chrome shows no "No file chosen" tooltip over a whole button (D-261201-175).
- **A dragleave with no related target clears the outline after 100 ms** (`LEAVE_MS`), and any drag event before then keeps it, since older Safari versions may send no `relatedTarget` on a `dragleave`, also between the editor's own parts. The timer waits on a clock the guard takes, so its tests run it by hand, and closing the editor clears it (D-261201-173).
- **`readFile` reads and words the file inside one `try`**, so anything that throws after the browser hands the bytes over is "The file could not be opened. Try again." too, and the editor's read always ends (D-261201-174).
- **Files.** The words, the read state and the drop guard are in `client/features/monsters/statBlockFile.ts`, free of React. `placeOf` in `draft.ts` is exported for the field words. The monster editor's control-site count in `client/features/modules/surfaces.ts` is 66 (D-261201-170).
- **Tests.** `e2e/statBlockFile.e2e.ts` runs on `E2E_PORT` plus 46, which `e2e/snapoff.e2e.ts` uses too: a shard runs its files one after another. Its files are core's sample block through core's own writer. SBF-5 holds the page's reads (`Blob.prototype.arrayBuffer`) to act during one. SBF-1, SBF-3, SBF-4 and SBF-6 measure the top box with `measureAlignment` and the buttons' words against their boxes' middles, at 1440 x 900 and 390 x 844 (D-261201-171).
