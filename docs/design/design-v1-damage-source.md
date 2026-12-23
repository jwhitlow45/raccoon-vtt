# Fresh-eyes batch 5: Fight text and where damage came from (FE-01)

Status: built (see As built), from draft 8. Part A is the Fight text contract, read by batch 6 (FE-07, FE-22, FE-23) and by the Announcements contract. Part B is the batch 5 design. Base: main 8f2aff5f (v0.6.7, OP_VERSION 71, SNAPSHOT_VERSION 53), every code claim checked there. Decisions D-261222-180 to 199, 260 to 269 and 271 to 277, and D-261222-270 (clock lines, 3.8). Names follow the names design's rules N1 to N7 (names.md below), and spoken lines the announcements design's A3, A6, A7 and A10 (announce.md below). A throwaway prototype of the data path checked every rule marked "measured" (appendix).

## Changes in draft 8

- **Older writers cannot break the bound (FIGHT-ASTRA-18, FIGHT-PRIV-15, revises D-276, new D-277).** No snapshot step: room format stays 53, so a rollback stays possible. An older build's member removal keeps every source entry and ref. So the newer build normalizes kept source records when a snapshot loads, after each replayed op stored before 72, and at the end of the load, before any reserve is counted (`sourceNormalize`, 3.6). Import validates structure, prunes, then checks the roster bound.
- **Capacity through `farByteLine` (FIGHT-PRIV-16, revises D-261).** The DM's add line subtracts the 512 KiB bookkeeping reserve too. With minted 36-character ids it goes from 8.25 to 7.75 MiB at 7 members, and from 7.5 to 5.25 MiB at 50, which is accepted. The 64-character row (4.5 MiB at 50) is an edge the server never mints.
- **Draft 7 (round 6):** no shared cap (D-274 r6). Every reader's own two are stored with the DM's pair, bounded by `2 × (members + 1) + 2` refs from the roster. Removal and import prune (D-276).
- **Drafts 2 to 6 (rounds 1 to 5):** the whole source counts at a width from the roster (D-273). Entries are indices (D-271). Ids wider than `ID_BYTES` are not recorded (D-275). The HP line's audience is never the source's (D-268 withdrawn). `""` for later joiners. Players read no count (D-267). The stored source is the DM's view (D-272). Projected citations, the `rolled` mark, the replay guard, cached checks (D-262), op-version reads (D-263), batch 6 verdict words (D-264), edited amounts cite nothing (D-265), "from a roll for X" (D-184), `fill.origin` (D-269), the journal heading's date words.

# Part A. The Fight text contract

## A1. Why

A tester new to the app, playing Morgan, typed "1d8+3 slashing" and rolled 9. In the same second the DM applied Skeleton 2's secret 9 damage to Morgan from the turn card. Morgan's Log read "Jake rolled in secret.", "Morgan rolled slashing: 1d8+3 (6) = 9.", "Morgan takes 9 damage, 15/24 left." Nothing named the skeleton, so the whole table believed the app had applied Morgan's own roll to Morgan, and Morgan healed the real hit away. An HP line has to say where it came from, as far as its reader may know.

## A2. Rules for every fight line

