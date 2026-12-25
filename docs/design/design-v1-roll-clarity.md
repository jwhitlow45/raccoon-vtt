# Fresh-eyes batch 6: roll targets and what a roll means (FE-07, FE-22, FE-23)

Status: built (see As built), from draft 5. This is the "Roll interaction" contract and batch 6's design. Base: main lnuttuvr (8f2aff5f, v0.6.7, OP_VERSION 71, SNAPSHOT_VERSION 53), every code claim checked there, and C8's on batch 5 as built. Builds on design-v1-damage-source.md (A5 R1 to R4, F1, F6), on the names design (N1, N4) and the focus design, named names.md and focus.md below. Three later designs build on it: dice.md (batch 17) on P1, P2 and the chip rows, sheet.md (batch 14) on the attack's line and the HP entry, and charstart.md on the group save's fields. Decisions D-261222-300 to 319. Throwaway prototypes measured it and took the shots (appendix).

## Changes in draft 5

All in C8 and what follows from it (D-261222-049 r2, D-302 r4).

- **ROLL-O19:** a second Apply is a go-ahead for the creatures the words covered, once. When the entry's creatures change, the words and the go-ahead go and the roll is checked again. The number no longer loses its link, so the go-ahead still counts as the roll on the chips and in the Log.
- **ROLL-SOL-R4-01:** a roll is known by its roller and batch, not by a line (3.1). The line the Log cites stays separate.
- **ROLL-SOL-R4-02, ROLL-O20:** a held Enter or Space is one press on every control that applies, through one shared handler (C8, 3.3).
- **Notes for the builder** are in section 9.
- **Shorter:** C8 drops what the go-ahead now covers: the plain number after the words, the told entry after a refusal, and Undo as a case of its own.

The changes of drafts 2 to 4 that still hold are part of the text below.

## 1. Why

- FE-07: "Morgan was always the bright yellow button, as if it were the right choice, even when the skeleton was fighting Thistle. After I applied, the buttons shuffled around, so a second tap could hit the wrong person." (fe-shared-dm). fe-p1: "Right after I applied it, the big yellow button became 'Goblin Warrior 2'." Reproduced on main (shots 1 and 3): Thistle's chip leaves, Morgan stays yellow, Skeleton 2 slides into Thistle's place.
- FE-22: "My roll shows as 'Morgan rolled 1d20+2 (7) = 9' with no label" and "'Jake rolled in secret.' appears in the log many times and says nothing useful." (fe-shared-p4). fe-p3 read "10 [10]" with "a small second number that has no label". The formula field already takes a name ("1d20+5 Stealth" rolls with the label "Stealth", formula.ts parseRollText), but its hint shows only "fire".
- FE-23: "I expected '24 vs Thistle AC 12: hit' and an advantage/disadvantage toggle." (fe-shared-dm). The turn card's Attack has Advantage and Disadvantage only behind a hold or right-click, which nothing on the card shows.

# Part A. The Roll interaction contract

## A1. Apply to chips (FE-07)

- **C1. Neutral.** Every chip has the secondary look, on the turn card, under the Dice panel's newest roll and on a DM's roll toast. The order still ranks the roller's enemies first, nearest first (targets.ts applyTargets, D-261106-102), but no chip claims to be the choice.
- **C2. Stable.** A roll's creatures keep the order they were first drawn in for as long as the roll shows, on this Room page, shared by the turn card and the Dice panel's newest roll (the per-page `applySlot` store, keyed by the roll, 3.1). The order holds every creature offered, nearest enemies first or in selection order, and a token that moves never changes it. At most four chips are drawn at a time, the four on view. C7 shows the others. After the first draw:
  - An applied or busy creature stays in its place while its token is on this device's map. In a list that follows the selection (a roll with no creature of its own on the scene), either also leaves when its creature is deselected.
  - Any other creature stays while it is still offered (alive, HP this viewer may change, on the shown scene, and for a selection list still selected), and leaves otherwise. No gap is kept: the next one in the order joins the end of the four on view.
  - A newly offered creature, or one that left and is back, joins at the end of the order, checked if the roll landed on it.
  - The four on view start at their first chip, not at a number. So a creature that leaves or joins elsewhere in the order changes none of them. The one exception: once only four or fewer are left in the order, all of them show.
  - So applying, waiting and a refusal change no chip's box. A box changes only when a creature on view dies, leaves, appears or is picked, or on More creatures. A player's press selects that creature alone, as today, so in a selection list the others leave.
  - The first four are today's list, so a fresh roll looks as it does now, without the yellow and with C7's button where more are offered.
  - A toast's chips are fixed when it comes, and it closes once one lands, as today.
- **C3. Applied.** A chip whose creature the roll landed on keeps its place with a check before its name, in muted words, `aria-disabled="true"` (not `disabled`, so it keeps focus). Its name is "Applied 7 Piercing damage to Thistle".
  - A press on it, by pointer or key, by the DM or a player, sends nothing and fills nothing. One handler checks the applied creatures before it branches to `applyNow` or `fillEntry`.
  - The row's line then reads "Already applied to Thistle. Type the amount in its HP entry to apply it again." in the muted color. That stays true after Undo (C6). It replaces an earlier refusal in that line. It goes, and "Applied to Thistle and Morgan." is back, at the next press on another chip or on More creatures, and when an HP entry's amount from this roll lands. What stands under the row goes down by the longer words' extra line while they show, and back up when they go.
  - From the moment an HP entry sends this roll's amount until every answer is in, the chips of the creatures it went to are busy and ignore presses, for the DM and a player, on every surface. A creature whose answer is "taken" is then checked. A refused one is free again and the entry's own toast says why, as today. One whose answer was lost with the connection is free again, and the row says "This may have happened. Check the log.", as a DM's chip does today. The next press on it says so once more before one sends (C8). An entry's "Use 28" for that roll is not offered while the roll waits on any creature, from an entry or a chip.
  - The line "Applied to Thistle." stays as today, under the chips and C7's button. Its names are read from today's labels (names.md N1, N4). A stored name stands only for a token no longer in view.