- **F1. One sentence, the reader's projection.** Every fight line is `describeEvent` (shared/logText.ts) of the line as the reader's projection holds it. No surface builds its own sentence about an HP change, so a rule that hides a part hides it everywhere: Log, the tracker's HP changes, the session log export, toasts and spoken lines.
- **F2. Tense.** Game events read in the present ("takes", "regains", "gains", "is dying"). What a person did reads in the past ("rolled", "applied", "healed", "took back", "undid"). Existing lines keep their words.
- **F3. Subject.** A line about a creature starts with the creature. A line about a person's action with no creature behind it starts with the person: "The DM" for anyone who was a DM when they did it, else the member's name.
- **F4. Names.** Creatures by names.md N1 to N5 (`creatureName`, the device's label map). Members by `memberName`, "Someone" for one no longer on the roster.
- **F5. Numbers.** Only what the projection kept (`amount`, `left`, `label`), as today.
- **F6. Never on a fight line:** a roll's label, formula, dice or total copied from another line, a line id, a batch or tag, a hidden creature's name, or for a player a count of creatures.

## A3. HP lines and their source

An HP line written by `actor.hp`, `actor.outcome` or `actor.damageMany` from change format 72 carries `source` (A8). The reader's view of it decides the sentence, first match wins:

| The reader's view of `source` holds | Damage | Healing |
|---|---|---|
| Creatures from a roll (`rolled`) | "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left." "… from a roll for Skeleton 1 and Skeleton 2, …" | "Morgan regains 9 HP from a roll for Thistle, 24/24 now." |
| An acting creature (a group save's `origin`) | "Morgan takes 14 damage from Young Red Dragon, 10/24 left." | |
| A roller (an open roll that named no creature) | "Skeleton 2 takes 9 damage from Morgan's roll, 4/13 left." | "Morgan regains 9 HP from Bree's roll, 24/24 now." |
| Anything else: who applied it | "The DM applied 9 damage to Morgan, 15/24 left." "Bree applied 3 damage to Thorn, 21/24 left." | "The DM healed Morgan for 9 HP, 24/24 now." |

- "A roll for" says whose roll it was without claiming they were the only ones in it, so the words stay true when the roll also held creatures this reader may not know (D-267). It mirrors the roll line's own "Jake rolled for Skeleton 2".
- **The DM only** reads a count past two: "Morgan takes 30 damage from a roll for Goblin 1, Goblin 2 and 3 more, 0/24 left (Dying)." A player never reads a count (F6).
- A Critical Hit: "from a Critical Hit roll for Skeleton 2", "from Morgan's Critical Hit roll", "The DM applied 18 damage to Morgan from a Critical Hit, 6/24 left."
- Without numbers: "Skeleton 2 takes damage from Morgan's roll (Bloodied).", "The DM applied damage to Goblin 2 (Bloodied).", "The DM healed Goblin 2 (Healthy).", "The DM gave Goblin 2 Temporary HP."
- Temporary HP and Set never name a creature or roller: "The DM gave Morgan 5 Temporary HP.", "The DM set Morgan's HP to 15/24.", without numbers "The DM changed Goblin 2's HP (Bloodied)."
- A trap's or a fall's group save, an area with no caster, and `actor.damageMany` hold only who applied it: "The DM applied 7 damage to Morgan, 17/24 left."
- A roll for the line's own creature reads as any other: "Morgan takes 9 damage from a roll for Morgan, 15/24 left." A group save whose acting creature is the line's own creature reads in the applier form.
- The label rule stays: with numbers only "(Dying)" or "(Dead)" is added. "The DM applied 12 damage to Morgan, 0/24 left (Dying)."
- A named creature counts only when the reader's names resolve it ("A creature" does not). On a player's device a token counts only while it is in the current view, never through kept own names, and a character with no token in view only for its owners (S3). A dropped name is dropped.

## A4. Who may read a source

- **S1. Who applied it** (`by`, `dm`) reaches every reader of the line. The roster is public and the line's audience is the HP line's own, as today.
- **S2. A roller** reaches every reader, read only when no creature is left in their view. It is recorded when the lines the applier read hold an open roll naming no creature by its fields, whatever exists now. Every member reads such a roll.
- **S3. A creature** reaches a player only if, both when the change was made (the end of its op, when the line settles) and when the line is read, it is in their sight: its token visible to them (`tokenVisibleTo`), or for a character recorded without a token, the player owns the character or one of its tokens is visible to them (`sourceInSight`). The server applies this at write time and on every re-projection. A player's device applies it again when it draws a line, for pages it loaded earlier.
- **S4. `rolled`** reaches a player only with a creature in their view or the roller. A line whose recorded creatures they may not know then reads as a change typed by hand would.
- **S5. A secret roll** may name its creatures under S3, like any roll. It never lends the line its label, dice, total or id (F6).
- **S6. A player's names are a function of their own sight.** They are the first two recorded creatures, in batch order, that were in their sight when the change was made, and each stays only while it still is. No later creature takes a dropped one's place, and no count is kept. A creature no player could see changes nothing any player reads. Another player's sight changes nothing they read either. No rule counts recorded creatures to choose a form, and no cap is shared between readers.
- **S7. The line's reach is the HP line's.** Shared, party or DM by today's rules (`lineReader`). No source fact changes it, so the lines a player holds, their order and their retention are as they would be with no source (twins in B8).
- **S8. Later joiners** read the view of a player who owned nothing when the change was made (ANY_PLAYER), under S3 for their sight now.
- **S9. What the citer learns.** A player's citation records only creatures from the lines that player holds, as they hold them (B3.3), so a citer learns nothing their Log lacks.
- **S10. The TV** and the player view export get no log lines, as today, so no source. **The DM** reads the stored source whole. The cited line id stays in the stored op and never reaches a device.

## A5. Roll lines (batch 6 builds these)

- **R1. Purpose.** A roll's label follows "rolled": "Bree rolled Longsword attack: 1d20+5 (12) = 17." A toast reads "Bree rolled 17 for Longsword attack." (existing `diceLineText`, `rollToastText`). FE-22 fills labels and does not reorder them.
- **R2. Secret placeholder.** Others read "Jake rolled in secret." A run of placeholders by one roller with no other line between reads as one line, "Jake rolled 2 times in secret." Never a purpose, target, dice, total or count of dice.
- **R3. Verdict.** The DM's line keeps `ac` and its verdict: " against AC 15: hit", ": miss", ": Critical Hit". A player's device gets `ac` only on a line that player rolled, so nobody else's roll shows them an AC or a verdict from one. The rule applies to what a device is sent. Every projection a stored op reads keeps `ac` as stored, so no stored line, copy or decision changes and neither OP_VERSION nor SNAPSHOT_VERSION steps for it. An older build after a rollback sends `ac` as v0.6.7 did. A player's own attack result says "The DM decides if it hits." where the DM's shows the comparison, keyed on the tap having been an Attack, so a hidden AC and no AC read alike. The Log, toasts and Recent rolls add no words. No device computes a verdict from an AC its view does not hold (D-261222-009). (docs/design/design-v1-roll-clarity.md M1 to M4)
- **R4.** A roll line never names the creature it hit. The HP line does (A3).

## A6. Undo, old lines and rule-made lines

- **U1.** The DM's Undo on an HP line writes "The DM took back 9 damage to Morgan, 24/24 now." as today, with no source.
- **U2.** History Undo and Redo write their correction lines as today. The HP line they took back keeps its words.
- **U3.** Lines without `source` read exactly as before: every line from before change format 72, and an HP line a rule writes when everyone who reads it also reads the line that says its cause. Any other HP line a rule writes says who applied it, as a change they typed does, so a reader without the cause's line cannot tell the two apart:
  - A Hit Point Die's heal: the die's line reaches only the DM and the character's players.
  - Regeneration: no line says the trait healed.
  - A Death Saving Throw's natural 20 that was rolled in secret, or for a character by its token, whose roll reaches only those who see the token while the HP line reaches every player. An open one whose roll names the creature just as the HP line does stays without a source.
  - HP set with the rest of a token's or a character's details: no line says why.
  A rest writes no HP line. Its own line says what it healed, to the same readers.

## A7. Toasts and spoken lines

- **T1.** A spoken HP line is the Log line's very words, said once by its line id when it first arrives (announce.md A3, A6, A7, names.md N7). FE-01 adds no log type: its source rides the `hp` line. The TV and "view as a player" speak nothing (D-261222-029).
- **T2.** A line's words may change after it arrives (a source goes out of sight, a number is met). It is not said again.
- **T3.** No new toast for HP changes. A future toast about one shows `describeEvent` of the projected line.

## A8. Data, in short

- `HpSource = { by: MemberId, dm?: true, rolled?: true, roller?: MemberId, creatures?: Ref[], more?: number }` on the `hp` event as `source`, where a `Ref` is `{ tokenId }` or `{ characterId }`.
- As the reducer writes it, `creatures` is every recorded creature in batch order. Settled (B3.4), the stored `creatures` holds, each once, the first two creatures recorded (the DM's view, with `more`, at most 999, counting the rest) and then every other ref among the readers' own first two, in batch order. Tokens of one character are one creature in the DM's two and in `more` (`creatureKey`). That is at most `2 × (members + 1) + 2` refs. A player's projection holds `by`, `dm`, `roller`, their own `creatures` (at most two) and `rolled` under S4, never `more`.
- `LineParts.source?: Record<MemberId | "", number[]>`: under `""`, ANY_PLAYER's view as indices into the stored `creatures`, and an entry for each player whose view differs from the `""` entry. At most two indices each. DM only, as every part is.
- `actor.hp` gains `roll?: logId`, the first line of the roll the change applied. `actor.outcome` gains `origin?: actorTarget`, the creature acting.
- Change format 72. Room format stays 53. The HP line's audience rules are unchanged.

# Part B. Batch 5 design (FE-01)

## 1. What each person sees and does

Nothing new to press. Every way of applying a roll records it: the DM's **Apply to** chips (turn card, Dice panel, a roll toast), a player's **Fill** chip then **Apply**, and **Use 9 (…)** in an HP entry. Any edit of the amount drops the chip, so an edited or typed number records who applied it (D-265). A group save records its acting creature, from a stat block action, a placed area or a custom area's caster.

- **DM, any device.** The Log and the tracker's HP changes name the first two recorded creatures and count the rest: "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left.", "Morgan takes 9 damage from a roll for Shadow, 11/24 left." for a hidden Shadow, "Morgan takes 14 damage from Young Red Dragon" for its Fire Breath. Undo is unchanged. A DM who wants a visible attacker unnamed types the number in the HP entry rather than pressing the chip (guide sentence).
- **Morgan (owner of the target), phone.** "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left." when Skeleton 2 is in sight, "The DM applied 9 damage to Morgan, 11/24 left." for the hidden Shadow, "Skeleton 2 takes damage from Morgan's roll (Bloodied)." when the DM applies Morgan's roll to the skeleton, "Morgan regains 9 HP from a roll for Thistle, 24/24 now." when Morgan's player taps **Use 9 (Jess's Cure Wounds)**, and "The DM healed Morgan for 4 HP, 15/24 now." for a heal typed by hand. FE-01's misread cannot happen: the line about Morgan's HP never reads as Morgan's own roll unless it was.
- **A mixed roll.** Skeleton 1 and a hidden Shadow each roll 4 in one secret roll, and the DM applies 8. Morgan reads "Morgan takes 8 damage from a roll for Skeleton 1, 16/24 left.", word for word what Skeleton 1 rolling 8 alone gives. A player who reads only labels reads "Morgan takes damage from a roll for Skeleton 1 (Bloodied)." either way. The DM reads "… from a roll for Skeleton 1 and Shadow …".
- **Five goblins in sight** in one roll: players read "… from a roll for Goblin 1 and Goblin 2 …", the DM "… Goblin 1, Goblin 2 and 3 more …". When Goblin 1 leaves a player's sight their line reads "… from a roll for Goblin 2 …".
- **Another player** reads the same rules against their own sight, on the same shared line. On a per-player scene an HP line whose creature not every player saw is a party line today, and each copy holds its reader's view.
- **The TV** shows what it shows today: token bars and labels. No log, no source.
- **Phone upright and sideways, tablet, computer, 100% to 200%.** Text only. Lines are up to about 30 characters longer and wrap inside the Log row and the HP changes row beside Undo, as they do now. At 200% on a 390 px phone the longest lines take three rows (shot 6). Nothing truncates.

## 2. Privacy

| Device | Receives | Never receives |
|---|---|---|
| DM and co-DMs | `source` as stored, `more` included | `parts`, the cited line id (it stays in the stored op) |
| A player | `by`, `dm`, `roller`, and their own view: at most two creatures, and `rolled` under S3, S4, S6 | `more`, another reader's entry, a creature outside their sight, the line id, any roll label, dice or total on the HP line |
| TV, player view export | no log lines | anything here |
| Archive page, "view as a player" | the reader's projection, same rules | as for that reader |
| Session export | the signed-in member's projection | a preview's export: LogPanel.tsx:214-215 disables Export while viewing as a player |

A player's names come only from their own entry, the `""` entry, or the stored first two when every reader's view equalled them (3.4). So a creature hidden from them when the change was made is never named, even once revealed (write time). Each reader's two are stored whatever other readers or the DM's pair hold, so neither another player's sight nor a creature only the DM may know changes a player's words (D-274 r6). A line whose named creature leaves sight is sent again without it (`dependents`, read time). A loaded archive page re-checks its named creatures when drawn (S3). A player who cites someone else's secret roll, a DM line, another player's copy or a guessed id records nothing and reads in the applier form, the line a change typed by hand writes. The HP line's audience is today's (S7), so no player's Log gains, loses or reorders a line because of a source. The DM's secret rolls for a hidden creature still leave no trace (existing `keptRolls`).

## 3. Model

### 3.1 Types (shared/model.ts)
`HpSource` and `LineParts.source` as A8, with a comment saying who may read each part (A4).

### 3.2 Ops (shared/protocol.ts)
- `actor.hp`: `roll: logId.optional()`. No permission change: `actor.hp` is checked as today, and the reducer decides what the line may name.
- `actor.outcome` (DM only): `origin: actorTarget.optional()`.

### 3.3 Reducer
- shared/reducer/actors.ts `actorHp` builds `source` once and puts it on every `hp` event it writes, the 0 damage line included: `by: tx.actor.memberId`, `dm` when `tx.actor.role === "dm"`.
- **Citation**, for damage or healing with `roll`:
  - **The lines it reads.** A DM citer reads the stored lines: the cited line, and its batch, every line with the same `by` and `batch` (copies left out), or the line alone. A player citer reads only the lines they hold, each as `projectLogEntryAt(tx.state, line, tx.actor, tx.env.opVersion)` (new, shared/project.ts) gives it to them: the cited line must project for them, a shared line or their own copy (`to[0]` is them), and its batch is every line they hold whose projection has the same `by` and `batch`. Copies keep both (project.ts:4484-4487). A DM line, another player's copy and a guessed id project to null and take no part.
  - **What it records.** Every creature a roll of those lines names by its fields (`tokenId ?? characterId`), that exists now and whose id as JSON fits `ID_BYTES` (D-275), once, in batch order (line id order, then roll order). A player records only creatures of their projected rolls that S3 lets them name, so each is in their own view. No count decides anything. `roller: by` when the lines hold an open roll naming no creature by its fields. Someone else's secret roll projects with no rolls and records nothing.
  - Anything recorded sets `rolled`. Nothing recorded leaves `by` and `dm`, and the change still applies (D-261222-190).
- shared/reducer/outcome.ts passes `op.origin` as sent when it resolves (`tx.tryResolveActor`, whose result is not stored), else `{ tokenId: ask.caster }` when the ask names one and that token exists, read before `closeCast`. Traps, falls and areas with no caster pass none. `actorDamageMany` passes none, so its lines hold `by` and `dm`. An origin is one creature, not `rolled`.
- All of it only when `hpSources(tx.env.opVersion)`. A heal a rule makes (shared/reducer/dice.ts, uses.ts) writes `by` and `dm` alone when U3 asks for it, else no source. `writeHpUndoLine` writes none.

### 3.4 Projection and settling (shared/project.ts, shared/reducer/tx.ts)
- **A player's view** (`sourceView`, in `projectEventCtx` `hp`). The candidates are the stored creatures their `parts.source` entry points at, else those the `""` entry points at, else the stored first two when `parts.source` is absent. It keeps those that pass `ctx.written || sourceInSight(ctx, ref)`, in order, at most two. `by`, `dm` and `roller` as stored. `rolled` with a creature or the roller. `more` dropped. At write time the same function runs on the full recorded list, so each reader's first two are the first two in their sight.
- `sourceInSight(ctx, ref)`: a token by `tokenVisibleTo`, a character alone when owned or with a token `tokenVisibleTo` the viewer.
- **Settling** (`lineReader`, `Tx.settleLog`). The reach is chosen exactly as today, before and without reading `source` (`holdsLists` and the readers test ignore it). Then for an HP line with `source`:
  - `partsOf` reads each player's and ANY_PLAYER's view of the full list (their first two in sight at op end). When every one equals the DM's two, the stored `creatures` is those two and there is no `parts.source`.
  - Otherwise the stored `creatures` is the DM's two and then every other ref in a reader's view, each once, in batch order, so the first two stay the DM's. Nothing is cut: each reader's two are selected from their own sight alone, and the DM's pair takes no reader's place. `parts.source` holds the `""` entry (the indices of ANY_PLAYER's view) and an entry for each player whose indices differ from it. The roster bounds the union (3.7).
  - The stored `source` keeps `rolled` and `roller` as recorded, and `more`, the count of recorded creatures past the DM's two, at most 999, a character's tokens counting once. It is the DM's view.
  - On a party reach each copy holds its reader's view, as every party copy does today, and the DM line holds the DM's view.
  - `LineReach` shared gains `data`, the settled event. `Tx.settleLog` rewrites the op's lines when some reach is not shared, carries `parts`, or carries `data` (tx.ts:387 gains the third test, FIGHT-OPUS-R4-01). A missed rewrite would leave the full recorded list on the line, and the mutant "keep the full recorded list" fails it.
- `withinParts` for `hp` passes the reader's candidates to `sourceView` and nothing else of `parts.source`.
- **A member leaves** (`sysMemberRemove`, shared/reducer/room.ts, from 72). Each kept shared line with that member's `parts.source` entry is rewritten without it, and without every ref that neither another entry nor the DM's pair points at, the indices renumbered. What every reader and the DM read is unchanged, and the line stays within the smaller roster's bound. Archive lines (room_log) are outside the room's measures and keep theirs. A party line's copy whose reader leaves goes, as today.
- `dependents`: a log line is re-projected when a touched token or character is in its stored `creatures` (every ref an entry can point at), or a touched token plays such a character. Measured: without this the line kept the name after the skeleton was hidden.
- `projectLogEntryAt`: `projectLogEntry` with the op's version, as `lineReader` reads (`clipsByHeldWalls`, `companionByCopy`), so a later projection rule never changes what a stored op recorded (D-263). That holds only while every later rule that changes how a player sees a dice line is gated on op version, as `lineReader` already requires. Its comment says so.

### 3.5 Client
- client/features/dice/apply.ts: `applyNow` and `sendFilledEntry` send `roll: chip.lineIds[0]` through client/features/tokens/groupHp.ts `hpOps` and `sendHpEntry`, never for Temporary HP or Set. HpSection.tsx's field drops `filled` on every edit (lines 270-274), so a typed or edited amount goes through `sendHpEntry` with no `roll` (D-265).
- client/features/dice/groupSave/plan.ts: the outcome op carries `origin: { tokenId: page.fill.origin ?? page.fill.caster }` when either is set. `copiedChoices` (reopen.ts:39-41) keeps `fill`, so Undo, Apply again and reload keep it.
- client/features/areas/AreaSaveStart.tsx: the fallback fill for an area with no spell preset (line 29) gets `origin: template.casterId`, never `caster`. `damageTo` (plan.ts:499-503) and `groupDamageInvocation` (GroupSave.tsx:1351-1357) read `caster` and `page.secret` as today, so the page's secrecy and its label's audience do not change: a DM-hidden "Secret ritual" stays secret (D-269).
- client/features/dice/groupSave/reopenContract.ts: the strict `fill` schema gains `origin: id.optional()`, the draft type in chain.ts `Fill` too. Drafts are kept on the device only (saveOutcomeContract.ts:80-93 holds no choices), so an older build at worst drops a local draft. The builder records what it does in As built.
- shared/logText.ts: `LogNames` gains `viewer?: { memberId, role }`. For a player, each named token counts only while `names.tokens` holds it, never through `known`, and a named character only when the viewer owns it, by its own name, or a token in `names.tokens` plays it, by the name that token shows (D-261222-751). The DM skips both checks and reads `more`. The client's log names builder (client/features/log/names.ts, from batch 1) passes the viewer, and in "view as a player" the previewed member with role player (LogPanel.tsx:94 `previewOf`).

### 3.6 Versions, replay, archive, export and import
- **OP_VERSION 72** (`HP_SOURCE_OP_VERSION`, identity op step 71 to 72, `hpSources(opVersion)`). A replayed op stored before 72 writes no `source` and settles as today, so it makes the very stored lines it made, and the rings, which count bytes, drop the same lines. The new op fields also make an older build unable to replay a 72 op.
- **SNAPSHOT_VERSION stays 53**, as change format 71 added `unseen` to dice lines without one. An older build loads such lines with no schema check (server/rooms/persistence.ts:162). Its HP projection is an allowlist (project.ts:4275-4287) and drops `source`, and its projection strips every `parts` (project.ts:4579), so players read the old sentences. Only its import refuses a file holding a source.
- **Normalizing on load (D-277).** An older build's `sysMemberRemove` (room.ts:152) keeps log lines whole, so after a rollback a kept line can hold entries of members who left and refs past the smaller roster's bound. `sourceNormalize(state)` (shared/project.ts, beside the other load upgrades) walks the kept log lines in state and, for each `source`, drops `parts.source` entries whose key is neither `""` nor a member, drops every ref past the first two that no remaining entry points at, and renumbers the indices. A line then fits `2 × (members + 1) + 2`. What every reader and the DM read is unchanged. server/rooms/persistence.ts `loadRoom` runs it on the snapshot, after each replayed op stored before 72, and once at the end, as it runs `mapDiscoveryUpgrade` and `numberingUpgrade`. It is idempotent and writes nothing, so a replay meets the same state the live room had, and no reserve is counted on a line past the bound. A 71 op replays under its own rules (D-276 is gated at 72), and the normalizer repairs after it.
- Archive (room_log) stores lines as settled, `parts` included. Pages project per reader (`projectArchivedLog`). A loaded page is not re-sent when sight changes, so a player's device re-checks named creatures when it draws the line (3.5).
- Import, in three steps (server/rooms/importRoom.ts:273, which validates before remapping). First server/rooms/stateSchema.ts checks structure only: `source` with at most `2 × (membersPerRoom + 1) + 2` `creatures`, each id within `ID_BYTES`, `more` at most 999, and `parts.source` with at most `membersPerRoom + 1` entries, each at most two indices below the length of `creatures`. Then `sourceNormalize` prunes for the file's roster, and remap prunes for the members it carries over. Last, the roster bound is checked on the room as it will be stored, beside `assertWithinLimits`. A file an older build exported after removals so imports cleanly. server/rooms/remap.ts maps `by` and `roller` through `members`, each `parts.source` key except `""` through `members` (`remapParts`, remap.ts:1137), and every `tokenId` and `characterId` in `creatures` through `tokens` and `characters`. It drops the entries of members it does not carry over and the refs only they pointed at, as a removal does, so imported lines fit the new roster's bound (D-276).
- Undo (A6): the inverse ignores log lines, as today. `hpUndoRestore` reads only `revert`.

### 3.7 Sizes (server/rooms/sizeGuard.ts, shared/limits.ts)
- **Widths (D-275).** A ref counts at `ID_BYTES` (66, an id of 64 one-byte characters as JSON, sizeGuard.ts:2202), as `casterId` and roll targets do (sizeGuard.ts:2352, 2365). The reducer records no creature whose id is wider (3.3), so no stored ref runs past its width. `by` and `roller` are server-minted member ids (version 7 UUIDs, 38 bytes as JSON) and count at `ID_BYTES` too. An index counts at the digits of the bound's largest index. A `parts.source` key counts at the roster's widest member id, a public fact.
- **The bound.** A line stores at most `SOURCE_REFS(members) = 2 × (members + 1) + 2` refs: two for every member and for ANY_PLAYER, and the DM's two. Removal and import keep every kept line within it (3.4, 3.6, D-276).
- **`sourceBytes(members)`** in shared/limits.ts: a `source` at its widest, `by`, `dm`, `rolled`, `roller`, `SOURCE_REFS(members)` refs at `ID_BYTES` and `more` at 999. It is 1702 bytes at 7 members and 8840 at 50. `OWN_WRITTEN.log` registers `data.source` at that width wherever the copy holds a `source`, a fact every reader's copy shows (FIGHT-PRIV-12). Whatever the stored source holds past a reader's copy stays inside the width: `more`, the DM's pair, other readers' refs, `rolled` without a creature in their view, and a creature the writer recorded but no longer saw at op end.
- **`sourceViewsBytes(memberIds)`** beside `rosterListBytes`: a `parts.source` with an entry for every member and `""`, each two indices at their widest. The `parts` width in `OWN_WRITTEN.log` adds it for every HP line carrying `source`. It is 351 bytes at 7 members of 36-character ids and 2474 at 50.
- With both registered, no stored source byte lands in a player's stepped part. The same-answer twins run as a player's own op. For DM ops they assert equal copies and exact parts (FIGHT-OPUS-R4-02).
- **`keptForPlayers`** counts each kept shared line at `line`, its two reader lists, `sourceBytes` and `sourceViewsBytes`. Measured on 8f2aff5f by its formula (a script that matches the function to the byte):

| Member ids | Members | Kept now | Kept with sources | DM's add line (`farByteLine`, room) |
|---|---|---|---|---|
| 36 characters (as minted) | 7 | 2.25 MiB | 2.75 MiB (+401 KiB before rounding) | 8.25 to 7.75 MiB |
| 36 characters | 50 | 3 MiB | 5.25 MiB (+2210 KiB) | 7.5 to 5.25 MiB |
| 64 characters (`ID_BYTES`, never minted) | 7 | 2.5 MiB | 3 MiB (+439 KiB) | 8 to 7.5 MiB |
| 64 characters (never minted) | 50 | 3.5 MiB | 6 MiB (+2483 KiB) | 7 to 4.5 MiB |

The add line is `FAR.roomBytes` (11 MiB) less the 512 KiB bookkeeping reserve and the kept bytes (limits.ts:1686).

- At the 50-member maximum with minted ids the DM's add line is 5.25 MiB. That is accepted, so no lever is adopted. Two are kept in reserve, each keeping every reader's words their own: refs as one string with a kind mark (`"t:<id>"`, `"c:<id>"`), which gives 5.5 MiB at 50 members, and the full source reserved on only the newest 100 kept sourced lines, older ones keeping `by`, `dm`, `rolled` and `roller` for everyone alike, which gives 6.5 MiB. A shared cap is not among them.
- `EXACT_WIDTH.line` 640 keeps its meaning, the widest HP line with `source` counted beside it as the reader lists are. server/rooms/limits.bounds.test.ts (near 299) holds `sourceBytes` and `sourceViewsBytes` at or above what the widest stored source and map take at 1, 7 and 50 members.

### 3.8 Clock lines (D-261222-270)
src-data also gates the clock Log line's date words. fe1-cal froze `lineDate` (shared/calendar.ts) on the old words ("Month 1 1, 0 AF, 8:00 AM"). `lineDate` gains `apart`, true when `dayApartDates(opVersion)` (72 or later). shared/reducer/clock.ts and shared/undoCorrection.ts `clockCorrection` pass it from the op's version (its caller passes `tx.env.opVersion`). New lines then read "The DM starts the clock: Day 1 of Month 1, 0 AF, 8:00 AM.", and ops before 72 replay with the old words. The journal's "Add the date" heading (client/features/clock/ties.ts:19 `dateHeading`) is never replayed, so it passes `apart: true` and reads "### Day 1 of Month 1, 0 AF, 8:00 AM" (FIGHT-OPUS-R5-02). Builds on fe1-cal's change twxynzmz.

## 4. Files

| File | Change |
|---|---|
| shared/model.ts | `HpSource`, `hp.source`, `LineParts.source` |
| shared/protocol.ts | `actor.hp.roll`, `actor.outcome.origin` |
| shared/migrate.ts | op step 72, `hpSources`, `dayApartDates` |
| shared/reducer/actors.ts, outcome.ts | record and pass `source` |
| shared/reducer/room.ts | prune a leaving member's entries (D-276) |
| shared/project.ts, shared/reducer/tx.ts | `sourceView`, `sourceInSight`, `partsOf`, `withinParts`, settling, `dependents`, `projectLogEntryAt` |
| server/rooms/sizeGuard.ts, shared/limits.ts | `sourceViewsBytes`, the `parts` width, `keptForPlayers` |
| server/rooms/stateSchema.ts, remap.ts, importRoom.ts, persistence.ts | import steps, `sourceNormalize` on load |
| shared/calendar.ts, shared/reducer/clock.ts, shared/undoCorrection.ts, client/features/clock/ties.ts | clock line words at 72, the journal heading |
| shared/logText.ts | A3 sentences (`sourcedHpText`), `LogNames.viewer` |
| client/features/log/names.ts | pass the viewer |
| client/features/tokens/groupHp.ts, client/features/dice/apply.ts | send `roll` |
| client/features/dice/groupSave/plan.ts, chain.ts, reopenContract.ts, client/features/areas/AreaSaveStart.tsx | `origin` from `fill.origin` or `fill.caster` |
| docs/self-hosting.md, FEATURES.md, docs/dm-guide.md | notes |

## 5. Keyboard, focus, screen readers, reduced motion

No new control, key or gesture, so no shortcut sheet change and nothing in D-261222-020's Escape order. Log rows and HP change rows stay plain text in their lists, read whole. Undo keeps its name "Undo this change". Spoken lines follow A7. No motion.

## 6. UI checklist

- **Loading:** none. Words come from state the device holds.
- **Keys and focus:** unchanged.
- **Screen readers:** the sentence is the row's text. Announcements speak it once (T1, T2).
- **Large sizes:** rows wrap, measured at 390 px and 200% (shot 6). The Log root is in the alignment sweep already (e2e/alignmentRoom.ts), and the e2e below sweeps it with a sourced line.
- **Words:** A3, verbatim.

## 7. Cases

| Case | Expected | Test |
|---|---|---|
| DM applies Skeleton 2's secret damage to Morgan by chip, skeleton in sight | Morgan: "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left." | project.source, fe-source e2e |
| Hidden Shadow's secret hit | Morgan: "The DM applied 9 damage to Morgan, …", DM: "… from a roll for Shadow …" | project.source, e2e |
| DM: secret 8 for Skeleton 1, against secret 4 for Skeleton 1 plus 4 for a hidden Shadow | Morgan's whole copy equal: "… from a roll for Skeleton 1 …" | priv.twin, project.source |
| DM: open 4 for Skeleton 1, against that plus a hidden Shadow's 5, for a reader with label HP and with hidden HP | equal copies | priv.twin |
| DM: a defense absorbs the hidden Shadow's part | equal copies | priv.twin |
| Per-player scene, Morgan seen by all: P1 sees Skeleton 1, P2 sees Skeleton 1 and Shadow | one shared line as today. P1 "… Skeleton 1 …", P2 "… Skeleton 1 and Shadow …" | project.source, priv.twin |
| Same, with 200 shared lines before it | each player's whole projected log equals the log with a sourced line every player reads alike: same lines, same oldest dropped, live and after reconnect | project.source.rings |
| Two skeletons in sight in one roll | "… from a roll for Skeleton 1 and Skeleton 2 …" | hpSource, logText.source |
| Five goblins in sight, then Goblin 1 hidden | players "Goblin 1 and Goblin 2", then "Goblin 2". DM "Goblin 1, Goblin 2 and 3 more" throughout | logText.source, project.source |
| A, B and C in one roll, all in sight, then C hidden. A player joins who sees A and B | the joiner reads "… from a roll for A and B …", no count | project.source |
| A, B and C, B hidden after writing | "… from a roll for A …", C never named | project.source |
| A player character's HP line whose source stands on a floor some players hold only through their own creatures | shared as today. Named for those who held the floor, the `""` entry without it | project.source |
| Player cites an open batch with Skeleton 1's roll and a hidden Shadow's, in one line or a sibling line | "… from a roll for Skeleton 1 …", as the batch without the Shadow | hpSource, priv.twin |
| Player cites an open line with a hidden creature's roll beside creatureless rolls | the roller, as the line without it | hpSource, priv.twin |
| Per-player and two-floor scenes: own roll, another player's heal, party copies | named | hpSource |
| Player cites a kept copy whose DM line left the DM ring | named | hpSource |
| Morgan's creatureless open roll applied to Skeleton 2 | "Skeleton 2 takes damage from Morgan's roll (Bloodied)." | project.source, e2e |
| Player taps Use on another's open heal | "Morgan regains 9 HP from a roll for Thistle …" | hpSource, e2e |
| Player cites another's secret roll, a DM line, a guessed id | applier form | hpSource, priv.twin |
| Cited roll's creature deleted before Apply | applier form, no roller | hpSource |
| Chip filled, then the amount edited | no `roll`, applier form | apply.test |
| DM or player types by hand | "The DM applied 7 damage to Goblin 2 …", "Bree applied 3 damage to Thorn …" | hpSource |
| Own roll applied to oneself | "… from a roll for Morgan …" | logText.source |
| Caster caught in their own area, damage typed | applier form | hpSource |
| Fire Breath from the stat block, placed as an area, or a custom area with a caster, before and after Undo, Apply again and reload | "… from Young Red Dragon …" | hpSource, plan.test, AreaSaveStart.test, groupsave e2e |
| DM: a hidden Shadow's rolled damage, against the hidden Shadow as a group save's acting creature | DM: "… from a roll for Shadow …" against "… from Shadow …", also after reconnect, export and import. Players: equal copies | project.source, export itest |
| DM-hidden custom area "Secret ritual" cast by a player's creature | damage stays secret, its label never public, caster named under S3 | AreaSaveStart.test, plan.test |
| Acting token hidden, its character's other token visible | origin not named | hpSource, project.source |
| Trap or fall group save, `actor.damageMany` | applier form | hpSource |
| Crit, Temp, Set, no numbers | A3 forms | logText.source |
| Source visible at write, hidden later | re-sent without the name, back when shown | project.source, fanout.keys, e2e |
| Source hidden at write, revealed later | stays "The DM applied …" | project.source, e2e |
| Loaded page: a named character's last token hidden, a named token through blackout, ownership lost, deleted or moved, reconnect, "view as a player" | dropped when drawn, never a kept own name | logText.source, historyWindow |
| Open natural 20 whose roll names the creature as its HP line does, rest, take-back | no source, old words | hpSource, logText.source |
| Natural 20 rolled in secret, or for a character by its token | who applied it, as a heal they typed | hpSource, slots.privacy twin 8 |
| Regeneration | who applied it, as a heal they typed | hpSource, slots.privacy twin 7 |
| HP set with the rest of a token's or a character's details | who set it, as a Set they typed, without the maximum after the new HP | hpSource |
| Hit Point Die, typed or rolled | who spent it, as a heal they typed | hpSource, slots.privacy twin 3 |
| Op stored at 71 replayed | whole stored lines equal | hpSource.replay |
| A player's own op: cites a roll with a creature hidden from another player, against by hand, near the quota line | same answer, equal copies and exact parts | sizeGuard.exact, priv.twin |
| A DM op: hidden source against by hand | equal copies and exact parts | priv.twin |
| A player's own op citing a roll for three creatures in their sight, near the quota line | same answer as by hand, `more` inside `sourceBytes` | sizeGuard.exact |
| A player's own op citing a roll for a skeleton they see only through Morgan, whose damage drops Morgan to dying in the same op, near the quota line | the stored creature and `rolled` stay inside `sourceBytes`. Same answer as by hand. Their copy reads the applier form | sizeGuard.exact, hpSource |
| DM: one roll for A to F, P1 sees A and B, P2 C and D, P3 E and F, against the same with H, hidden from every player, recorded first | each player's whole projected log equal: P3 "… E and F …" both times | priv.twin |
| DM: A to E, five players each seeing one, against the same with H1 and H2, hidden from every player, recorded first (the whole DM pair) | equal: the fifth player "… from a roll for E …" both times | priv.twin |
| DM: H hidden from every player recorded between the DM's first and second (inside the pair) | each player's output equal to the roll without H | priv.twin |
| P1 sees A and B. Twin: P2 sees five other creatures recorded before A | P1 "… A and B …" both times, no name lost to P2's sight | priv.twin |
| 50 members, every player's first two different | every entry kept, the stored source within `sourceBytes(50)` | hpSource, limits.bounds |
| A member leaves, the only one whose entry pointed at two refs | the entry and those refs go from kept lines, indices renumbered, every remaining reader's words and the DM's unchanged | hpSource, project.source |
| Import without a member who had an entry | the same pruning, lines within the new roster's bound | remap, export itest |
| A room saved at format 72, two members removed by the 71 reducer (an older build after a rollback), reopened in this build, then exported and imported | on load the removed members' entries and the refs only they used are gone, every reader's words equal, the reserve within `sourceBytes`. The export imports cleanly | persistence.source itest, export itest |
| A roll for a creature whose id is 65 one-byte characters, or 30 escaped ones | not recorded | hpSource |
| A player who owns a hidden creature in the roll: their view equals the DM's but not the `""` entry | they get their own entry and read the creature | project.source |
| Clock started by an op at 71 and at 72, and its Undo | 71: "Month 1 1, 0 AF, 8:00 AM" on replay. 72: "Day 1 of Month 1, 0 AF, 8:00 AM" | clock.replay |
| Journal "Add the date" on a fresh calendar | "### Day 1 of Month 1, …" | ties.test |
| Batch 6: an attack against a hidden AC, and one with no AC | identical for players, "The DM decides if it hits." | batch 6 |
| TV, player view export | no log lines, no source | project.source, e2e |
| Preview open | Export disabled, nothing spoken | existing LogPanel test, announce |
| Export and import | source and `parts.source` kept, ids remapped | remap, export itest |
| 200% phone, 320 px | rows wrap whole, alignment ≤ 1 px | e2e |

## 8. Tests by file

- shared/reducer/hpSource.test.ts (new): every row above marked hpSource, the recording rules, `rolled`, the rule-made lines of U3 with and without a source, and none on take-backs.
- shared/reducer/hpSource.replay.test.ts and fixture (new): ops at 71 replay to whole stored lines equal to the fixture, settling included. At 72 they write sources.
- shared/project.source.test.ts (new): paired views of one event for the DM, the target's owner, a player out of sight, a later joiner, the TV and the player view export, with `describeEvent` text per view. Write time and read time both ways, `parts.source` entries and their absence, character-only sources, two-token origins, blackout, the DM's stored view.
- shared/project.source.rings.test.ts (new): whole projected logs at the 200-line shared ring boundary, and at the party ring boundary on a per-player scene, with and without differing source views, live, after reconnect and on an archive page. The lines each player holds are equal.
- shared/project.source.random.test.ts (new): random sequences of rolls naming random sets of visible and hidden creatures, citations by the DM and by players, sight changes, reveals, joins and an export round trip. Invariants: two rooms that differ only in creatures a player could not see give that player equal copies and equal line ids. A player's line names a creature only if they saw it at write and see it now, at most two, never a count. A line's audience equals the audience of the same line with no source. Non-members hold no line. `by`, `dm` and `roller` are equal for every reader. A projected HP line's keys stay inside the allowlist.
- server/rooms/priv.twin.test.ts: the DM-path twins in section 7, "hidden source" and "cite another's secret roll" against "by hand", the player-path batch twins, the per-player twin where another player sees the extra creature, the hidden contributors before and inside the DM's pair, and a second name only another player's sight could cut. Each compares the player's whole projected log, and the exact part for a player's own op.
- server/rooms/fanout.keys.test.ts: `dependents` covers a ref in the stored creatures, a ref in a `parts.source` entry, and a token playing a named character.
- server/rooms/sizeGuard.exact.test.ts, server/rooms/limits.bounds.test.ts: section 3.7.
- server/rooms/stateSchema.test.ts, remap.test.ts, server/http/export.itest.ts (imported archive): import, `parts.source` keys and refs, the three import steps, an older build's export. server/rooms/persistence.source.itest.ts (new): the rollback case in section 7, and that `sourceNormalize` is idempotent and leaves projections equal. shared/project.source.random.test.ts adds removals at 71 and reloads.
- shared/logText.source.test.ts (new): every A3 row and A6 line, the DM's count, and the viewer checks. client/panels/historyWindow.test.ts: the loaded-page cases.
- shared/reducer/clock.replay.test.ts (new) and shared/calendar.test.ts: clock lines at 71 and 72, start and Undo. client/features/clock/ties.test.ts: the heading's words.
- client/features/tokens/groupHp.test.ts, client/features/dice/apply.test.ts, groupSave/plan.test.ts: `roll` and `origin` sent, not for Temp, Set or an edited amount. client/features/areas/AreaSaveStart.test.ts (new): the fallback fill, moved into a pure helper there, carries `origin` and no `caster`, and "Secret ritual" keeps `damageTo` at "dm".
- Existing expectations built through the reducer: shared/reducer.test.ts:603, shared/reducer/hpUndo.test.ts:55-61, shared/reducer/typedDamage.test.ts:153-156 (src-data), client/features/encounter/hpLog.test.ts:92, server/http/logExport.itest.ts:185-191 (src-words). Each lane also greps its files for `type: "hp"` deepEqual and the HP words. shared/project.test.ts:1115-1137 builds legacy lines by hand and stays unchanged.
- e2e/fe-source.e2e.ts (new, steps `src-`): the FE-01 moment end to end on a DM computer, Morgan's phone and a TV, the mixed roll, the Use heal and an area Fire Breath.
- Run: combat, dice, rolls, rollmodes, barrest, groupsave, pervision, undo-scope, playerphone, layout, traps, a11y, reach, clock. Update existing expectations the new words break (layout.e2e.ts:856, grep `takes \d+ damage`, `regains`).
- Mutants that must fail a test: settle a sourced HP line as party when views differ, read `source` in the readers test, keep a count in a player's view, promote a third creature after one leaves sight, read the stored creatures when `parts.source` is present, give a later joiner a current player's entry, keep a third creature in the stored source (skip the `data` rewrite), drop `rolled` from the stored source, drop the read-time check, drop the `dependents` entries for stored refs past the first two, register `source` at its stored bytes, keep a creature with an id wider than `ID_BYTES`, cap the stored creatures below the roster bound, let the DM's pair take a reader's place, skip the pruning when a member leaves or an import drops one, skip `sourceNormalize` on load or after a 71 op, check the roster bound before pruning on import, key a player's entry on the stored first two instead of the `""` entry, read a player's citation unprojected, send `rolled` alone, write a source on a replayed 71 op, name a token through `known`, set `caster` on the fallback fill, write new clock words on a 71 op.

## 9. Lanes

| Lane | Size | Owns | Order |
|---|---|---|---|
| src-data | L | shared/model.ts, protocol.ts, migrate.ts, reducer/actors.ts, reducer/outcome.ts, reducer/tx.ts, reducer/room.ts, reducer/clock.ts, undoCorrection.ts, calendar.ts, client/features/clock/ties.ts and its test, project.ts, server/rooms/sizeGuard.ts, shared/limits.ts, server/rooms/stateSchema.ts, remap.ts, importRoom.ts, persistence.ts, the shared and server tests above, docs/self-hosting.md | Builds on fe1-cal. First commit is the types, op fields and step 72, so src-words can build on it. Clock words in their own commit. Self-hosting note last. |
| src-words | M | shared/logText.ts, client/features/log/names.ts, client/features/areas/AreaSaveStart.tsx and its new test, client/features/tokens/groupHp.ts, client/features/dice/apply.ts, groupSave/plan.ts, chain.ts, reopenContract.ts, their tests, client/panels/historyWindow.test.ts, hpLog.test.ts, server/http/logExport.itest.ts, e2e/fe-source.e2e.ts, existing e2e expectation lines, FEATURES.md, docs/dm-guide.md | Starts on src-data's first commit. e2e after src-data lands. FEATURES.md and guide last. |

FEATURES.md: the combat log bullet says where each HP change came from, with the forms of A3, the sight rule, and that older lines and rule-made lines read as before. The clock bullet says new Log lines read "Day 1 of Month 1". The guide's HP entry passage (dm-guide.md, near "A plain `7` under **Damage**") gains what the Log then says, and that a DM who wants a visible attacker unnamed types the number rather than pressing the chip. This design goes to docs/design/design-v1-damage-source.md in src-words's docs commit. The self-hosting note follows format 71's: change format 72, room format unchanged, reload DM pages first, an older build refuses an export holding a source, and the room's bytes kept for players grow with the roster (3.7).

## 10. Decisions

Revised lines are appended to the decisions log as "(revised r1)" to "(revised r7)".
- **D-261222-180** HP lines record `source`. Rejected: stored sentence text, the roll's line id on the line, the roll's label or total.
- **D-261222-181 (revised r3)** A player may cite any roll line they hold, and records only creatures of their projected rolls they may name. Rejected: a stored batch for players, excluding copies, own rolls only, the line as stored.
- **D-261222-182** A creature in sight is named even when its roll was secret. Rejected: secret rolls never name a source (a DM's monster rolls start secret, so FE-01's "who hit me" would stay).
- **D-261222-183 (revised r4)** Write time by `parts.source` entries on the line, read time by `sourceInSight`, live by `dependents`. Rejected: a common view with party lines where views differ (changed retention and later joiners), one source list.
- **D-261222-184 (revised r4)** "Morgan takes 9 damage from a roll for Skeleton 2", "… for Skeleton 1 and Skeleton 2", and for the DM only "… Goblin 1, Goblin 2 and 3 more". Rejected: "from Skeleton 2" (claims a lone attacker), a count for players (it outlived the creatures' sight).
- **D-261222-185 (revised r3)** "from a Critical Hit roll for Skeleton 2". Rejected: "from a Critical Hit by Skeleton 2".
- **D-261222-186 (revised by D-261222-843, U3)** Take-backs carry no source, and a rule-made HP line carries one only when not all its readers see its cause. Rejected: an applier on all.
- **D-261222-187** Change format 72, room format unchanged. Rejected: no op step, a room step.
- **D-261222-188 (revised r1)** A group save names its acting creature, stored as sent, or the ask's caster. Rejected: `source.except`, naming the spell or trap, the resolved holder.
- **D-261222-189 (revised r4)** The roller is recorded when the lines read hold an open roll naming no creature, and read only when no creature is left in the reader's view. Rejected: requiring no creature roll in the lines read.
- **D-261222-190 (revised r3)** A gone line or one the citer cannot read records nothing, and the change applies. A roll of several creatures records them all. Rejected: refusing the HP change, the applier form for a mixed roll.
- **D-261222-191** Import keeps sources, remapped. Rejected: dropping them.
- **D-261222-192** The secret placeholder keeps the roller's name, and a run reads as one line. Rejected: "The DM rolled in secret."
- **D-261222-193** No "From" picker and no guess from the current turn. Rejected: guessing, a picker.
- **D-261222-194 (revised r1)** A character recorded without a token reaches its owners or readers who see one of its tokens, checked by the server and when drawn. Rejected: naming every character, a server check alone.
- **D-261222-195** Two lanes. Rejected: one L lane, three.
- **D-261222-196** No HP toast. Rejected: an own-HP toast.
- **D-261222-197 (revised r3)** No special words for a roll for the line's own creature. Rejected: "their own roll".
- **D-261222-198** No DM-side mark of who read a source. Rejected: "(players read: the DM applied it)".
- **D-261222-199 (revised r3)** No uniqueness test: every creature whose roll the applier read is recorded. Rejected: naming only a batch's single creature, the first roll's creature.
- **D-261222-260** `source.rolled`, reaching a player only with a creature or the roller. Rejected: no mark, the mark alone.
- **D-261222-261 (revised r7)** `sourceViewsBytes` (indices, keys at the roster's widest id) in the `parts` width and `sourceBytes(members)` (D-273) for `data.source`, both on every HP line carrying a source and in `keptForPlayers`. At 50 members the DM's add line through `farByteLine` is 5.25 MiB (36-character ids). Rejected: no reserve, a reserve sized by the line's recorded creatures, refs at 18-character ids, a shared cap to shrink it.
- **D-261222-262 (revised r2)** Cached lines re-check named creatures when drawn on a player's device: a token only while in view, never through `known`, a character as S3. Rejected: a character check alone, refetching pages, leaving pages as loaded.
- **D-261222-263 (revised r2)** The citation is read at the op's version, and every later rule that changes how a player sees a dice line is gated on op version. Rejected: today's projection for every version.
- **D-261222-264 (revised r2)** Replaced by D-261222-308 (docs/design/design-v1-roll-clarity.md). Batch 6: `ac` as a line part behind a SNAPSHOT_VERSION step, and "The DM decides if it hits." on every attack roll a player reads without a verdict. Rejected: the words only where an AC is hidden, the part without a room step, `ac` to every reader.
- **D-261222-265** An edited amount cites nothing, since the field drops the chip on any edit. Rejected: citing while filled.
- **D-261222-266 (revised r3)** Replaced by D-261222-269.
- **D-261222-267 (revised r4)** A player's names are the first two recorded creatures in their sight when the change was made, each kept while still in sight, with no count and no later creature taking a dropped one's place. Rejected: a count, promotion after sight loss (another player's entry would decide what is left), every name.
- **D-261222-268** Withdrawn (revised r4). The HP line's audience is never the source's.
- **D-261222-269** A custom area's fallback fill carries its caster as `fill.origin`, read only for the HP line's source. Rejected: `caster` (changes the roll's secrecy and its label's audience), reading the template at Apply.
- **D-261222-270** Clock lines from ops at 72 use the new date words, and older ops replay unchanged (3.8).
- **D-261222-271 (revised r5)** `parts.source` is a map by reader of indices into the stored creatures: `""` for ANY_PLAYER, which later joiners read, and an entry for each player whose view differs from it. Rejected: full refs in every entry (2 MiB or more at 50 members), a reader list per creature.
- **D-261222-272 (revised r6)** The stored `source` is the DM's view: its first two creatures, `rolled`, `roller` and `more`. Every reader's own two are merged in after it, by index and in batch order. Rejected: `dmView` (lost `rolled` when the players' view held none).
- **D-261222-273 (revised r6)** `data.source` counts at one width from the roster, `sourceBytes(members)`, wherever the copy holds a source. Rejected: registering each private field apart (more registry entries for the same bound), counting the copy's bytes (a sole sight lender's fall left the stored creature stepped).
- **D-261222-274 (revised r6)** No shared cap: the stored creatures are the DM's pair and every reader's own two, at most `2 × (members + 1) + 2`. No reader's names are cut by another reader's sight or by the DM's pair. Rejected: six refs (a creature hidden from every player, or another player's sight, changed a player's words), a cap with the DM's pair counted apart (another player's sight still cut names).
- **D-261222-276 (revised r7)** A member's removal from 72 drops their entry and the refs only it used from kept shared lines, an import does the same for members it does not carry over, and `sourceNormalize` repairs what an older build's removals left (D-277). Rejected: a bound at the most members the room ever had (a new room field, a larger reserve forever), letting old lines run past the bound (their excess would land in the stepped part).
- **D-261222-277** No snapshot step for sources. The newer build normalizes kept source records when a room loads, after each replayed op stored before 72 and at the end, and import validates structure, prunes, then checks the roster bound. Rejected: SNAPSHOT_VERSION 54 (no rollback to v0.6.7 after batch 5), trusting older writers to keep the bound.
- **D-261222-275** Refs count at `ID_BYTES`, and a creature whose id is wider is not recorded. Member ids count at `ID_BYTES` (they are minted as 36-character UUIDs). Rejected: `ID_MOST` (386 bytes a ref, more than the room line at 50 members), counting a wider id's excess on the stepped side.

## 11. Check hardest

1. S6 and S7 with D-271: each player's words come from their own entry, the `""` entry or the stored first two in the order 3.4 gives, and the reach is chosen before `source` is read.
2. D-273 with D-275: every byte of a stored `source` and its `parts.source` is inside `sourceBytes` and `sourceViewsBytes`, on both paths, the sole-sight-lender case included.
3. D-274 (revised r6) with D-276: the stored set holds every reader's own two on every path, removal and import keep the bound, and the twins cover hidden contributors before and inside the DM's pair.
4. The `keptForPlayers` growth in 3.7 (DM's add line 5.25 MiB at 50 members) is worth it, or one of the two reserve levers should be taken now.
5. D-277: `sourceNormalize` runs on every load path before a reserve is counted, and import's order holds for an older build's export.
6. `dependents` and the drawing check together cover every ref a player's view can hold.
7. D-261222-272: the DM's stored view keeps `rolled` and `more` through settling, export and import.
8. D-261222-269: the fallback fill's `origin` never reaches `damageTo`.

## 12. Preview shots

Screenshots: the `fresh-eyes-fight` folder, kept outside the repository, from the draft 1 prototype (same scene, dice differ per run). They show draft 1's "from Skeleton 2". Draft 8 reads "from a roll for Skeleton 2", 11 characters longer, and wraps the same way.
- 1, 2: Morgan's phone Log before and after. After names Skeleton 2, says the DM applied the hidden Shadow's hit and healed by hand, and says the skeleton took Morgan's roll.
- 3, 4: the DM's computer Log before and after. After names every source, the Shadow too.
- 5, 6: Morgan's phone at 200% before and after. After lines wrap to three rows, whole.

## As built

src-data:

- **Where the rules live.** shared/project.ts holds them: `sourceView`, `sourceInSight`, `settleSource`, `dmSource`, `sourceCandidates`, `citedSource` (what 3.3's citation records), `recordableRef` (an origin's test), `sourcePruned` (one line without some readers' views) and `sourceNormalize`. The member's removal, the load and the import all prune through `sourcePruned`. shared/reducer/actors.ts `hpSourceOf` puts the parts together. The ref type is `SourceRef`, `SOURCE_REFS(members)` is the function `sourceRefs(members)`, and `ID_BYTES` moved from sizeGuard.ts to shared/limits.ts.
- **No `projectLogEntryAt`.** `citedSource` reads a player's lines through one projection context at the op's version (`ctxForOp`), and its comment holds the gating rule 3.4 asked for there (D-261222-663).
- **Settling.** `data` rides every reach, not the shared one alone: a DM line, a party line's own among them, holds the DM's view, never the full recorded list (D-261222-660). The context flag `settling` marks the reads that see the full list.
- **A device's prediction.** A player's device replays its own op on its copy, where another player's character has no `ownerIds`. `sourceInSight` reads a missing list as none. Without that the replay threw and the change waited for the server.
- **Loads.** `sourceNormalize` runs at the three places of 3.6. The last is redundant today, so its mutant survives (D-261222-662).
- **Import.** `assertSourcesWithinRoster` (importRoom.ts) is the last step, on the room as stored, and also refuses a view of anyone not on the roster. stateSchema.ts refuses `parts.source` on a line without a source.
- **Limits tests** follow the larger kept bytes (D-261222-661): limits.dm.test.ts LP43-LIMITS-2, actor.limits.test.ts's 48 players and limits.bounds.test.ts's floor runs. 3.7's table is held in shared/limits.bytes.test.ts. The update note gives a room of six: 2.75 MiB kept and 7.75 MiB for the DM. With 50 members and a setting on it is 5.5 and 5 MiB.
- **Tests moved.** `dependents` cases are in project.source.test.ts, and fanout.keys.test.ts runs one live on real sockets' frames. The fixtures are in shared/sourceTestutil.ts (new). Existing expectations changed beyond section 8's list: useStamp.replay.test.ts (compared at format 71), project.clip.test.ts (the names the reducer may take from project.ts), limits.bytes.test.ts and one stored date in e2e/clock.e2e.ts.
- **Clock.** `lineDate`'s `apart` is a required argument, so no caller can miss the gate. shared/reducer.ts passes `clockCorrection` the op's version.
- **Outside the file list:** shared/reducer.ts (that call), client/features/clock/words.ts (a comment), docs/design/design-v1-player-limits.md (the kept bytes at 72).

src-words:

- **FIGHT-OPUS-08.** The Announcements contract's A12 said FE-01 adds a log type. It now says the source rides the `hp` line.
- **Who reads.** `LogNames.viewer` is set on devices (client/features/log/names.ts, from the store's own `you`, which in "view as a player" is the previewed player) and in the server's export (`viewNames`, server/rooms/logHistory.ts), so both read a source by the same rule. Without one, `describeEvent`'s role argument decides who reads `more`.
- **The name of a character** (D-261222-751). Its owners and the DM read the character's name. Any other player reads the name its token shows them, so a disguise holds whether a roll or a group save cites the token or the character. With several of its tokens in view, the first by id names it, the order a snapshot sends, so a device, its reload and an export agree.
- **One name a creature.** Two refs that stand for one character's HP, such as two of its tokens, read as one name, as a trap line's do. The DM's stored two and `more` count by the same rule (`creatureKey`), so four tokens of Thistle's roll read "a roll for Thistle" with no count. A player's own first two are refs in their sight, as recorded, so two tokens of one character take both places.
- **Forms no line reaches today.** A group save has no Critical Hit and no healing. Were one written, the first would read "from Young Red Dragon's Critical Hit" and the second in the applier form.
- **A dropped name of the DM's pair** (a deleted creature) is not replaced by a later stored ref, which `more` already counts. With both gone the line reads in the roller or applier form, never as a bare count.
- **`roll`** is the last argument of `hpOps` and `sendHpEntry`. Temporary HP and Set drop it in `hpOps`.
- **AreaSaveStart.** The whole start input is built by the exported `areaSaveInput`, the fallback fill included.
- **Saved drafts.** The strict `fill` schema takes `origin`. An older build that reads such a draft drops the draft, which is kept on the device only.
- **Another player's character names no owners** on a player's device, since their copy leaves `ownerIds` out. The drawing check reads that as not owned, so such a character is named only through a token in view. The projection's own check does the same.
- **An edited amount** (D-261222-265) is checked in e2e `src-6`, where the field itself is edited. apply.test.ts checks that an entry sent with no chip cites nothing.

## Appendix. Prototype and measurements

A throwaway prototype on 8f2aff5f added draft 1's `source`, `actor.hp.roll`, its citation rule, the projection allowlist, `partsOf`, `withinParts` and its sentences, then ran a two-browser script: DM computer 1280x800, Morgan's phone 390x844 at 100% and 200%.
- Morgan's copy of the hidden Shadow's hit: `source: {by, dm: true}`.
- After revealing the Shadow, Morgan's line stayed unnamed (write time). After hiding Skeleton 2, Morgan's line kept the name until `dependents` listed source tokens. With it, the line came back as `{by, dm: true}` live (read time).
- The applied creatureless roll gave Morgan `source: {by, dm: true, roller}`, read "Skeleton 2 takes damage from Morgan's roll (Bloodied)."
- Bytes: the widest sourced HP copy (an 18-digit id, `seen`, `crit`, 100000s, "Bloodied", and a source with `by`, `dm`, `rolled` and two `characterId` refs) is under 491 bytes, inside `EXACT_WIDTH.line` 640.
- Kept bytes (draft 7, add line in draft 8): a script on 8f2aff5f recomputes `keptForPlayers` by its formula (it matches the function to the byte) for 7 and 50 members of 36- and 64-character ids. Per kept line it adds `sourceBytes` (two member ids, `2 × (members + 1) + 2` `characterId` refs at 64 characters and `more` 999: 1702 B at 7 members, 8840 B at 50) and `sourceViewsBytes` (an entry of two indices at their widest for every member and `""`: 351 B and 2474 B at 36 characters, 547 B and 3874 B at 64). It then reads the DM's add line through `farByteLine` (draft 8). Results are in 3.7's table. With refs as strings with a kind mark the 50-member add line is 5.5 MiB. With the full source reserved on the newest 100 kept sourced lines it is 6.5 MiB.