- **C4. No width change.** Each chip reserves the width of its check form from its first draw (components/Button.tsx `ButtonGhost` stacked under it), so neither the busy spinner nor the check can rewrap the row. Measured with six offered creatures at eight sizes: every chip's box is the same before, while waiting, after applying and after a second press (appendix).
- **C5. Privacy (fe-plan section 4, FE-07).** A player's chips come from their projection, as today (only under their own rolls, D-261106-119). A token that leaves their view takes its chip with it, applied or not: no slot is kept for a creature they may not see. The DM's chips name hidden creatures as today. A secret roll's chips stay on the DM's surfaces. The order is device memory, never sent or stored.
- **C6. Undo** after a chip keeps the chip applied (D-261106-228 kept: nothing links the undo to the roll). The HP entry still applies the roll again.
- **C7. More creatures.** One roll can reach every creature offered, four at a time.
  - **When and where:** with more than four creatures in the order, a secondary button stands on a line of its own right under the chips, from the first draw. With four or fewer there is none. A toast has none, since it closes once one lands.
  - **A press** shows the next four in the order, fewer at its end, then the first four again. It applies nothing. An applied creature has its check whenever its four are on view.
  - **A second press within half a second** (`PRESS_AGAIN_MS`, client/lib/pressAgain.ts, the app's one time for a double tap) is ignored, so a double tap does not skip four. A press on a chip in that time is ignored too, so the second tap never applies anything, and so is one within half a second of the chips' first draw, where a new result can come to stand under a finger that taps twice. While a chip on view is busy the button ignores presses, as the other chips do, so a refusal's words never stand under other creatures.
  - **The "Applied to" line** stands under the button and names everyone the roll landed on, in the order it landed, whichever four are on view. With Thistle on the first four and Skeletons 2 and 3 on view, it still reads "Applied to Thistle." C3's words and a refusal go on a press of More creatures, since they answer a chip no longer on view.
  - **What moves, and when:**
    1. From the first draw, the block is taller by the button's line (the 44 px button and a 4 px gap at 100%). The chips' place is as tall as the tallest four neighbors in the order need, wherever the four on view start.
    2. After an apply, no chip moves and the button stays. The "Applied to" line opens under it and pushes the next attack's row down by that line, as today. That is all that moves.
    3. On More creatures, the names change inside the chips' place. The button and the line under it stay. Only where C3's words or a refusal go does the next attack's row come back up by their extra line.
    4. When a creature leaves or joins so that the order goes from five to four or from four to five, the button's line closes or opens. The chips' place can also change height then, if the tallest four changed. An apply never does either, since an applied creature stays even if the hit kills it. In a selection list a player's press can, since it selects one creature alone.
  - **Focus** stays on the button, so Enter goes on to the next four and never applies. Shift+Tab reaches the chips. If the button goes while it has focus, focus goes to the "Apply to" group, not to a chip.
  - **A screen reader** hears once "2 more creatures: Skeleton 2 and Skeleton 3.", and at the start again "The first 4 creatures: Morgan, Thistle, Bree and Wren." Each chip's own name says whether it is applied.
- **C8. Once per creature (D-261222-049).** On this device's Room page one roll lands on a creature once, whichever control sends it: a chip, a toast's button, or any HP entry filled by a chip or by Use.
  - **The link.** An entry filled from a roll stays linked to it until the number is edited or its mode changes. Nothing in C8 touches a typed amount.
  - **One check.** A chip and a linked Apply ask the roll's one record about each creature: landed (Undo does not change that, C6), on its way, lost (its answer never came) or free. The free ones are reserved in the same step, before anything is sent.
  - **Nobody free:** Apply sends nothing and says "Already applied to Thistle. Press Apply again to send it anyway.", or "Already applying to Thistle. …" while the first is on its way. The next Apply is a go-ahead. It sends the same number, damage types and Crit once, to the creatures the words covered, and it still counts as the roll on the chips and in the Log.
  - **When the entry's creatures change** (a group's picks, the tracker's selection), the words and the go-ahead go. The next Apply asks the record again.
  - **Some free:** Apply sends to them, as one undo step, clears the entry and says "Already applied to Thistle. Sent to the others only."
  - **One press is one press.** Presses within half a second of such words are ignored, and a held Enter or Space counts once, on every control here.
  - **A refusal** frees the creature once every answer of that Apply is in.
  - **A reconnect** keeps the reservation, since the change goes out again. Only where the room settles without its answer, or the change got too old to send, is the creature lost. The next press on it, from any control, sends nothing and says "This may have happened to Thistle. Check the log, then press again." (in an entry with the ending above). The press after that sends, or fills for a player.
  - **A group save's Apply** (D-261222-049 r3). The page sends one outcome for everyone, so it cannot send to the free creatures only. Before it sends, it asks the record about the creatures its plan deals damage to, under the key of the roll in its Damage field. A typed total has no roll and asks nothing.
    - **All free:** it reserves them and sends. Only creatures the plan deals damage to are recorded, so one that was skipped or took nothing keeps a free chip.
    - **Any already hit, on its way or lost:** it sends nothing and says "Already applied to Goblin 1. Press Apply again to send it anyway, or Skip Goblin 1." The next Apply sends the whole outcome. The words go when the creatures, their marks or the damage change. The half a second and the held key count here too.
    - **Apply again after a lost answer** never asks. It sends the same plan, which the server applies at most once. What becomes of it, an Undo included, settles only its own lost answer: one of a chip's or an entry's on the same creature is still said.
    - **Undo of the outcome** takes back only the landings that this outcome recorded, and Redo puts them back. The record keeps each landing with what sent it, so a creature that a chip or an entry also hit, before the outcome or after it, stays recorded, and the next Apply from any control asks about it. Unlike a chip (C6), the page knows which outcome the Undo took back, and it offers "apply again" itself.
  - **Limits, as today:** the record is this page's memory. A reload, another device or a second DM starts without it.

## A2. What an attack roll means (FE-23)

- **M1. The DM's comparison.** Right after an attack's result, and before any damage, the DM sees one line: "Against Morgan (AC 15): miss, Thistle (AC 12): hit." for a total of 13.
  - It lists the attacker's enemies among Apply to's ranking (the four nearest, enemies first) that have an AC above 0. With a neutral attacker every ranked creature is listed. Where nobody is listed there is no comparison, so a DM then gets no line unless the die decides (below).
  - The creatures are kept from the first draw on this page, so the line does not change as tokens move. Names and ACs are read live, so a Shield cast after the roll changes the verdict. A creature leaves the line only with its token.
  - Each "(AC 12): hit" stays on one line (non-breaking spaces), so no verdict stands away from its AC. Four creatures take three lines on an upright phone.
  - It is spoken once, with the result, in the words of the first draw.
  - A natural 1 and a face in the critical range get no comparison, whoever is listed. The card's result already says "Natural 1: a miss" or "Critical damage next." The Dice panel's newest roll does not, so its line reads "A miss." or "Critical Hit."
- **M2. Never sent.** The comparison is worked out on the DM's device from the DM's view and never stored, sent or logged. It invents no target: it lists the likely ones and the DM decides. It shows on the turn card's result and under the Dice panel's newest roll when that roll came from an Attack button.
- **M3. Players.** A player's own attack result (their turn card's row, the Dice panel's newest roll from an Attack button) reads "The DM decides if it hits." in the same place. A natural 1 or a face in the critical range reads as in M1. It is keyed on the tap having been an Attack, never on whether an AC exists, so a hidden AC and no AC read alike (design-v1-damage-source.md R3, D-261222-264).
- **M4. No AC reaches a player from someone else's roll.** A player's copy of a dice line they did not roll holds no `ac` (shared/project.ts projectDiceCtx), so no device draws "against AC 15: hit", "Hit" or "Miss" for them, whoever typed the AC. Their own roll keeps its `ac`. The DM's copy is whole. See 3.2 for why this needs no version step.
- **M5. One-roll choices on the card.** A turn card that lists attacks shows "Next roll" with the joined Adv and Dis under its title, the very choice of the Dice panel's "Next roll" (useDicePanel `adv`, `dis`, `press`), so pressing Adv on either shows it pressed on both, and the next d20 roll from anywhere takes it, as today. While a creature's attacks are still loading the card shows no pair for it. The pair and the attack rows appear together, from the same table. The hold or right-click menu stays. Secret is left to the menu and the panel: a DM's monster rolls start secret.

## A3. What a roll was for (FE-22)

- **P1. Labels.** Public rolls already show their labels everywhere (design-v1-damage-source.md R1). The formula field's hint now shows that words name a roll: "1d20+5 Stealth or 2d6+3 fire" where it fits, else "1d20+5 Stealth", else "1d20+5" (Roller.tsx PLACEHOLDER, chosen by the measured fit as `longHintFits` does today).
- **P2. An unnamed roll** shows its dice as asked where its label would stand on the Dice panel's newest roll, muted: "10 1d20 [10]", and "17 1d20+5 [12]" for a d20 rolled with Advantage, never the stored "2d20kh1+5" (`askedRoll(first)?.formula`, dice/logic.ts:202, D-261222-053). A screen reader hears the same text: "Rolled 17: 1d20+5, Advantage." The die chip then reads as the d20's face. Recent rolls rows already show a formula there.
- **P3. Secret runs (design-v1-damage-source.md R2).** In a player's Log, consecutive bare lines by one roller with nothing drawn between them are one row: "Jake rolled 2 times in secret.", at the last line's time. Recent rolls' existing run uses the same words (today "Bree rolled in secret 3 times."). Never a purpose, target, dice, total or count of dice. The count is of lines the player already holds. The session export keeps one line each.

## A4. Words

"Apply to", chip names as today. Applied chip: check and name, spoken "Applied 7 Piercing damage to Thistle". "Already applied to Thistle. Type the amount in its HP entry to apply it again." "More creatures", spoken "More creatures for this roll" (the tracker has a section named More creatures), then "2 more creatures: Skeleton 2 and Skeleton 3.", "1 more creature: Skeleton 3." or "The first 4 creatures: Morgan, Thistle, Bree and Wren." An HP entry's words are up to three sentences and one ending: "Already applied to Thistle.", "Already applying to Morgan.", "This may have happened to Bree. Check the log.", then "Press Apply again to send it anyway." or "Sent to the others only." A sentence names up to two creatures, else counts them: "Already applied to 3 of these creatures." A lost creature's chip or toast: "This may have happened to Bree. Check the log, then press again." "Next roll", "Adv" ("Adv, Advantage"), "Dis" ("Dis, Disadvantage"), group "For the next roll". "Against Morgan (AC 15): miss, Thistle (AC 12): hit." "The DM decides if it hits." "Critical Hit." "A miss." "Jake rolled 2 times in secret." Hints above. Adjacent fix: the card's natural 20 reads "25 to hit, Natural 20, Secret. Critical damage next." (today "Natural 20. Critical damage next., Secret", seen in fe-p2's shot 206).

## A5. Contract changes (design-v1-damage-source.md R3, D-261222-264)

- **No `LineParts.ac` and no SNAPSHOT_VERSION step.** R3 assumed batch 6 would store a private AC. This design stores none: comparisons stay on the DM's device (M2), and the only stored `ac` is the group attack's typed "Target's AC", stored exactly as today. The new build leaves it out of every copy a player's device gets of a line they did not roll (M4). A line names no target, so "where that player may know that AC" reduces to "they rolled it", and a per-reader part would hold the roller alone. An older build after a rollback projects `ac` as v0.6.7 does: nothing new is exposed, so no barrier is needed and rollback stays open.
- **D-261222-263 r2 holds as written.** No projection a stored op reads changes, at any op version (3.2), so there is nothing to gate, and the gating rule in `citedSource`'s comment stays true.
- **Where "The DM decides if it hits." shows.** R3 says every attack roll a player reads. A stored roll carries no mark that it was an attack (only `critOn` 18 or 19, options.ts d20Roll), so the Log, toasts and Recent rolls cannot key on it without an op step, and four testers praised the plain Log. The words show where the player looks for a verdict: their own attack result (M3). Keyed on the tap, never on an AC, so the side channel D-264 r2 closed stays closed.
- **R3, whole, to replace design-v1-damage-source.md's:**

> **R3. Verdict.** The DM's line keeps `ac` and its verdict: " against AC 15: hit", ": miss", ": Critical Hit". A player's device gets `ac` only on a line that player rolled, so nobody else's roll shows them an AC or a verdict from one. The rule applies to what a device is sent. Every projection a stored op reads keeps `ac` as stored, so no stored line, copy or decision changes and neither OP_VERSION nor SNAPSHOT_VERSION steps for it. An older build after a rollback sends `ac` as v0.6.7 did. A player's own attack result says "The DM decides if it hits." where the DM's shows the comparison, keyed on the tap having been an Attack, so a hidden AC and no AC read alike. The Log, toasts and Recent rolls add no words. No device computes a verdict from an AC its view does not hold (D-261222-009). (roll.md M1 to M4)

# Part B. Batch 6 design

## 1. What each person sees and does

- **DM, phone upright (390 x 844, shots 2, 4).** The turn card: "Next roll [Adv|Dis]" under the title, then the attack rows. Attack shows "13 to hit, Secret", then "Against Morgan (AC 15): miss, Thistle (AC 12): hit, Bree (AC 16): miss." Damage shows its line under that, then the chips, all alike. A tap on Thistle: busy, then Thistle with a check in the same place, "Applied to Thistle." below. A second tap on the same spot sends nothing and says so (C3). The card is one 44 px row (52 px with its gap) taller for the pair. The "Applied to" line pushes the next attack's row down 22 px, as it does today, and C3's longer words by one more line. The chips stay where they are. Six creatures are offered, so More creatures stands under the chips from the start (48 px at 100%) and one press shows Skeletons 2 and 3 (C7). Where the card has to scroll, a landed result brings itself into view as today, so the pair scrolls off the top.
- **DM, phone sideways, tablet, computer.** The same card in the alerts column or folded row (FightAlerts as today). The Dice panel's newest roll shows the same chips in the same order, the attack's line under a roll from a creature's Attack (Again included), and the asked dice for an unnamed roll. A player's damage roll toast offers neutral chips. With the token window and the Token tab both open, each HP entry can hold the same roll. The first Apply lands and the second says so (C8). The same goes for a phone's Token sheet over the folded bar.
- **200%.** The pair, the result lines and the comparison wrap. The card scrolls as today. Chips wrap to four lines at most, reserved widths included, and More creatures adds one.
- **Player.** Under their own damage roll, chips fill their HP entry as today (D-261106-174), neutral and stable. From Apply until the answer that chip is busy. Then it is checked and no longer fills. A second entry they filled from the same roll says it was already applied (C8). More creatures works as the DM's, from what their own map shows. Their own attack result: "The DM decides if it hits." Their Log reads one row per run of secret lines, and no AC on the DM's open group attack (shot 6). The field hint names a roll.
- **TV.** No dice UI and no log, as today. Nothing changes.

## 2. Privacy

| Device | Receives | Never receives |
|---|---|---|
| DM, co-DM | every line whole, `ac` included. Comparisons are drawn from its own view | (nothing new is sent) |
| A player | their own dice lines with `ac`, others' without. Chips, and whether More creatures shows, from their projection | another's `ac` or a verdict from it, a comparison, a chip or slot for a token outside their view, anything of a secret roll past the bare line |
| TV, player view export | no log, no dice UI | anything here |
| Archive page, export, "view as a player" | the reader's projection, same rule | as for that reader |

## 3. Model

### 3.1 State
No server state, op, permission or stored field. Client memory only:
- client/features/dice/apply.ts keeps each roll's record under the roll's key, `rollKey(line)` (new, targets.ts): `by|batch`, or the line's id for a line with no batch. As built, the roll's tag comes first where the device holds it (see As built). Today's key is the newest line in view, and the first in view is no better: hiding a creature takes its line from a player's copy, and the same roll then starts at another line.
  - Both fields reach a player today: `projectDiceCtx` copies `by`, and `batch` on every line that keeps a roll (shared/project.ts). A bare secret line has no batch, but it has no chip either. `batch` is a hash of the roller and the tag the roll was sent with (server/rooms/dice.ts:24), written once, so hiding or showing a line changes the lines and the amount, never the key. logic.ts:74 and useRollToasts.ts:30 group rolls by the same pair.
  - A chip carries its key as `roll`, set where chips are made (`useHpChips` and targets.ts `rollChip`), so an entry keeps the key it was filled with. options.ts is not touched. The line the op cites stays `lineIds[0]`, as batch 5 built it.
- `RollApplied` gains `order?: readonly string[]` (every offered holder, in the first draw's order), `from?: string` (the holder the four on view start at, none for the start), `again?: string` (the applied holder last pressed, for C3's words), `waits?: readonly string[]` (holders an HP entry sent this roll to and has no answer for, one entry per send, so a go-ahead beside a first send keeps the chip busy until both answer) and `lost?: readonly string[]` (holders whose answer never came, until a chip or a toast's button has said so, or the roll lands on them). Each `applied` entry gains its `tokenId`, for its name today. Per Room page, as today. Every write spreads the record, since `applyNow`'s answer builds a whole one today (apply.ts:156) and would drop the new fields.
- What clears what: a press on an applied chip sets `again` and clears `said`. `applyNow`, a player's press on a free chip, `recordApplied` and More creatures clear `again` and `said`.
- The entry's link is the chip it was filled with, as today. Its words and go-ahead are its own state, `told` (the words, the press's time and the entry's `hpDraftKey`), dropped when that key changes. A draft kept through a blackout leaves `told` out, so it comes back linked and Apply says so again.
- client/features/dice/against.ts keeps each attack line's listed token ids from its first draw that lists anyone, in a per-page slot of its own.
- useDicePanel.ts `LastRoll`: the form Again can send gains `attack?: true`, set by useRollOption's `d20` when `test.kind === "attack"` (a request never asks for an attack, options.ts routeOf) and kept by Again and its mode menu. Beside the op, never in it: the dice.roll schema is strict, and a unit test checks the sent op is unchanged. Recent rolls' Again starts from a stored line, which has no attack mark, so it sets none.

### 3.2 Projection (shared/project.ts)
- `Ctx` gains `forOp?: true`: a projection a stored op reads, whose answer is stored or decides what is. Set, at every op version and for live ops alike, in:
  - `lineReader`'s `ctxOfReader`, which settles lines, copies and parts.
  - `ctxForOp`: `projectStateForOp` (whether a trap step changed what a player sees), `projectEntityForOp` (corrections), and batch 5's `citedSource`, which as built takes the place of design-v1-damage-source.md 3.4's `projectLogEntryAt` (D-261222-663).
  - `seatView` when a reducer passes the op's envelope (reducer/tokens.ts:1048, which reads no line today).
- Batch 5's `settling` flag is another thing: it marks the reads that see an HP line's full recorded list, inside `lineReader` alone. The two are not merged, since `ctxForOp` must not set `settling`.
- `projectDiceCtx` copies `data.ac` when the viewer rolled the line (`mine`) or under `forOp`, else leaves it out.
- Why an op keeps it: a party line stores each reader's projected view (`lineReader`, `views`), so dropping `ac` there would make a replayed op write different copies. With the flag no op reads a dice line differently, so every stored line, copy, part, source and mark is byte for byte as today and no op step is needed. Copies are projected again when a device reads them (`projectLogEntryCtx` to `projectDiceCtx`), where the drop applies.
- The size guard reads a player's copy through `seatView` with no envelope, so it drops another's `ac` too. Those bytes then count in that player's stepped part, as any DM-only field does, and the exact part equals what they hold. Their own ops write no `ac` past their copy (their own roll keeps it), so OWN_WRITTEN is unchanged. At deploy, a stored line's `ac` moves from players' exact parts to their stepped parts, a few bytes each.
- OP_VERSION stays 71 (72 after batch 5) and SNAPSHOT_VERSION 53. No replay, migration, export or import change: stored data is unchanged.

### 3.3 Client
- client/features/dice/targets.ts: `stableTargets(prev, live, kept, view)`, pure, per C2: the whole order, and `from` handed to the next creature left in the order when its own leaves, or to the start, and always the start for an order of four or fewer. `onView(order, from)`: at most `MAX_APPLY_CHIPS`. `nextFrom(order, from)`, per C7. `applyTargets` gains `cap` (default 4, for toasts and against.ts), and the row reads it uncapped.
- ApplyTo.tsx: reads `order` and `from`, draws `onView` of `stableTargets`, writes both in a layout effect when they change. One `press(to)` sets `again` and returns for an applied holder, then fills for a player or applies for the DM. Neutral chips, the applied form (C3), `ButtonGhost` reserve (C4). A press on a lost holder takes it out of `lost`, sets `said` to its words and returns, and the chip then ignores presses for half a second by the same guard.
- apply.ts `claim(applies, chip, holders, as)`, C8's one check, which a go-ahead passes with every holder counted as free: it reads `applied`, `busy`, `waits` and `lost`, and in the same `setState` puts the free holders in `waits` (an entry) or `busy` (a chip). It returns the four lists. `applyNow` and `sendFilledEntry` both start with it, and nothing else writes those fields before a send.
  - `applyNow` resolves null for a landed holder as today, `APPLY_BUSY` for one on its way, and the lost words for a lost one.
  - `sendFilledEntry` sends to the free holders only and returns `{ sent, words }`. When every op has answered it takes them out of `waits`, records the taken, puts the "unknown" in `lost` with `said` set to `APPLY_UNKNOWN`, and does all of it in one write. An op the store would not queue counts as refused, as today.
- HpSection.tsx: `apply` calls `sendFilledEntry` while a chip fills it, with the go-ahead when `told` stands, else `sendHpEntry` as today. Words with nothing sent: it keeps the text, the chip and Crit, and sets `told`. Words with something sent: it clears as today, then shows them. They stand where the entry's errors stand (the strip's status line while it rests) and go at the next edit, mode, press or change of creatures. The entry says them once through an always-mounted `role="status"`, which only the resting strip has today. Its Use row leaves out a roll with a `busy` or `waits`.
- client/lib/heldKey.ts (new), one `onKeyDown` handler: a repeated Enter, or a repeated Space on a button, is prevented before the browser presses anything. It stands on the entry's form (the field, Apply and Use), ApplyTo's block and ToastParts.tsx's row of sends, never on single controls.
- The entry's steps (fill, edit, mode, change of creatures, Apply, told) are plain functions in hpDraft.ts, so HpSection.tsx and the random test run the same code.
- ApplyTo.tsx for C7, with an order longer than four: every run of up to four neighbors, one starting at each creature in the order, is drawn as `ButtonGhost` chips stacked in one grid cell with the four on view, hidden and inert. So the place's height follows from the order alone, never from where the view starts, and nothing is measured. `align-content: start`, so a shorter four does not stretch. The button writes `nextFrom`, clears `again` and `said`, ignores a press within half a second by `timeStamp`, and hands focus to the group (`tabIndex={-1}`) when it goes (section 9's note). The always-mounted status of the surface pressed holds C7's words until the visible line next changes after the press, so the old line is not said again.
- client/pages/ToastParts.tsx: every send button secondary, and the held key's handler on their row.
- client/features/dice/against.ts (new): `againstTargets(view, you, labels, sceneId, lines)` (whom to list, empty for a player) and `attackLine({ surface, role, roll, targets, view, labels })`, the one line of M1 and M3 for the card or the newest roll. Pure, with the per-page slot beside them.
- RollOptions.tsx `CardResults`: the line is a full-width item of the result box right after the attack's result, so the order is attack, line, damage, chips at every width. The first draw's words join the attack's spoken text and are held for that result, so later AC changes say nothing. `resultLine` reorders the natural 20 words (A4).
- Roller.tsx: `ModePair` (the joined Adv and Dis of `RollModes`, exported, no search anchors). `LastResult` draws `attackLine` under an `attack` roll and passes the flag to `panel.again`. Its spoken words join as on the card, except "Critical Hit." where `spokenVerdict` already says it. `useCommittedRoll` falls back to `askedRoll(first)?.formula` where neither the roll nor the surface names it, and returns the label it used, which `LastResult` draws muted (P2). The hint list (P1).
- TurnCard.tsx: `ModePair` with "Next roll" under the title when `model.attacks > 0`.
- LogPanel.tsx: rows from `secretRuns(displayLog(lines))` (client/features/log/format.ts). A run breaks at any other row, the older-lines boundary and the newer-lines boundary. shared/logText.ts `secretRunText(name, n)`. RecentRolls.tsx uses it.

## 4. Files

| File | Change | Lane |
|---|---|---|
| client/features/dice/targets.ts, apply.ts, ApplyTo.tsx, hpChips.ts | C1 to C8 | rc-chips |
| client/features/dice/groupSave/GroupSave.tsx | C8's record | rc-chips |
| client/features/tokens/HpSection.tsx, hpDraft.ts | the entry's words and go-ahead, no Use for a roll that waits (C3, C8) | rc-chips |
| client/lib/heldKey.ts (new) | C8's held key | rc-chips |
| client/pages/ToastParts.tsx | neutral sends, the held key | rc-chips |
| client/panels/LogPanel.tsx, client/features/log/format.ts, shared/logText.ts, client/features/dice/RecentRolls.tsx | P3 | rc-chips |
| shared/project.ts | M4, `forOp` | rc-attack |
| client/features/dice/against.ts (new), RollOptions.tsx, options.ts, Roller.tsx, useDicePanel.ts, useRollOption.ts | M1 to M3, P1, P2, A4 fix | rc-attack |
| client/features/combat/TurnCard.tsx | M5 | rc-attack |
| FEATURES.md, docs/dm-guide.md | each lane's last commit | both |

## 5. Keyboard, focus, screen readers, reduced motion

- No new key or gesture: no shortcut sheet or FEATURES key change. The card's pair adds two Tab stops after Dismiss. Escape order unchanged (D-261222-020).
- A pressed chip keeps focus through busy and applied (aria-disabled), so a keyboard user's next Tab goes on from it, and Enter again only says it was applied. Today the chip left and focus fell to the page.
- More creatures comes after the chips in Tab order and keeps focus on its press (C7). When it goes with focus on it, focus.md 1.8 would name the group's first control. That control changes a creature's HP, so the group itself takes it.
- An Apply that sends nothing leaves focus where it was, in the field or on Apply, and its words are said once. The button stays on, since the number is still there.
- The chip row's group stays "Apply to". The pair's group is "For the next roll", inside the card's named group, its buttons `aria-pressed`. The attack's line joins the result's polite region once (M1). C3's words go through the row's always-mounted status.
- No motion.

## 6. UI checklist

- **Loading:** chips keep today's busy state. Comparisons, words and the pair read state the device holds.
- **Keys and focus:** section 5.
- **Screen readers:** names in A4, regions in section 5.
- **Large sizes:** the turn card and the Dice panel's newest roll are in the alignment sweep (e2e/alignmentRoom.ts holds Apply to). rc-attack adds the card with the pair and a comparison to the sweep's card root if it is missing. Measure at 1440 x 900, 820 x 1180, 844 x 390, 390 x 844 and 320 x 568 at 100% and 130%, and 1440 x 900 and 390 x 844 at 200%. C8's words are longer than most entry errors, so check them whole in the window, the panel and the resting strip at each size.
- **Words:** A4, verbatim.

## 7. Cases

| Case | Expected | Test |
|---|---|---|
| Skeleton's damage, Morgan and Thistle 5 ft off | four chips, all secondary, Morgan first | ApplyTo render, combat qe-2 |
| Apply to Thistle | Thistle checked in place, same box, others unmoved, "Applied to Thistle." | targets.test, combat qe-2 (box compare) |
| Second tap at the first tap's coordinates, DM | Thistle's chip again, nothing sent, C3's words | apply.test, combat qe-2 |
| Player: a checked chip pressed by pointer, then by Enter, on their card and the newest roll | nothing fills the HP entry, C3's words | apply.test, ApplyTo render, playerphone |
| Undo, then the checked chip | nothing sent, C3's words, and the typed amount applies | combat qe-3 |
| A chip busy on the card | busy in place on the card and the newest roll alike | combat qe-2 |
| Six offered, apply one: waiting, taken, refused | the same four chips, every box equal at each step, the button's too | targets.test, combat qe-2 |
| Next attack's row after an apply | down by the "Applied to" line once, as today, never by a chip row | fe-attack |
| Four creatures compared, 320 px to 1440 px, 100% to 200% | every "(AC 12): hit" on one line | fe-attack |
| Six offered, first draw | four chips and More creatures on its own line under them | targets.test, combat qe-2 |
| Four offered, or three | no button | targets.test, ApplyTo render |
| Six offered, only the fifth is hit | More creatures, Skeleton 2, applied. Nobody else hit | apply.test, combat qe-2 |
| More creatures twice with six offered | Skeletons 2 and 3, then the first four, Thistle still checked if applied | targets.test, combat qe-2 |
| Nine offered | four, four, one, then the first four | targets.test |
| Six offered, apply all six across both fours | each hit once, the line names six, the button still there | apply.test, combat qe-2 |
| More creatures at every size in section 6 | the button's, the line's and the next attack's boxes unchanged, with a short four, with names that need another line, and after one of the first four left while a later four is on view | combat qe-2, fe-attack |
| Thistle applied, then More creatures | "Applied to Thistle." still under the button, no chip checked | ApplyTo render |
| More creatures while C3's words or a refusal show | "Applied to Thistle.", or no line where nothing landed | apply.test |
| Two presses within half a second, by pointer and by key | one step | ApplyTo render, combat qe-2 |
| More creatures, then a chip 150 ms later, for the DM and a player | nothing sent, nothing filled | apply.test |
| A roll's chips come, then a press on one 150 ms later, for the DM and a player | nothing sent, nothing filled, and the next press after half a second counts | ApplyTo render, shownRoll.test, combat qe-2e |
| A double tap on More creatures in a sideways phone's Dice panel, then Enter and Space | one step, the button whole and where it was, focus kept, nothing sent | combat qe-2b |
| A new damage roll while a very short panel is scrolled down | the panel back at its top, the result and the first chip whole | combat qe-2c |
| The same with thrown dice, and the turn card drawing the chips first | the panel back at its top as the dice land | shownRoll.test, combat qe-2d |
| The shown roll while its creature leaves and comes back, or the panel is hidden or closed and opened | the panel stays where it was scrolled | shownRoll.test |
| More creatures while Thistle's chip is busy | nothing changes | ApplyTo render |
| More creatures by Enter | focus stays on it, nothing sent. Shift+Tab reaches Skeleton 3 | keyboard |
| Its spoken words | "2 more creatures: Skeleton 2 and Skeleton 3." once, then "The first 4 creatures: …". "Applied to" is not said again before it changes | ApplyTo render |
| A creature on the first four dies, moves or is hidden while Skeletons 2 and 3 are on view | those two chips unchanged | targets.test, targets.random |
| Skeleton 2 leaves while it starts the four on view | Skeleton 3 stays on view. When both leave, the first four | targets.test |
| Five offered, the fifth on view, one of the others deleted, the button focused | all four drawn, no button, focus on the "Apply to" group | ApplyTo render |
| More creatures on the card with the Dice panel open | both show the same four, the words are said once | ApplyTo render |
| Six offered, an unapplied chip's creature dies | its chip leaves, the fifth joins at the end | targets.test |
| Applied creature dies of the hit | its chip stays checked | targets.test |
| Tokens move after the draw | the whole order unchanged, on view or not | targets.test |
| Selection list, deselect one, select another | the deselected chip leaves, applied or not, the new one joins at the end | targets.test |
| Selection list of six, apply one, deselect it | its chip leaves, the fifth joins the four, the line still names it. Selected again, it joins at the end, checked | targets.test |
| Player, selection list of six, a chip pressed | that creature alone is selected and the others leave, as today | ApplyTo render |
| Player's chip whose token is hidden after the draw | chip gone, applied or not, no gap kept, gone from the stored order | targets.test, targets.random |
| It comes back in sight | joins at the end of the order, checked if applied | targets.test |
| Apply Thistle, press Thistle, apply Morgan | C3's words, then "Applied to Thistle and Morgan." | apply.test |
| A refusal on Morgan, then press Thistle's checked chip, or an entry lands on Bree | C3's words, or "Applied to Thistle and Bree.", never the old refusal | apply.test |
| Player: Apply sent, the chip pressed before the answer | busy, nothing fills, then checked. One op sent | apply.test, playerphone |
| Same, refused | the chip is free and fills again | apply.test |
| Same, the answer lost | the chip is free, "This may have happened. Check the log." in the row, on both surfaces | apply.test |
| Then the chip or a toast's button is pressed, twice | the first press says "This may have happened to Thistle. Check the log, then press again." and sends nothing. The second sends, or fills for a player | apply.test |
| Two entries filled from one roll, DM on a computer (window and Token tab), first Apply, then the second before the answer | one op. The second says "Already applying to Thistle. Press Apply again to send it anyway." | hpEntry.test, combat once-1 |
| Same, after the answer | one op, "Already applied to Thistle. …" | hpEntry.test, combat once-1 |
| Same two rows, DM on a phone (Token sheet over the folded bar) | the same | dmphone |
| Same two rows, a player on a phone and on a computer, for their own roll | the same | playerphone, combat once-1 (Ana) |
| An entry filled by Use, then the DM's chip applies the roll, then the entry's Apply, before and after the chip's answer, on a computer and a phone | one op, the same words | hpEntry.test, combat once-1, dmphone |
| A player's panel entry filled by Use, then their chip fills the bar and Apply sends, then the panel's Apply, before and after the answer, on both | one op, the same words | hpEntry.test, playerphone, combat once-1 (Ana) |
| Any of these, then Apply again | sends the same amount, types and Crit once, names the roll in the Log, the chip stays checked | hpEntry.test, combat once-1 |
| Any of these, the second Apply double-tapped | one op in all | hpEntry.test, combat once-1 |
| Enter held past half a second in the field and on Apply, Enter or Space on a lost creature's chip and toast button, then released and pressed again | the words once and nothing sent while held. The new press sends | heldKey.test, hpEntry.test, combat once-1 |
| The group entry was told about Thistle and Morgan, then Bree is picked too | the words go. Apply sends to Bree alone, her chip is checked, "Already applied to Thistle and Morgan. Sent to the others only." | hpEntry.test, combat once-1 |
| Same, but Morgan is dropped from the picks | the words go. Apply sends nothing and says "Already applied to Thistle. …" | hpEntry.test |
| Same two rows in the tracker's group entry | the same | hpEntry.test |
| A player's Apply waits, and the first line of its roll is hidden from them | the chip stays busy and no entry offers Use for the smaller amount left. A second entry filled before says "Already applying to Thistle. …", and "Already applied to Thistle. …" after the answer. The same once the line is back | hpChips.test, hpEntry.test |
| One roll of three lines in the DM's copy, and in a player's with the first line hidden, then shown | one key throughout, amounts as each copy adds up | hpChips.test |
| A dice line with no tag and no batch | keyed by its id | hpChips.test |
| First answer refused, the second entry not pressed yet | its Apply sends and the chip is then checked | apply.test, hpEntry.test |
| First answer refused after the second entry was told | its next Apply sends, and the chip is then checked | hpEntry.test |
| Connection drops with a change on its way, then comes back | busy throughout, one op applied, then checked | apply.test, hpEntry.test |
| The room settles without the answer, then a linked entry's Apply | "This may have happened to Thistle. Check the log. Press Apply again to send it anyway.", nothing sent | hpEntry.test |
| Three selected, the roll landed on one | two ops, one undo step, the entry clears, "Already applied to Thistle. Sent to the others only." | hpEntry.test, combat once-1 |
| Three selected: one landed, one on its way, one lost | nothing sent, the three sentences in that order, then the ending | apply.test |
| Four selected, three landed | "Already applied to 3 of these creatures. Sent to the others only." | apply.test |
| An amount typed by hand, or filled and edited, for a creature the roll landed on | sends at once, as today | hpEntry.test |
| A healing roll in two entries | once, the same words | hpEntry.test |
| A roll of two lines: an entry filled after the first, the chip applied after both | the entry's Apply says it was applied | apply.test |
| A character's page entry and its token's chip | one creature, one landing | hpEntry.test |
| A linked entry behind a blackout, the roll applied meanwhile | the number comes back linked, and Apply says so | hpDraft.test |
| A group entry to three, two taken, one refused | all three busy until the last answer, then two checked and one free | apply.test |
| "Use 28" while the roll waits, then taken or refused | not offered, then gone, or offered again | hpEntry.test |
| Applied to Goblin Warrior (1), then the party meets it | chip, line and C3's words all read "Goblin Warrior 1". Same after a rename or a disguise, DM and player | targets.test, ApplyTo render |
| Undo after a chip | chip stays checked (D-261106-228) | combat qe-3 |
| DM toast of a player's damage | neutral sends, fixed when it comes, closes once one lands | toastSends.test |
| DM attack, total 13, Morgan AC 15, Thistle AC 12 | "Against Morgan (AC 15): miss, Thistle (AC 12): hit." | against.test, fe-attack |
| Totals 12, 14, 15 and 20 against 12 and 15 | hit on 15 never beside a miss on 12 | against.test |
| Attack and damage on the card | attack, comparison, damage, chips in that order, at every size | RollOptions render, fe-attack |
| The attacker or a target moves after the draw | the same creatures listed, nothing said again | against.test, fe-attack |
| Morgan's AC raised after the roll | words read the new AC, nothing said again | against.test |
| Natural 20, or 18 or 19 in range, on the newest roll, DM and player | "Critical Hit." under it, said once | against.test, Roller.test |
| Natural 1 on the newest roll | "A miss." | against.test, Roller.test |
| The same faces on the card | no line, today's words | against.test |
| Again, and Again's Advantage, on an attack | the line shows for the new roll, DM and player. The sent op has no flag | useDicePanel.test, fe-attack |
| Again from Recent rolls | no line | useDicePanel.test |
| Neutral attacker, attacker on another scene | everyone ranked, no comparison | against.test |
| DM, nobody listed, the newest roll: 13, a natural 20, a natural 1 | no line, "Critical Hit.", "A miss." | against.test, Roller.test |
| Player's own attack | "The DM decides if it hits.", with an AC on the target or none | against.test, fe-attack |
| "View as a player" | no comparison | against.test |
| Adv on the card, then Attack | roll has Advantage, both pairs unpressed after | fe-attack |
| Adv on the card | the Dice panel's Adv pressed too | fe-attack |
| Card with no attacks | no pair | TurnCard.test |
| Card whose attacks still load, then land as two or as none | no pair while loading, then the pair with the rows, or none | TurnCard.test |
| DM's open group attack with Target's AC 15 | Ana's Log line and Recent rolls show no AC and no Hit or Miss, the DM's do | project.dice, fe-attack |
| Same, as a party line, an archive page, a player's session export | no `ac` for players | project.dice, logExport itest |
| A player's own roll sent with `ac` | their copy keeps it, others' do not | project.dice |
| Replay fixture of every dice op form with `ac` | stored lines and copies byte for byte equal with the rule on | project.dice.replay |
| `projectStateForOp` and `projectEntityForOp` of another's open line with `ac` | `ac` kept, at op versions 71, 72 and live. `projectState` drops it | project.dice |
| A player's HP change citing an open group attack line with `ac` | the same `source` with the rule on and off | hpSource |
| Open group attack against Target's AC and without | each player's whole projected log and written copies equal | priv.twin, copy twins |
| Two secret lines by Jake, then a chat, then one more | "Jake rolled 2 times in secret.", the chat, "Jake rolled in secret." | format.test, combat qe-2 (Ana) |
| Run across the older-lines boundary | not merged | format.test |
| Recent rolls run of 3 | "Bree rolled 3 times in secret." | RecentRolls.test |
| Hint at 390 x 844 100%, 844 x 390 100%, 1440 x 900 200%, Inter loaded first | long hint | Roller.test, fe-attack |
| Hint at 390 x 844 130%, 320 x 568 130% | "1d20+5 Stealth" | Roller.test, fe-attack |
| Typed "1d20+2" | newest roll "9 1d20+2 [7]", spoken "Rolled 9: 1d20+2, Normal." | Roller.test |
| Typed "1d20+5" with Adv | "17 1d20+5 [12]", spoken with 1d20+5, never "2d20kh1" | Roller.test, fe-attack |
| Natural 20 on the card, secret | "25 to hit, Natural 20, Secret. Critical damage next." | options.test |
| Alignment at every size above | at most 1 px | alignment, fe-attack |

## 8. Tests by file

- client/features/dice/targets.test.ts: every `stableTargets` row above. targets.random.test.ts (new): random sequences of draw, press, answer taken or refused, kill, move, hide from the player and show again, delete, select, deselect, add, rename. The steps include More creatures. Invariants: two chips shown at two steps keep their relative order while neither left. An applied or busy creature stays in the order while its token is in view and, in a selection list, selected. At most four chips are drawn. A press on a chip, a wait and an answer change no drawn chip. A move changes no order. A creature that leaves or joins off view changes no chip on view, unless it leaves four or fewer, which all show. The button shows exactly when the order is longer than four. From the first four, pressing More creatures until they are back shows every creature in the order once. The stored order holds only creatures offered or applied now. A player's chips name only tokens in their projection. The first four equal `applyTargets`.
- apply.test.ts: an applied holder pressed by the DM or a player sends and fills nothing, order kept through busy and refusal, section 7's rows on the words and on waiting. client/features/tokens/hpEntry.test.ts and hpDraft.test.ts: Use while the roll waits, and C8's rows for the DM and a player. hpChips.test.ts (new): the key, over copies made by the real projection. client/lib/heldKey.test.ts (new). Today's apply.test row "a lost answer says so" gains the second press.
- client/features/dice/apply.random.test.ts (new): random orders of fill, edit, mode change, chip, toast button, Apply, answer taken, refused or lost, dropped connection, blackout, Undo, a change of a group entry's picks, and hiding and showing one of the roll's lines, over two rolls (one of three lines), four creatures, a window entry, a panel entry and two group entries, for a DM and a player, at random times so some presses fall within half a second. Property: no roll changes one creature's HP twice without a press that said so. Counted: for each roll and creature, the changes sent with an amount filled from the roll and not edited since, refused ones left out, are never more than one plus the presses whose words covered that creature and that sent nothing to it. And the other way, outside that half second: a linked Apply always sends to a creature that is free, a free creature's chip always sends or fills while no other chip of the roll waits, and a typed amount always sends.
- client/state/toastSends.test.ts: secondary sends, and a lost answer's words before the next send.
- client/features/dice/against.test.ts (new): section 7's against rows for both surfaces and roles. options.test.ts: the natural 20 words. Roller.test.ts: hint choice from widths, the asked formula drawn and spoken, the line's words said once. useDicePanel.test.ts: the flag through roll, Again and its menu, never sent. TurnCard.test.ts: the pair.
- shared/project.dice.test.ts: M4 on the live log, an archive page, a party copy, the client's predicted line, and the `forOp` rows. project.dice.replay.test.ts (new): `lineReader` output equal with the rule on and off for a fixture of open, secret, party and kept rolls with `ac`. shared/reducer/hpSource.test.ts (batch 5): the citation row. server/rooms/priv.twin.test.ts: the group attack twin. server/http/logExport.itest.ts: a player's session export holds no other roller's `ac`.
- client/features/log/format.test.ts: `secretRuns`. RecentRolls.test.ts: words.
- e2e: rc-chips edits combat.e2e.ts qe-2 and qe-3 (neutral look, six offered creatures, every chip's box equal through waiting and applied, a second tap at the first coordinates, aria-disabled, More creatures with six offered, Ana's one row), adds step `once-1` (C8, with the answer held on the wire as qe-2 holds its chip's) and C8's rows in dmphone.e2e.ts and playerphone.e2e.ts, and the chip-leaves assertions in dice.e2e.ts, keyboard.e2e.ts and playerphone.e2e.ts (grep "Applied to", "chipNames"). rc-attack adds e2e/fe-attack.e2e.ts (steps `fa-`): the card pair, comparisons, a player character with a stat block, the group attack's AC on Ana's device, hints after `document.fonts.load("16px Inter")` (at 1440 x 900 at 200% the long hint has 1.8 px to spare, so if that row fails in CI, assert the choice against the measured widths), and alignment at section 6's sizes.
- Run: dice, rollmodes, blockrolls, combat, playerphone, dmphone, groupsave, savespell, proficiency, keyboard, rolls, alignment, alignment-wide, alignment-large, a11y, reach.
- Mutants that must fail: keep the first chip primary, drop applied chips, re-rank live, draw a fifth chip, grow a chip on apply, keep a chip for a token a player no longer sees, keep it in the stored order, use native disabled, send on an applied press, fill on an applied press, fill while an entry waits, offer Use while the roll waits, check `applied` only in an entry, check after the send, key a roll by its newest or its first line in view, keep the go-ahead when the picks change, let it reach a creature its words left out, drop the types on it, leave it off the chips, let a repeated Enter press Apply, send to everyone when some were served, take a double tap as the second press, end a reservation on a dropped connection, keep it after a refusal, send at once after a lost answer, hold back a typed amount, leave a refused creature busy, keep C3's words after an apply, show More creatures only after an apply, show it with four offered, rank again on its press, count the four on view from a number, let a shorter four pull the button up, count the ghost fours from the start only, take a double tap as two presses, turn while a chip is busy, uncheck an applied chip on the way round, name only the creatures on view in the line, move focus on its press, show stored names, drop `ac` in `lineReader`, drop `ac` in `ctxForOp`, keep `ac` for another player at read time, compare for a player, compare on a natural 20, re-rank the comparison, say the line again on an AC change, key the player words on `ac`, send the attack flag, lose it on Again, draw the stored formula, merge across a chat line, show the long hint where it does not fit.

## 9. Lanes

| Lane | Size | Owns | Order |
|---|---|---|---|
| rc-chips | M | targets.ts, apply.ts, ApplyTo.tsx, hpChips.ts, groupSave/GroupSave.tsx (its Apply and Undo), HpSection.tsx (`HpEntry` only), hpDraft.ts, lib/heldKey.ts, ToastParts.tsx, LogPanel.tsx, log/format.ts, shared/logText.ts (`secretRunText`), RecentRolls.tsx, their unit tests, targets.random.test.ts, apply.random.test.ts, combat.e2e.ts once-1, existing e2e lines in combat, dice, keyboard, dmphone, playerphone, FEATURES.md, dm-guide.md | Parallel with rc-attack. Chips, then C8 as its own commit, then the Log, then docs. |
| rc-attack | M | shared/project.ts and its tests, priv.twin.test.ts, logExport.itest.ts, the hpSource.test.ts row, against.ts and test, RollOptions.tsx, options.ts, Roller.tsx, useDicePanel.ts, useRollOption.ts, TurnCard.tsx, their tests, e2e/fe-attack.e2e.ts, FEATURES.md, dm-guide.md, docs/design/design-v1-roll-clarity.md | Projection first, its own commit. This design goes to docs/design in the docs commit. |

against.ts calls today's capped `applyTargets` and keeps its list in its own slot, so the lanes share no file and no order. Batch 14 (sheet actions) reuses `attackLine` for sheet attacks. Batch 17 (dice-touch, dice.md 3.3 and 3.5) builds on P1, P2 and rows of at most four chips. Its result box holds the attack's line and, for damage, up to five 44 px lines from the first draw: four chips wrapped one to a line, and More creatures. `resultSpace.prop.test.ts` counts the button as a fifth row, so its "up to four chip rows" becomes five.

Notes for rc-chips:
- The ghost fours need the "Apply to" label too. It stands on the first line of the same wrapping row (ApplyTo.tsx:52-55), so a ghost without it can wrap one line shorter than the chips on view.
- When More creatures goes with focus on it, use `handFocusNow` from the effect that sees the order fall to four. `handFocusOn` watches for only 10 s after a press (`HAND_OFF_WAIT_MS`), and the button can go much later.
- `busy` holds one creature. Keep today's wider rule: no chip or toast button of a roll is free while another of its chips waits (apply.ts:143, apply.test.ts:223), or the second would overwrite the first one's reservation.
- `applyNow` returns early for a creature gone from the map and for an amount that does not parse. Do both checks before `claim`, or the chip stays busy.
- Keep the time of the last such words in the roll's record, so one guard serves the chips and a toast's buttons.
- The random test's count leaves out refused changes, or a refusal and then a normal press fails it.
- sheet.md's band (batch 14) draws the same `HpEntry`, so it gets C8 with nothing to add.
- A group save's Apply follows C8's rule for it (D-261222-049 r3). This lane changes GroupSave.tsx for it. charstart.md's lane edits two number fields of the same file one batch later. For the builder:
  - The page keeps its roll's tag, not its batch. The DM's copy of a line is whole, so find the line by that tag and take the key from it. An imported roll's roller is the player.
  - The save does not call `markApplied`, which hides a roll's Use from every entry. HpSection's filter leaves out a roll that already landed on every creature its entry holds.
  - Cases: a toast's button and then Apply, an entry and then Apply, Apply and then an entry, each with answers still pending. Undo and then apply again with no extra press. An entry on Goblin 1, the save sent anyway, Undo, and then another entry with the same roll: it asks. The same with the entry after the save. A creature that took nothing keeps its chip. A save on six creatures: an HP entry for one of them offers no Use for that roll, and a creature outside the save still gets it.
  - The save's Apply and its Undo join apply.random.test.ts, with the mutants "send the outcome without asking" and "Undo drops every landing on its creatures".
- The entry's `told` also goes when a new amount fills it, by Use or by a chip, so one roll's go-ahead never sends another roll unasked. apply.random.test.ts covers it.
- HpChip is declared in options.ts, which lane rc-attack owns. This lane adds its one optional `roll` field there and nothing else.

FEATURES.md: Apply to chips are alike, keep their places, and an applied one stays checked. With more than four offered, More creatures shows the next four. A player's chip is busy until the entry's answer. One roll lands on a creature once: an entry filled from a roll that already landed says so, and a second Apply sends it anyway. The turn card's Next roll. The DM's comparison. Players' attack words and that they never see another's AC. One Log row per run of secret rolls. The hint. dm-guide.md: the Apply to and turn card passages say chips do not suggest a target, More creatures shows the next four, an HP entry says when the roll already landed, the comparison lists likely targets and the DM decides, and Adv and Dis sit on the card.

## 10. Decisions

- **D-261222-300** All chips secondary, on every surface (D-261222-005). Rejected: the yellow first chip, a confirm per hit, an outline mark on the nearest.
- **D-261222-301 (revised r3)** A roll's creatures keep their first order while the roll shows, applied and busy ones in place, others leave only when no longer offered, newcomers at the end. Four are drawn at a time, applied ones included. With more than four, More creatures stands under the chips from the start and each press shows the next four, then the first four again. In a list that follows the selection, an applied chip leaves when its creature is deselected. Rejected: four as the limit (a fifth creature could not take the damage), the button only after all four are applied (a roll that misses the fourth never reaches the fifth), from the first applied chip (a line that appears under the finger in the middle of applying), four unapplied beside the applied ones (a fifth chip narrowed the others and grew the card), re-ranking live (today), freezing the whole list (a fixed selection mistake could not be undone), a gap where a chip left.
- **D-261222-302 (revised r4)** An applied chip stays checked, aria-disabled. A press, by either role, sends and fills nothing and reads "Already applied to Thistle. Type the amount in its HP entry to apply it again." Those words go at the next press or the next creature the roll lands on. While an HP entry waits on its answer, its creatures' chips are busy and no entry offers Use for that roll. Per D-261222-049, an entry filled from a roll keeps a link to it, and one check reserves its creatures with the chips. With nobody free it sends nothing and says so. The next Apply is a go-ahead: the same number, types and Crit once, to the creatures the words covered, still counted as the roll. A change of the entry's creatures takes the words and the go-ahead away. With some free it sends to those and names the rest. A roll is known by its roller and batch. After a lost answer, the next press says so before one sends. Rejected: C3's own ending in the entry ("Type the amount" beside the amount already typed), dropping the link with the words (a creature picked later took it with nothing said, and the ones already served took it twice), a bare number on the second press (a resistant creature would take full damage), sending nothing when only some were served (the DM has to pick the others again), a second press that sends to all of them (one is hit twice), the second tap of a double tap as the second press, reading the Log to settle a lost answer (a player's copy can leave the source out), checking a chip when its entry is sent (a refusal left it wrong), a player's chip that fills again (the roll would land twice), "Already applied to Thistle." alone (no help after Undo), removing it (today), native disabled (focus is lost), a separate Applied list.
- **D-261222-303** Each chip reserves its check form's width from the first draw. Rejected: growing on apply (a rewrap moved later chips).
- **D-261222-304** A player's chip leaves with its token's view, applied or not. Rejected: keeping applied chips for hidden tokens.
- **D-261222-305 (revised r1)** The DM's comparison lists the attacker's enemies among the four ranked, kept from the first draw, names and ACs live, spoken once, on the card and the newest roll, never sent. Rejected: ranking again as tokens move (the real target could drop out, and it was said again), a target picked before rolling (one more tap each attack, and a stored AC), a stored verdict, a toast comparison for a player's attack (a stored roll has no attack mark).
- **D-261222-306 (revised r1)** "Against Morgan (AC 15): miss, Thistle (AC 12): hit.", each AC and its verdict on one line. Rejected: "vs", a line per creature.
- **D-261222-307 (revised r1)** The card's Next roll pair is the Dice panel's own Adv and Dis, drawn with the attack rows once they load. Rejected: a pair while attacks are unknown (it could disappear), per-row buttons (a line more per attack), a card-only choice (two states for one meaning), Secret on the card (the monster starts secret).
- **D-261222-308 (revised r1)** A player's device gets no `ac` on another's dice line. Every projection a stored op reads keeps it (`forOp`), so D-261222-263 r2 holds and no version steps. R3 is rewritten whole (A5), which replaces D-261222-264 r2. Rejected: a flag on `lineReader` alone (three other op reads would change), `LineParts.ac` with SNAPSHOT_VERSION 54, an op step gating the projection.
- **D-261222-309** "The DM decides if it hits." on a player's own attack result only (A5). Rejected: every line a player reads.
- **D-261222-310** One Log row per run of a roller's bare lines, the same words in Recent rolls, the export unchanged. Rejected: merging stored lines, Recent rolls' old word order.
- **D-261222-311** Hints by fit: "1d20+5 Stealth or 2d6+3 fire", "1d20+5 Stealth", "1d20+5". Rejected: a name field (a new control that batch 17 reworks), a line under the field asking for a name.
- **D-261222-312 (revised r1, per D-261222-053)** An unnamed roll shows and says its dice as asked in the label slot. Rejected: the stored formula ("2d20kh1+5"), hiding a lone die's chip.
- **D-261222-313** The natural 20 words reorder (adjacent fix in the lane's own file). Rejected: leaving "next., Secret".
- **D-261222-314** Two lanes. Rejected: a third for the Log (three files), one M+M lane.
- **D-261222-315** A damage roll still takes the Next roll choice, as today. Rejected: changing the panel's rule here.
- **D-261222-316** The attack's line stands right after its result and before the damage, on a line of its own. Rejected: under both results (it read as part of the damage).
- **D-261222-317 (revised r1)** Under the newest roll an attack has one line, "Critical Hit." and "A miss." included, except for a DM when nobody is listed and the die decides nothing. Again keeps it. Rejected: a line that says nobody is listed (nothing to act on), words in the verdict slot (a narrow line drops it), no line where the die decides (a 19 in range said nothing).
- **D-261222-318** "Applied to" and C3's words read today's names by the token's id, the stored name only for a token no longer in view. Rejected: the name at the press (names.md N1, N4).
- **D-261222-319 (revised r2)** The chips' place is as tall as the tallest four neighbors in the order, wherever they start, from the first draw, so More creatures and what is under it stay put on a press. The "Applied to" line stands under the button and names everyone the roll landed on, whichever four are on view. The four on view start at their first chip, so a creature leaving elsewhere changes none of them. Focus stays on the button, a second press within half a second is ignored, and so is one while a chip on view is busy. Rejected: a place as tall as the four on view (a shorter four pulls the button away and the next attack up), the line between the chips and the button (the first apply moves the button), only the names on view in the line (an applied creature on another four would look missed), pages counted from the start (a creature leaving the first four shifts the ones on view), a place for only the fours counted from the start (after a leave the view starts between them, and the next press could pull the button up a line).

## 11. Check hardest

1. D-308 r1: every projection a stored op reads has `forOp`, and no read that reaches a player's device has it.
2. C2 and C7: applying, waiting and a refusal never change the drawn chips, no slot stays for a token outside a player's view, and no press on More creatures moves the button or what is under it.
3. C3 and C8: no chip, toast button or linked entry lands one roll twice on a creature without a press that said so, on any surface, for either role, before or after the answer, whatever is picked, hidden or held down in between, and nothing else is held back.
4. M1: a comparison kept from the first draw, with live ACs, reads clearly as the DM's to decide.
5. A5's R3 text says all that M1 to M4 do.
6. C7's cost: in every fight with more than four creatures offered, each damage result is one button line taller from the start, and a short four leaves empty space over the button. At 844 x 390 and 320 x 568 at 130% the card scrolls that much more.

## 12. Preview shots

Screenshots: the `fresh-eyes-rolls` folder, kept outside the repository, phones at 390 x 844. Dice differ between runs.
- 1 before: the DM's turn card, Morgan yellow, as testers saw it.
- 2 after: all chips alike, the comparison between the attack and the damage, Next roll on the card. More creatures (C7) came later and is missing here and in shot 4.
- 3 before: after applying to Thistle, her chip is gone, Bree and Wren move up beside Morgan, and Skeleton 2 appears.
- 4 after: Thistle's chip stays, checked, and no chip moves.
- 5 before: Alex's Log, "Jake rolled in secret." twice and "against AC 15" on the DM's open attack.
- 6 after: "Jake rolled 2 times in secret." and no AC or verdict.
- 7 before: Alex's Recent rolls with Miss and Critical Hit on the DM's rolls.
- 8 after: no verdict, and the same secret words as the Log.

## As built

rc-attack:

- **The projection rule.** `Ctx.forOp` is set in the three places of 3.2. `seatView` takes the op's envelope as an optional argument, and passing one is what sets it, so a read for a device passes none. project.dice.replay.test.ts holds the lines, copies and parts recorded from the build before the rule, at op versions 70, 71, 72 and live, with whole-party fog and with per-player sight.
- **against.ts.** `againstTargets` finds the attacker on the scene shown before it asks `applyTargets`, which would fall back to the selection. `drawn` is the record of a first draw, `useAttackLine` the hook of both surfaces, and `attackSlot` the per-page store, keyed by the id of the roll's first line. Only a comparison is kept: a die that decides, and a player's words, never change.
- **Spoken once.** The words come from the first draw. An attack first drawn with nobody near lists whoever comes later and says nothing then (D-261222-770). A creature whose AC is cleared leaves the line while it has none (D-261222-771).
- **Where the mark is set.** The Dice panel's Spell attack marks the newest roll as an attack too, since it sends an attack roll as every Attack button does (D-261222-772). A stat block's own rolls are checks and saves, so its line needs no such words.
- **The card.** After a reload the card reads its results back from the Log, on neither of two weapons that the roll's label cannot tell apart (D-261224-770), compares them again as they stand then, and says nothing. An Advantage and a Disadvantage that cancelled were named twice on the card's attack line, and now once (D-261222-773).
- **The newest roll.** The room under the attack's line is given above the result too, as Apply to's is, so the two stay in the middle of the box.
- **`ModePair`** takes `anchored`, which only the Dice panel sets, so room search still lands on one Adv and one Dis. Its label and its group's name are shared (`NextRollLabel`, `NEXT_ROLL_GROUP`).
- **Outside the file list:** client/features/modules/surfaces.ts (the counts and the two new components), shared/sourceTestutil.ts and server/rooms/copyTwinsTesting.ts (fixtures), and design-v1-damage-source.md (R3), design-v1-dice.md and design-v1-dice-pass.md (what they said of a player's `ac` and of the hint).
- **Browser test.** e2e/fe-attack.e2e.ts. A natural 1 or 20 cannot be asked of the server, so its words are held by unit tests alone, and the steps roll again until the die decides nothing.

rc-chips:

- **One record per roll.** `applySlot` (apply.ts) holds, for each roll, the order its creatures were first drawn in, the four on view, what landed (and which group save sent it), what waits and what was lost. `standing` answers for a creature, and `claim` reserves the free ones in the same step for a chip, an HP entry and the group save. The key is the roll's roller and tag where the device holds the tag, else its roller and batch, or the line of a roll with neither.
- **More creatures** stands on a line of its own under the chips' place, which is as tall as the tallest four neighbors need. The button fills its line as the chips fill theirs (D-261222-760).
- **A short Dice panel.** The newest roll with its chips is pinned at the panel's top, and with More creatures and the words it is taller than a sideways phone's sheet, so while pinned it would cover everything under it. Where fewer than two rows would show under it, the chips scroll in a space of their own, one row and the top of the next at the least (chipsRoom.ts). More creatures stands under that space with the words beside it, so it stays where it was pressed while the next four start at their first chip (D-261222-768). At 844 x 390 outside a fight the box takes 169 of the sheet's 220 px and leaves 51, a whole row, at 320 x 568 it leaves 96 of 279, and at 390 x 844 at 130% 96 of 328. C3's four lines of words beside the button take 29 px of that at 844 x 390 while they show.
- **A shorter one.** Where not even one row would show under the pinned box, it lets go of the panel's top and scrolls with the panel, chips, More creatures and all. That is so at 480 x 320 (a panel of 150 px), at 844 x 390 and 480 x 320 at 130% (130 and 190 px), and at 844 x 390 during a fight, whose turn band leaves the panel 172 px. The result and two rows of chips show there at once, and More creatures is one short scroll down. Nothing scrolls on a press of More creatures there, so it stays under the finger and in view. A new roll brings the panel back to its top, with the result and the first chip in view. The panel keeps for itself which roll it last showed, since the turn card draws a thrown roll's chips a second before the panel does and fills the roll's record first. The box still holds the band of thrown dice there, but two rows of chips fill such a panel, so the dice come to rest below its foot.
- **A chip under a second tap.** A press on a chip within half a second of More creatures, or of the roll's chips coming to stand there, does nothing, on the turn card and in the Dice panel, for the DM and for a player, so the second tap of a double tap never applies anything (C7). The time is each surface's own, since the panel draws a thrown roll's chips a second after the card. A toast comes only for someone else's roll, so no tap that rolled ends on it, and an HP entry stays where it was. Neither has this guard.
- **A checked chip** has the muted look of a control that is read only, not the faded one of a disabled control, so its name keeps its contrast (D-261222-762). A creature that left the scene and is back joins the end of the order, checked if the roll landed on it (D-261222-763).
- **One chip at a time.** A roll has one busy chip, as before, and a tap on another one now says "Already applying this roll." in the row, muted, until the next press on the roll, from a chip, More creatures, an entry or a group save, or until the busy chip is refused with words of its own (D-261222-767). It outlasts the hit that lands meanwhile, since that one was for another creature. More creatures still ignores a press then (C7).
- **A double tap on one chip.** The answer can come between its two halves, so a press within half a second of one on the same chip does nothing, whether the roll landed, was refused or was lost between them. On a toast's chip the second half gets the first's words again.
- **A toast's chip for a creature the roll reached another way** says C3's words in the toast, which stays. Its other chips still apply.
- **A typed roll's damage type** is read once from the words typed after its formula, as an HP entry reads the word after an amount, where the Dice field sends the roll (logic.ts `typedRolls`, which the room search sends through too). The roll carries it in its own `type`, as an attack's damage does, and its chip, its toast and Use read nothing else (D-261222-769). The word stands last or right before "damage". Two types, or a type inside a name, give none, and neither does a check or save ("1d20+5 save vs fire"). An attack or a roll from a sheet never gets a type from its name: "Sphere of Force damage" has none unless the attack was saved with one. A group save takes only a roll of its own or a cast's, which carry their types.
- **Several typed parts**, "2d6 fire + 1d8 cold", send one roll for each type, labelled as a block's Damage labels its own ("Fire and Cold damage, Fire"), so every reader takes them for one damage (`oneDamage`). A part with no type goes with the one before it. So does a number that an operator adds before the next dice, "2d6 fire + 3 + 1d8 cold", while after a comma, "and" or a space the number is the next part's own, "2d6 fire, 3+1d8 cold" (D-261224-768). A sign after the comma or the "and" is the part's own too, "2d6 fire, +3+1d8 cold" (D-261224-772). "plus" and "minus" before a number or dice are signs, also in the first formula, "1d8+3 minus 2 slashing", which `signedText` reads for the field and the room search alike. Only a number after the dice a save is rolled against stays words, "save vs 4d6 poison minus 3" (D-261224-774). Words after a part's dice are its name and may hold its type: "+ 2d6 sneak attack" is piercing after "2d6+4 piercing", and "+ 1d6 necrotic hex" is necrotic. The names stand in parentheses in the label ("Force and Necrotic damage (hex), Force"), and go where it would be too long (D-261224-767). Two types in one name, a type but for a slip ("cld"), a time and healing are not read. Words before the first type ("1d8+3 longsword + 1d6 fire") are refused with "Needs a type:". Where no part names a type, dice and numbers added by an operator are one sum, labelled by the words: "1d8+3 longsword + 2d6 sneak attack" is 1d8+3+2d6 "longsword, sneak attack", and a d20 takes its bonus dice so, "1d20+5 attack + 1d4 bless". A comma, "and" and "with" add nothing there, since they may list rolls, and neither do a damage or a second d20 to a d20, healing or a time to other dice, or anything right after a name that holds dice or ends in a number ("save vs 8d6 + 1d4", "DC 15 - 2") (D-261224-769). Dice or an added number among the words that do not read as parts refuse the whole roll with "Not understood:" and the first words not read, since rolling the rest would be short by them without a word (D-261224-762). So does something that is dice but for a slip. After an operator that is any word of letters and digits ("+ sd8", "+ dq8 cold", "+ DC15") but an ordinal ("+ 2nd try"), and a "d" with no sides ("+ dX"). After a comma, "and" or "with", where a name may follow, it is a "d" with a number before it (", 2dd8", "and 3d") and a die with one slip right before a damage type (", dQ cold", ", sd8 cold"). Any other word there is the name's ("History, D&D lore", "Stealth, DC15"), and "D&D" is one everywhere (D-261224-773). Dice nobody expects to be added are the label's (D-261224-765): what a d20 is rolled against ("save vs 8d6 fire"), another choice ("or 1d10 two-handed"), a time ("for 1d4 rounds"), and a die with no count that names a table or the size rolled ("hit die d10"). Parentheses, a range ("AC 15 - 17") and a tight "+1" to "+3" after a name are the label's too (D-261224-763). `logic.test.ts` builds 20,000 texts from parts and compares the rolls with the sums of the parts.
- **Words in an entry** stand in its error line and are spoken once from a status region of their own, in every layout (D-261222-764). They go with the number, the mode or the creatures they were about.
- **The held key.** client/lib/heldKey.ts is the one handler that takes a held Enter or Space as one press, on chips, More creatures, a toast's buttons, every HP entry and the group save's foot.
- **The group save.** groupSave/landings.ts asks the record about the creatures the plan deals damage to and follows the outcome through Undo and Redo. Its words stand above Apply (D-261222-765). For one or two creatures they end "or Skip Goblin 1.", and for more they count them and end "or Skip them." (D-261222-761). They are about the outcome Apply would send, compared whole (`choicesOf`), with the damage roll and the marks, so a change of a row's damage type takes them back as a change of its number does.
- **The roll's key outlives its line.** A group save and an ask for saves know their damage roll by its roller and tag, so `rollKey` (targets.ts) uses the tag wherever the device was sent it, which is the roller's own device and the DM's. A tag is unique for one member only, as the server's receipts have it, so two players' rolls under one tag stay two rolls. An imported roll keeps its asker beside its tag (`damage.by`), since the page lets go of an ask that was withdrawn. A draft saved before that field was there and whose ask is gone names no roller, so its Apply asks nothing. A roll applied before the player's ask came is found though its line has left the DM's live log, and no list of tags is kept. Elsewhere the key is still the roller and batch. The tag is words the roller's device chose, so it stands behind a prefix.
- **The Log.** `secretRuns` (log/format.ts) joins secret lines with nothing between them by one roller. A run also ends where a page of older lines was loaded, so paging back never rewrites a line already read (D-261222-766). An export keeps one line for each roll.
- **apply.random.test.ts** plays 7,500 runs of chips, toasts, entries, reconnects and two group saves against a plain model of what each creature should have been sent.
- **Outside the file list:** client/features/modules/surfaces.ts (`ApplyTo` on two sites), client/components/testing/live.ts (a failed comparison no longer prints the whole tree), client/pages/toastForms.test.ts, groupSave/start.ts, client/features/dice/logic.ts (a comment), client/panels/historyWindow.ts and its test, and client/panels/LogPanel.test.ts.
- **Browser tests.** combat.e2e.ts qe-2, qe-2b, qe-2c, qe-2d, qe-2e, qe-3 and `once-1`, dice.e2e.ts qe-5b, the fu52-card walk of alignmentRoom.ts, playerphone.e2e.ts `once-2` and dmphone.e2e.ts `once-3`. Unit tests alone hold a group's picks, a lost answer and the group save's words.

## Appendix. Prototype and measurements

A throwaway workspace on lnuttuvr built the neutral chips (C1 to C4, the DM's side), the comparison on the card (M1), the read-time `ac` rule with `forOp`, the card pair and the secret runs. Not prototyped: the player's checked chip, the newest roll's line, P2's formula, spoken words, C3's names after a rename, More creatures and the place as tall as the tallest four (C7's 48 px is the button and its gap by the theme's sizes, not a measurement, so rc-chips measures both at section 6's sizes), C8's words in the entry and the strip. A script seeded a room on Skeleton 1's turn with Morgan (AC 15), Thistle (AC 12), Bree (AC 16), Wren (AC 13) and Skeletons 2 and 3, so six creatures are offered and four are drawn. It ran at 390 x 844 at 100%, 130% and 200%, 320 x 568 at 130%, 844 x 390, 820 x 1180, and 1440 x 900 at 100% and 200%.
- **Chips, after applying to Thistle.** On main at 390 x 844: Thistle's chip leaves, Bree moves 144 px right and 48 px up, Wren 72 px right and 48 px up, Morgan narrows by 27 px and Skeleton 2 joins. At every size at least three chips moved or changed width. In the prototype every chip's x, y, width and height is unchanged at all eight sizes, in every frame drawn from the tap to the answer, and after a second press at the first tap's coordinates, which showed C3's words. That nothing is sent is left to apply.test.
- **Next attack's row.** Down 22 px at 100% for "Applied to Thistle.", the same as on main (29 px at 130%, 33 px on a phone at 200%, 44 px on a computer at 200%). C3's words move it one more line (18 px at 100%), and two at 320 x 568 at 130% (47 px) and on a phone at 200% (55 px).
- **Alignment.** `measureAlignment` on the chip row, the result box and the whole card: no findings at the eight sizes.
- **The comparison** stands between the attack and the damage at all eight sizes. Without non-breaking spaces it broke as "(AC / 12)" and left "hit." alone on a line at 390 x 844.
- **The pair** is one 44 px row and an 8 px gap. At 844 x 390 and 320 x 568 at 130% it is scrolled above the card's view once the damage lands.
- **A player's copy.** Alex's Log and Recent rolls held no AC and no verdict for the DM's open attack against AC 15.
- **Hints**, with Inter loaded: "1d20+5 Stealth or 2d6+3 fire" 215.2 px, "1d20+5 Stealth" 112.5, "1d20+5" 55.9. The field's room: 267 at 390 x 844 at 100%, 217 at 844 x 390, 437 at 820 x 1180, 179 at 390 x 844 at 130%, 139 at 200%, 125 at 320 x 568 at 130%, and 217 at 1440 x 900 at 200% (draft 1's run). So the long hint fits at 100% everywhere and on a computer at 200%, and the middle one everywhere measured.
