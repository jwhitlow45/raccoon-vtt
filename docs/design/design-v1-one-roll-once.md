# raccoon-vtt: a press that names what it was pressed on (change format 79)

Status: built (see As built, lanes A to D). From draft 6, with the corrections of its last review round in 1.2 and 8. Code is cited from main at `95db7bb7`. Change format 78 becomes 79, room format 55 stays.

## 0. Today and the answer in short

**Today** a press changes the room as it is when the press arrives. That can be another room than the one the person looked at, by the trip to the server or by hours: a device with no connection keeps its presses for up to 12 hours (shared/pendingOps.ts). Probes on the pure functions of format 78 (Appendix B) show what follows:

- One open roll of 4 by the DM, applied by Morgan's player and by the DM, takes Morgan from 24 to 16.
- A Show players that lost its race still lifts the blackout, on the map as another DM has changed it.

**The answer.**

- An HP line keeps which roll it came from. The room refuses a second landing of a roll on a creature that the sender was not told of (section 1).
- Five presses name what they were pressed on: Move players, End the fight, Stop the clock, Delete scene and Reveal to players (section 2).
- The calendar's Save keeps both versions (3), and the sheet's Save merges the D&D Beyond record (4).
- Two rules in the reducer change for new ops (5).
- A damage roll names the attack whose critical hit it spends, and each is spent once (14).

All checks run where ops arrive, never on replay. An op without the new fields lands as it does today.

## 1. One roll lands once on a creature

### 1.1 What is stored

The `hp` event gets `batch?: string`, the same 16 characters its roll's dice line has. It stands beside `undone`. `actor.hp` and `actor.outcome` write it from format 79 for damage and healing that name a `roll` the sender reads, whoever rolled it and whichever page sent it. An old page's hit is linked too, since old pages send `roll` already.

### 1.2 Who gets the link

The DM always. A player gets `batch` on an HP line **while they read, in their live log, a die of that roll by someone the line names to them.** The line's `source` names the creatures or the roller it came from, and a player reads a creature there only if it was in their sight as the change was made and is now (docs/design/design-v1-damage-source.md S3). A bare "rolled in secret" line has no die.

- **A creature's die** counts when the line names that creature, both as the reader sees tokens and characters now, by the function of 1.3. A save names Thistle's token where her player's die names the character.
- **A die without a creature** counts when the roller the line names rolled it. For a group save whose acting creature the line names to them, the one who applied it (`source.by`) counts as the roller, since the save's own panel rolls its damage without a creature.
- **What it tells.** The link adds which of the rolls they read was used, and where it is missing, that no roll matched by these two rules, which is not that no roll they read was used: the player's own secret roll that names no creature is unlinked whoever applies it first. Both are accepted (D-261231-841).
- **Nothing is stored about the reader.** The link is worked out from their own view of the two lines each time they are sent. A party line's copy, which is stored as its reader's view, always keeps `batch`, and the projection leaves it out while the link does not hold. So two rooms that a player holds alike, and whose hit came from the same roll, give the same link.
- **A hit that names nobody reads as one typed by hand** (S4), and has no link. That covers an attacker hidden then or now, whoever joins after the attacker hid, and a roll with a hidden creature's die, which reads like one without.
- **Why no list of the dice each player read then.** It was the other way to mend ASTRA-34. Say three attackers roll, and the third is shown, hits with the others and hides inside one batch. The first two hide later and the third shows. The line names nobody now. A list would give the link there, and not where the third was hidden all along, though the player's two views are the same (Appendix B).
- **What stays unlinked,** and lands as today: a player's own secret roll that names no creature, when the DM applies it first, and a group save whose acting creature is hidden or none, such as a trap's.

**The HP line is sent again when its roll's line enters or leaves a live log.** `keysToProject` (shared/project.ts), which both servers' fan-outs read, adds, from the state before and after, the HP lines with the batch of every dice line among their keys, whether it was touched, dropped, named by `dependents` or passed by a live log's start (`linesPastStart`), before unchanged projections are left out. A creature that shows or hides is not enough: of two tokens of Thistle, a die can name the one and the HP line the other, and the first one's disguise then goes on and off. So an open page and a reloaded one agree.

An older build gives players no `batch`, since it copies an HP line field by field (shared/project.ts:4866).

### 1.3 One question for the page and the room

`landings(view, batch)` in shared/landings.ts gives the HP lines with that batch in a log **as its viewer holds it**: each one's id and its creature, without take-backs and without lines marked `undone`. The page asks it of its confirmed log. The room asks it of the live log that the sender holds, by the projection. So rooms that read alike to a player answer alike. Appendix B has the model that shows it, and shows the earlier drafts failing it.

- **Undo** and Redo mark the lines, as since format 77. The DM's copy says `undone`, so for a DM an undone hit is free again. A player is not told of that mark, so for a player it still counts, and the go-ahead lands it.
- **Two tokens of one character.** The creature is the one the line names to its reader. Where it names a token alone, it is what that token is **for the viewer now**: its character once their copy of the token says so, else the token. So a hit on the cloaked figure still counts when the disguise comes off, and a disguise that stands stays apart. One function does this for the pressed token and for the landings, on the page and in the room. The DM meets one creature. A player meets the cloaked figure and Thistle as two, and nothing tells them otherwise.
- **The log's rings** leave no gap. Every ring that drops a line also moves the start of its readers' live logs past it (`liveStart`), and the roll is older than its landings. So whoever still holds the roll holds all it did that they may read. Probes across full rings found no exception.
- **A split roll** can be applied between its parts and then lose its first part and that hit from the log. So the op names the roll's first line in the sender's log, and if that line says it is a later part (`part`), the roll is too old. Only the DM and the roller are told `part`. Judged by the stored one, a player who reads only the second part, because a hidden creature rolled the first, would hear "too old" of a fresh roll.

### 1.4 The check

`actor.hp` and `actor.outcome` get `landed?: string[]`, only together with `roll`. It holds the landings of this roll that the sender **was told of**, empty on a first press. At most 400, which is every shared and DM line a live log can hold (6.4 KB).

1. **The roll** must be in the sender's live log with a die they read, its first line first (1.3). If not, the answer is "too old to check", the same for a roll that is gone and one they never could read.
2. **`actor.hp`** is refused when the creature, as the sender sees the token they pressed, has a landing that is not in `landed`. This runs with the permissions, before `#hitAlready` and before the reducer, for a DM and a player alike. So a life underneath, a shared character or any other thing the sender does not see cannot change the answer.
3. **`actor.outcome`**, the DM's alone, is judged after it is worked out and before it counts (beside the walk's judge, server/rooms/actor.ts:3514): each creature it wrote an HP line with this batch on. So a save passed for nothing does not count, and a hit that defenses take to 0 does. The landings are those of the sender's live log **before** the op, since a big save can itself push the roll and an earlier hit out of a full log. One refused creature refuses the whole.

That covers the first press, two devices that confirm the same words at once (the second is refused), a second hit on purpose, and a creature outside the warning.

**Every player's press with `landed` closes the open batch before it is judged** (`#commitNow`, with the command marked `requeued` meanwhile, so that a fault in the close is not blamed on the press). A batch holds 20 ms of commands. Without this a player could be refused for a hit that was hidden again before it reached them, and closing only when such a hit is there would itself show it. The price is one more frame for that press.

### 1.5 The pages

One selector over `landings` decides for the chips, the toasts, the HP entries, their "Use" offers and the group save, for a DM and a player alike. `RollApplied.applied` and `news`, the outcomes in groupSave/landings.ts with `followOutcomes`, and the applied set in hpChips.ts go. The page keeps only what the log cannot tell it: which press is on its way, which answer was lost, what was taken without a line, and the words on screen.

- **A chip** is checked while its creature has a landing, or while the page remembers that a press was taken and left no line of that roll on it, undone ones included: a dead creature, or the second of two tokens that are one. After a DM's Undo it is free on every DM device. That reverses D-261106-228.
- **An entry** sends nothing to a creature with a landing and names it. The next Apply is the go-ahead and sends exactly the ids those words spoke of. While a press to a creature is on its way, no second one goes to it. Today a go-ahead can, and its page could not name the first.
- **The field empties** at the press, so the next amount is never typed onto the last one, and Apply is busy until the answers are in. Where any creature took the amount the words name who was left out. Where none did, the number is back.
- **A lost answer** is settled by the log after the reconnect, where it shows the landing. Where it shows none, the next press warns first, as today ("This may have happened to Goblin 2. Check Chat, then press again."), since a hit can land without a link.
- **Too old** sends nothing, then or later (D-270101-039). The entry empties and says whom it left out and how to apply it: with those creatures selected alone, by typing the amount with its damage types, which is a press of its own that nothing checks. The group save sends nothing either, and goes once the amount is typed in its Damage field, which names no roll.
- **A reloaded turn card** offers its chips again (`cardOffersApplyTo` goes), since the log tells what landed. No surface offers chips or Use for a roll whose first line says it is a later part.

### 1.6 The group save

The outcome gets `roll` and `landed`. In a save that names a roll every row that deals damage is linked, a typed amount too, as today's page counts them. Linking the rolled rows alone would show a player which amount the DM typed. A typed Damage field names no roll. The batch goes to the HP lines by itself and not through `actor.hp`'s `roll`, which would change their source. `worstCase` counts the new fields, and of `landed` the landings its rows have now.

**It closes its requests itself.** `apply` closes them in an op of its own first today (groupSave/chain.ts:710), so a refusal would leave closed requests and no outcome. The outcome gets `closes?: string[]`, at most 20 request ids, and the reducer takes them off in the same op by `writeBookkeeping`, so its Undo does not open them again, as today. A refused outcome closes nothing, and nothing waits for an answer, so a reload loses nothing. The page reads from the room whether a request is open. It no longer marks it closed at the press or in a restored draft (reopen.ts:85). `syncRequests` passes over every request of a page that is applying or applied, by the phase alone, so a late answer cannot change a page whose plan is sent.

**A refusal names whom it met.** It carries the landings' ids in the `ids` a refusal already has, one for each creature, at most 100. The page names those creatures and asks. Today the ids stop in the store, so `OpRefusal` takes them along. A refusal repeated from a receipt has none, and then it names every creature of the save with a landing. After a refusal the next Apply goes out under a new `plan`, as today.

## 2. Five presses name what they were pressed on

### 2.1 The rule

A press names it when it ends a thing it does not name, or shows players something that can have changed. Everything else names its thing by id, or sets one value whose newest version wins (Appendix A).

| Press | Carries | Compared with |
|---|---|---|
| Move players, Show players (`room.setPlayerScene`) | `expect`, one hash | where the players are, the blackout, and fog and party vision on the map they go to |
| End the fight (`encounter.end`) | `expect`, one hash | `Encounter.startSeq`, null for a fight from before it had one |
| Delete scene (`scene.delete`) | `expect`, one hash | the ids of the floors that go, sorted |
| Reveal to players (`fog.publish`) | `expect`, one hash | the draft's edits without their ids |
| Stop the clock (`clock.stop`) | `expect`, one hash | the clock's id |

`pressValue(room, op)` in shared/presses.ts gives the value on both sides, and one sentence belongs to each press. The page hashes what its button or question was last **drawn** with, by a hook that hashes in its selector. The draft's hash is kept by the draft object, so a token drag costs nothing. The page's unanswered ops are in its view and the room applies them in order. If an earlier one is refused, the press after it is refused too, which is right. End the fight already waits while a Start is on its way (`holdsTurn`).

### 2.2 The move and its lift

Show players is a move and then a lift, two ops in one undo group. A group joins undo steps and nothing more, in imports too: a refused part does not stop the next. So the move gets `lift?: true`, and the reducer writes the scene and the end of the blackout in one write, one step in Play history. The menu's `revealingTo` reads the pending move. `whilePlayersOn` stays in the schema for old pages and stored ops.

The scene's sound goes out once the answer says that the move changed something (`changed` in its details). A move that found the players there already sends none, so it cannot replace music another DM picked since. A Show whose answer was lost counts as done only where the players are on the map and the blackout is off.

### 2.3 The answer

- **The result stands already:** taken with nothing to do (`#takeIdle`). No fight, no clock, no scene, or the players are there and, for a lift, see it. So the same press from two devices gives no error. Reveal is left as it is: with no draft it says "Nothing to publish.", since the room cannot tell a shown draft from a discarded one.
- **Something else stands there:** refused with its sentence, after the role's own checks. Nothing is applied, and no undo step is made. All five are the DM's alone, so a player learns nothing.

## 3. The calendar

`EDIT_PARTS` gains `"clock.update": ["calendar"]`, and the Calendar dialog saves through `useEditorSave` like the encounter and the playlist editor. So it stays open until the answer, a clash shows both calendars, and a save without an answer waits in Unsaved writing, after a reload too.

- **It names its clock.** `clock.update` gets `clock?: id`, the clock the dialog was opened on, for a save of the date alone too. Another clock, or none, means the thing is gone, as for every kept edit, and what was typed stays there to be copied.
- **The date is a part of its own,** `{ at, claim }`, so a save of the date alone is a save like any other, kept and sent again with its `claim`. It is compared by the calendar it was typed in (`expect.calendar`, also where the op sends no calendar, which a DM's op may do as a journal page's does) and never by the time, which every round of a fight moves. Where the calendar changed meanwhile it asks, with **Save yours** and **Discard yours**, and with **Use the room's** it goes.
- **Two calendars are never joined,** since a renamed month and a new one look alike. The one picked replaces the other.

## 4. The D&D Beyond record

The sheet's Save sends the record of its own read whole, and a re-sync the DM made since is lost. `expect.ddbSync` exists, so this needs no format step.

**Where the room's record is still the one the sheet was opened with, the reviewed record is saved as it is,** a new D&D Beyond character included. Only a change made meanwhile is merged, by `recordOver(opened, draft, mine, theirs)` in shared/rules/pcSync.ts:

- **Which character it is of** (`from`): if one side changed it, that side's record stands whole. If both did, the Save's does.
- **Else entry by entry:** each ability, skill, save and adjustment, each other field, each roll, each class resource and each marker. Where one side changed an entry since the sheet was opened, that side's stands. A change of the record alone counts, such as a value left unticked. Where both did, the Save's stands if the Save changes that value on the sheet, by the same test as its patch (`mergeKeys`, `mergeSaves`, `mergeRolls`), and the room's if not.

A merged record that does not fit (`recordFits`) leaves the room's. Where the block was removed meanwhile, the Save sends its whole draft and its own record, since today it would send only what was changed. It expects the record it merged with, and merges again when that changes on the way.

## 5. Two rules in the reducer

Three gates read `opVersion`, each with its own predicate in shared/migrate.ts: the batch on an HP line (1.1, `roll` is on stored ops since 72), and these two.

### 5.1 A maximum of 0 is no wound

Setting a creature's maximum to 0 counts as reaching 0 HP today: it falls Unconscious or dies, with a line in the Log, and a player's damage can kill it where nobody sees it. From 79 `applyHpSet` with a new maximum of 0 sets HP to 0 and leaves life, conditions and concentration alone. `applyDamage` at 0 of 0 writes its line and changes no life, for a creature an older op left dying underneath. Tokens and characters run through the same functions.

### 5.2 Hidden by hand stays hidden

The setting says "They stop being hidden at their first turn", and the code shows a hidden row at every turn. The row knows that its first turn began (`hadTurn`), and Previous takes that back. From 79 a row is revealed when its first turn begins, and only then. That holds for **every way a turn begins**. Today a turn passed on by a removal sets `hadTurn` and shows nobody, so that row would stay hidden for the whole fight. The reveal moves out of `encounterNext` into one function that `removeEntries` calls too, and the removal's Undo takes it back. A turn sets `hadTurn` while the setting is off too, so a creature that had one then stays hidden once it is on (D-270101-027). No words change.

## 6. UI and UX: the words

No new control, panel or setting. The words show where that control's refusals show today. None of these presses saves anything, so their toast drops "Not saved." (`refusalText`).

| Where | Words |
|---|---|
| A second landing, from the room | This roll was already applied there, so nothing changed. |
| A checked chip, and a chip or toast refused so | Already applied to Goblin 2. Type the amount in its HP entry to apply it again. (as today) |
| HP entry, nothing sent or refused so | Already applied to Goblin 2. Press Apply again to send it anyway. (as today) |
| Group save | Already applied to Goblin 1. Press Apply again to send it anyway, or Skip Goblin 1. (as today) |
| A roll too old, from the room and on a chip | That roll is too old to check, so nothing changed. Type the amount to apply it. |
| The same in an entry, for all of its creatures | That roll is too old to check, so nothing changed. To apply it, type 6 Fire. |
| The same for some of them | That roll is too old to check, so nothing changed for Goblin 2. To apply it, select Goblin 2 alone and type 6 Fire. |
| The same in a group save | That roll is too old to check, so nothing changed. To apply it, type the amount in Damage. Skip anyone it already hit. |
| Move players, Show players | The players or that map changed as you pressed. Nobody was moved. |
| End the fight | That fight is over and another one has started. Nothing was ended. |
| Stop the clock | That clock was stopped and another one is running. Nothing was stopped. |
| Delete scene | A floor was added or removed as you pressed. Nothing was deleted. |
| Reveal to players | The draft changed as you pressed. Players were shown nothing. |
| Calendar, open | The calendar has changed where you changed it. Save shows both versions to choose from. |
| Calendar, a typed date whose calendar changed | The calendar changed after you typed this date, so it can be another day now. |
| Calendar, both versions | The room's version changed too. The one you use replaces the other. |

The page knows a refusal by its sentence, as it does for saves, and puts in the names it shows itself.

- **Loading.** A chip, an entry and the Calendar's Save show busy until the answer, as today.
- **Focus and screen readers.** A refusal moves no focus. The calendar's two versions take it. A chip that another device checks is not spoken.
- **Sizes, planned.** The entry with its number back under the words of a refusal, the group save's foot and the calendar's two versions of 24 months, at 1440x900, 390x844 and 320x568, each at 100% and 130%.

## 7. Data, protocol and versions

- **OP_VERSION 79**, an identity step. New on ops: `landed` on `actor.hp`. `landed`, `roll` and `closes` on `actor.outcome`. `expect` on the five of 2.1 and `lift` on the move. `clock` and `expect.calendar` on `clock.update`. `spends` on `dice.roll`. New in the log: `batch` on an HP line and `spent` on a dice line. SNAPSHOT_VERSION stays 55, as at 76 to 78. stateSchema.ts takes both fields, and sizeGuard.ts the first, since a roller reads the other. Import keeps them, since they name no id.
- **An old page on the new server** sends none of it. Its presses land as today, on top of a new page's hit too. Its damage is linked, its group saves are not, since they name no roll, so after one of those a new page's chips stay free.
- **A new page on an older server** meets a strict schema. Damage from a roll, a critical hit's damage roll that names its attack, the five presses, and a group save that names a roll or closes requests are refused whole with the schema's raw sentence until the page reloads to that server's code. Requests and drafts stay. Its chips show no checks there.
- **Hits from before the update** have no link, and count for no one, as today. An older roll applied after it is linked like any other.

The update note, on top of "Since v0.6.7" in docs/self-hosting.md, wrapped there as its neighbors are:

> - **One roll lands once, and a press that came too late is refused**: change format 79, room format unchanged. An HP line keeps which roll it came from. A DM's device, and a player's that shows both the roll and who dealt the hit, asks before it applies the same damage or healing again. Moving the players, ending a fight, stopping the clock, deleting a scene, revealing a fog draft and saving the calendar are refused when somebody else changed the same thing first. Lowering a maximum to 0 no longer knocks a creature out, and a combatant hidden by hand after its first turn stays hidden. Back up the database just before the update, and reload DM pages first, then every other open page, since the change format rises. Until a page reloads, its presses land as they did. Damage dealt before the update shows no check on its roll, so the chips of such a roll stand there as if nothing was applied. After a clean stop an older build at the same room format opens every room this version saved, as [Going back to an older build](#going-back-to-an-older-build) says for the change format, and makes no use of the new marks. A page left open from this version is refused damage from a roll there, and the damage roll of a critical hit, until it reloads. After a crash or a forced stop, an older build serves a room with changes at format 79 after its last snapshot read-only, as it stood before the first of them. Going back then needs the backup taken just before the update. An older build refuses to import an export from this version whose Log holds damage or healing applied from a roll since the update, or a damage roll that used up a critical hit.

## 8. Edge-case matrix

U = unit tests beside the files, T = the random room, I = integration, E = browser, R = replay.

| Case | Expected | Test |
|---|---|---|
| Two DM devices press one roll's chip for one goblin | HP falls once, both chips are checked | U, E |
| The DM's open roll, applied by Morgan's player and by the DM, either first | Once. The other page's chip is checked | U, E |
| Bree rolls healing for Wren, and Wren's player and the DM apply it | Once | U |
| A roll of the Skeleton alone, and one that holds a hidden Shadow's die too | The same link and the same answers | U |
| Someone joins after the attacker hid | No link on the older hit | U |
| Someone joins while the roll and its hit are in view | The link, and their press asks | U |
| An attacker is shown, hits and hides inside one batch. One hidden as it hit shows later. A third one of three does either | No link, on an open page, a reloaded one and an older page of the Log | U, I |
| A roll with a second, hidden die, whose creature alone was in view as it hit, and then the first shows | No link, as without that die | U |
| Of two tokens of Thistle, the die names one and the hit the other, and the first one's disguise goes on and off | The hit is sent again each time, without its link and with it | U |
| 50 whispers move one player's live log past the roll and not past its hit | The hit is sent again without its link, to that player alone | I |
| The player's own secret roll without a creature, applied by the DM first | The player's press lands, as today | U |
| A scene with sight per player, or a hidden creature lent to a player | Judged by the player's own copy of the line | U, I |
| The DM used a secret roll, or hit while the creature was hidden. The player then applies theirs | Lands, as today | U |
| A hit on the cloaked figure, the player presses Thistle, or both in one entry | The same answers whether they are one or two | U, I |
| A hit on the cloaked figure, then the disguise comes off and the same token is pressed | Refused, or asks | U, I |
| A companion that is dead underneath, a stale press | Refused like a living one | U, I |
| The DM hits and hides within one batch, a player's press between | The batch goes out first, then the answer | I |
| A hit by this roll or by another, hidden, in the open batch | The same frames, numbers and order | I |
| Whole to one creature, half typed to another, an area of ten | All land | U |
| A group save: Goblin 1 was hit by a chip and now passes for nothing | Lands, no question | U, E |
| The same, and Goblin 1 takes half | The foot asks, the go-ahead lands for all | U, E |
| A go-ahead for Goblin 1 while a hit on Goblin 2 is on its way | Refused, the foot names Goblin 2 | T |
| Two devices confirm the same words at once | One lands, the other asks again | U, T |
| Undo on A, then the chip on B | Lands | T, E |
| The answer and an Undo in one message | The chip is free | U |
| A press taken without a line, on a dead creature | The chip is checked on that page | U |
| The answer is lost, and the log shows the hit. It shows none | The chip is checked. The next press warns first | U, E |
| Fire Breath rolled in the save's panel, and Fireball rolled by Thistle's player, each with its creature in view. Then Morgan's player applies it | Linked, and the press asks. With the creature hidden, or a secret roll, it lands as today | U, I |
| 200 newer lines, 12 hours offline, a split roll without its first part | "Too old to check", the same for a roll they never could read | U, I |
| A split roll whose first part a hidden creature rolled | The player's press is judged like any other | U |
| An outcome with open requests, refused, or its answer lost in a reload | They stay open. They are closed | U, E |
| One immune row, one passed save, one typed row, all hit before | Live, the refusal names the immune and the typed one. From the receipt, the page names all three, every creature of the save with a landing | U |
| A group save that pushes the roll and an earlier hit out of a full log. A request answered while it is on its way | Refused like any other. The sent plan stays | U, I |
| The same press from two devices, for each of the five | No error. Reveal: "Nothing to publish." | U, E |
| Show B while another DM moved the players to B and changed its fog | Refused, the screens stay black. The next press shows the map as it is now | U, E |
| A move that is refused, or finds the players there, to a map with its own sound | No sound | U, E |
| End pressed for a fight that was ended and replaced, a fight without `startSeq` | Refused. The old fight ends | U |
| A floor is added as Delete scene goes out, one more edit as Reveal does | Refused, nothing is gone or shown | U, E |
| Two DMs save the calendar. The clock is stopped and started again | Both versions. Gone, kept to copy | U, E |
| Only the date was changed, in a running fight. In a calendar that changed | Saved. It asks | U |
| The player changes Strength, the DM's re-sync brought Dexterity. The player links another character | The player's read for Strength, the DM's for Dexterity. The new record whole | U, E |
| The DM links another character while the player's Save is on its way | The Save goes again by itself. The DM's record whole, the player's changes on the sheet | U, E |
| Both read the same other character in | Merged, and nothing of the one before counts | U |
| Both read one weapon in, and it changed in D&D Beyond between the two reads | One roll, under the stored one's id, as the later Save has it. One link | U |
| The same, and the DM picks None for a pass, or renames the roll, before the player's Save | The pick stays where the player picked none. The renamed roll stays where the sheet holds it just as it was read | U |
| The player clears the level, and the block is removed before the Save | The sheet back with no level. A level blank from the start leaves the room's | U |
| The player's read changed the record's class resources and not the list, and the DM's re-sync did since | Each entry from the side that changed it, the DM's where both did | U |
| The block was removed while the player's sheet was open | The sheet as typed, its level, and the record that describes it. An untouched sheet leaves it gone | U, E |
| The DM undid the re-sync that made the first record, and the block stays | The Save's own record whole | U |
| A maximum of 0 with "Monsters die at 0 HP" on | Alive, no line of a death | U |
| A hidden row after its first turn, after a removal, after Previous | Stays hidden. Is shown. Is shown again at its first turn | U, E |
| Ops of format 78 with each of these, and 78 and 79 in one tail | Byte for byte as the old build made them | R |
| View as, the table display, an export, older pages of the Log | A `batch` only where that reader has it | U, I |

## 9. Tests

- **Replay fixture first,** written by the build at 78 as hpSource.replay.test.ts does it: HP with `roll`, group saves, maxima of 0, rows hidden again, removals, Undo and Redo, each op's state and log. Each of the three gates has a row that differs at 79.
- **The paired rooms** of probe2.ts as a test. Rooms are grouped by what the player holds **without** the new field, and by which roll they read each hit came from. In a group the new views are alike and every press hears the same. The named pairs are in it: the hidden die, the companion, the two disguises, the joiner, the attacker shown inside one batch, the one hidden as it hit, the hidden first part, and the frames of an open batch. Each older rule, put back, must turn it red. What the room sends, step by step, must equal what it would send afresh.
- **The random search** of random.ts as a test, with a fixed seed: dice with a creature and without, shows, hides, disguises, and an HP change or a group save at random inside three batches, each room against the same view in another, for a page that got every batch, one opened now and someone who joined.
- **Random room,** 300 seeds, two DM devices, a player, an old page: presses, go-aheads, group saves, Undo, Redo, lost answers, reconnects, reloads, hiding, full rings. What holds: no press lands beside a landing its sender could see and was not told of, old pages aside. Every page's chips are `landings` of its log and what it took without a line. A refusal changes no byte, no history and no request. Nobody gets a `batch` of a roll they read no die of.
- **The list of ops** in Appendix A is a `Record<ClientOp["t"], …>` in a test, so a new op does not compile until someone places it.
- **Mutations** that must turn a test red: each gate, whom the line names, the die now, the resend from each state, the token as it is now, `undone`, `part`, each step of 1.4 and its place before `#hitAlready`, closing the batch, `writeBookkeeping`, each press's value, each branch of `recordOver`, the reveal in `removeEntries`.
- **Browser:** combat, groupsave, clock, losttext, fe-scenes, floors-menus, vision, pcstats and `reach`. The second DM page's op is held at its socket and let go after the first, as vision.e2e.ts:399 does it.

## 10. Build plan

Start after area-group-saves and turn-and-hp are in, which work in the same files. A goes first, then B, C and D beside each other, each with its own sections of FEATURES.md.

**Lane A, the room.** shared/landings.ts and presses.ts (new), protocol.ts, permissions.ts, edits.ts, editParts.ts, limits.ts, migrate.ts, model.ts, project.ts, reducer/actors.ts, outcome.ts, rolls.ts, room.ts, encounter.ts, rules/hp.ts, server/rooms/actor.ts, fanout.ts, stateSchema.ts, sizeGuard.ts, client/dev/localServer.ts, client/state/types.ts and store.ts (the refusal's ids), docs/self-hosting.md.

1. `test(replay): a room's ops at change format 78 keep their bytes`
2. `feat(hp): an hp line keeps its roll for those who read both, change format 79`
3. `feat(hp): the room refuses a second landing its sender was not told of`
4. `feat(rolls): a group save's outcome closes its own requests`
5. `feat(protocol): five presses name what they were pressed on, and a move lifts the blackout itself`
6. `fix(hp): a maximum of 0 no longer knocks a creature out`
7. `fix(encounter): a hidden row shows at its first turn, however that turn begins, and at no other`

**Lane B, damage on the pages.** client/features/dice: apply.ts, ApplyTo.tsx, hpChips.ts, options.ts, RollOptions.tsx, useReceipt.ts, groupSave/landings.ts, start.ts, chain.ts, plan.ts, outcome.ts, reopen.ts, GroupSave.tsx. tokens: groupHp.ts, hpDraft.ts, HpSection.tsx. FEATURES.md 1585 and 1726 to 1737, docs/dm-guide.md 1310 and 1312.

1. `refactor(dice): chips, toasts, hp entries and group saves read one list of landings from the log`
2. `feat(dice): a second landing asks first, whichever device made the first`
3. `fix(dice): a refused group save keeps its requests open and names whom it met`

**Lane C, the DM's presses.** state/press.ts (new), state/store.ts (`refusalText`, `changed`), TrackerPanel.tsx, clock/TimePanel.tsx, CalendarDialog.tsx, edits/parts.ts, kept.ts, scenes/SceneDelete.tsx, movePlayers.ts, ChipMenus.tsx, chipMenus.ts, fog/Options.tsx.

1. `feat(scenes): moving, ending, deleting and revealing name what they were pressed on`
2. `feat(clock): a calendar someone else changed shows both versions before it is saved`

**Lane D, the sheet's record.** shared/rules/pcSync.ts, pcstats/flow.ts, draft.ts, PcStatsEditor.tsx.

1. `fix(pcstats): a save after a re-sync merges the d&d beyond record entry by entry`

**To measure:** the check for a group save of 100 creatures on full rings (under 2 ms at the 95th percentile). A player's entry over 20 creatures, which closes 20 batches. The link for 50 members on a roll of 20 lines. The selector on a DM's phone (under 1 ms a log change). sizeGuard's exact test with `batch` on every HP line. Lines sent again with their rolls, in a busy fight. `worstCase` with the landings on its rows: 100 creatures with one condition each are 41.5 KB today, of 56. The build at `95db7bb7` opening a room this one saved.

## 11. Left out

- **A Redo beside a second landing** (D-261231-860). It takes an Undo, the same roll applied again, then something that puts the creature back to just how the Undo left it, such as a heal, and then the Redo. Anything else stops the Redo today. Both hits then stand in the Log, and Undo takes one back.
- **A split roll for the other players.** Once its first part and a hit made between the parts have left the log, a player who did not roll it is not told that a part is missing, and their press lands.
- **A hit that names nobody** to a player has no link for them (1.2), and they can apply such a roll again.
- **Map phases, Remove map image, the plain lift of the blackout** (D-261231-840): one Undo takes the first two back, and the third is as today.
- **SVT-3**, saves asked on a page opened late: the log cannot tell a save passed at format 77 from an open one.
- **WILDSHAPE-TIES:** the reducer would need the SRD table, and a later correction of it would change how stored ops replay. The rules leave such ties to the players, and the DM can drag the row. **FE13-SOL-04** stays in its list.

## 12. Decided

Guesses of draft 1 that stand: **820** (compared on arrival, never on replay), **821** (the batch on the HP line, no ledger), **824** (Undo frees the chip), **825** (a group save is refused whole), **827**, **828**, **830** (now in one hash), **832**, **833**, **834**, **836**, **838**.

Of draft 2, each with what was turned down: **843** the HP lines an op wrote say whom a group save lands on (not a rule about rows that repeats the reducer's). **846** the roll and its landings are looked up in the sender's live log (not the room's, which holds landings no page could name). **847** for a player an undone hit still counts (not free, which would tell of the Undo). **850** the move carries its lift (not a new op, nor a group that stops at a refusal, which none does). **851** a press whose result stands is taken without a word (not refused). **852** the calendar names the clock by its id (not by a hash). **856** a reloaded card offers its chips (not none). **857** where both changed an entry of the record, the value this Save changes decides (not the newer read, which would describe a value the sheet does not hold). **858** a hidden row shows at its first turn, however it begins (not in Next alone).

Two of draft 2 no longer stand. **855** kept an entry's number until the answer. The next amount typed in that gap went behind it, so 5 after 28 was 285, and a wrong number that is sent is worse than an empty field. The field empties at the press, and a press that nobody took brings its number back. **859** sent a roll too old to check as a typed amount after one more Apply. What the page knew at the first press could be wrong at the second: the roll could be there again and land as well, or a hit on its way could have been refused. D-270101-039 takes its place.

Of draft 3, where 863 takes the place of 848, 860 of 849 and 861 of 854: **863** every player's press with `landed` closes the open batch (not only where a landing is in it, which shows that one is). **865** the first line is known by the `part` its sender is told (not by the stored one, 1.3). **866** `actor.hp` is judged by its target before it is worked out, for a DM too, so a press that would do nothing still asks (not by the lines it writes). **867** a refused outcome names one landing for each creature (not all, which pass the 100 ids a refusal holds). **868** the page remembers what was taken without a line (not a free chip, which hints that two tokens are one). **869** a move that changed nothing starts no sound (not sound on every "taken"). **870** a typed date is compared by its calendar alone (not by nothing, since the same seconds are another day in another calendar). **871** whoever changed the linked character decides the whole record, and the Save where both did (not a mix of two characters). **872** the page reads from the room whether a request is open (not its own mark, which a refusal or a reload makes wrong).

Of drafts 4 and 5: **874** a landing that names a token alone is on what that token is for its viewer now (not as it was named, which frees a used chip once a disguise comes off). **876**, in place of 844, 862, 864, 873 and 875: a player gets the link while they read a die of the roll by someone the HP line names to them (not by a stored list of readers or of the dice each read then, which the third attacker breaks). **877** the HP lines of a roll are sent again when its line enters or leaves a live log (not a link that stays on open pages and is gone after a reload). **878** the random search is a test of its own (not the named pairs alone, which hold only what somebody thought of).

New in draft 6. 880 takes the place of 853:

- **D-261231-879** In a group save, a die without a creature counts for whoever applied it, while its acting creature is named to the reader. Rejected: any die without a creature, which would link a roll somebody else made.
- **D-261231-880** Every row that deals damage in a save with a roll is linked. Rejected: a mark on rolled rows, which tells a player what was typed.
- **D-261231-881** A lost answer warns before the next press unless the log shows the landing. Rejected: trusting the room's refusal, which needs a link.

New in the build, and 950 takes the place of 852 for Stop the clock:

- **D-261231-900** The move's hash holds the fog and the party vision of every floor of the scene the players go to. Rejected: those of the one floor named, since players see its open floors too.
- **D-261231-950** Stop the clock names its clock with `expect`, as the other four presses name theirs. Rejected: a field of its own with the clock's id, which is a case of its own for the page and the room.

- **D-261231-960** The page works out whom a group save hits with the room's own reducer, before it sends. Rejected: amounts above 0, which asks nothing about an immune creature and lets the room refuse it a trip later.
- **D-261231-961** The group save's question is about the page as it stood, and any change of the page ends it. Rejected: comparing everything Apply would send.
- **D-261231-962** Only an amount a roll filled in waits for its answer in the entry. Rejected: a typed one too, which the room never refuses over a hit and which would slow typing one after another.
- **D-261231-963** With the press alone still on its way the words are "Already applying to Goblin 2." and no more. Rejected: an offer to send it anyway, which does not hold then.
- **D-261231-964** A creature that left the map, or that a player lost sight of, drops out of "Applied to ...". Rejected: the name it was applied under, which the log does not hold.
- **D-261231-965** Where the entry moved on before the answer, a toast says whom the press left out. Rejected: silence.
- **D-261231-966** The frozen defenses of an applied row stay, against 1.7. The conditions it gave or skipped and its breakdown come from them, and would be wrong once the creature takes another form. Rejected: dropping them.
- **D-261231-967** After a refused go-ahead the next one covers the hits told before and the new ones. Rejected: the new ones alone, which would ask in turns for ever.
- **D-261231-968** An entry says "Nothing changed" by the room's answer to its own ops. Rejected: comparing the creature before and after, which cannot tell a player's healing from another device's damage that it made up for, and no words for players.
- **D-270101-039** A roll too old to check is not sent, with no go-ahead for it. Rejected: one more Apply that sends it as typed (859).
- **D-270101-040** A player hears that their HP change changed nothing only of a creature whose exact HP they read before the batch and after it. Their page reads that off the two copies, and no answer carries it. Rejected: an answer that tells it, also of a bar or a word, where the room between two ops of a batch shows through: 71 or 72 of 100 HP, both 70% on the bar, told apart by a heal of 1 beside a damage of 1.

- **D-261231-970** A move whose answer was lost plays the scene's sound where the players are there by then. Rejected: none, which leaves every move over a dropped connection silent.
- **D-261231-971** A reveal whose answer was lost, with the players there in the dark, says "The players are on that map and still see black." Rejected: silence, since the menu's item has gone by then.
- **D-261231-972** A Calendar dialog nobody typed in shows another DM's calendar at once. Rejected: a line that saving adds to it, which is never so for a calendar.
- **D-261231-973** A dialog with something typed stays when its clock is stopped. Rejected: going with the clock, as the other dialogs of a clock do, which loses it.
- **D-261231-974** Two versions beside each other are shorter, in every editor. Rejected: the calendar's alone.
- **D-261231-975** Remove floor names nothing. Rejected: the floor's id as a hash, which the op has already.
- **D-261231-976** "Nothing to publish." stands without "Not saved." Rejected: the usual words, as for an edit.
- **D-261231-977** A date typed with a calendar goes with it, and the two versions show it. Rejected: a question of its own, whose answer would depend on the first.

## 13. As built

The room's side (lane A), with the seams the three other lanes build on.

**For the pages**

- `shared/landings.ts`: `landings(view, batch)` and `newLandings(view, batch, landed)`, `creatureSeen(tokens, ref)`, `rollBatch(log, lineId)`, which is null where a roll is too old, and the two sentences `ALREADY_APPLIED` and `ROLL_TOO_OLD`. A landing names its creature by its entity key, `character:<id>` or `token:<id>`, as a chip, an HP entry and a save's row hold their `holder` (`hpHolder`). A view is a log and the tokens beside it, so a page hands it its confirmed room as it is.
- `shared/presses.ts`: `pressValue(room, press)`, whose value goes in `expect` on all five, and the sentences `PRESS_CHANGED`. A draft's hash is kept by the draft object.
- `shared/edits.ts` reads the calendar as a part of `clock.update`. With `clock` named, its value is gone once that clock stopped, whether or not another one runs.
- A refusal's ids reach the sender as `OpRefusal.ids` (client/state/types.ts), live and from the refusals a socket kept for its next snapshot. The room names them for a group save alone, since a page finds the landing of a single press in its log.
- **The group save's page** moved since the design. `pressed(page)` (groupSave/chain.ts) is what 1.6 calls applying or applied, and is the one test to ask by. `syncRequests` still reads the answers of its open requests then. Whatever shows a page clears `asking` in its store (groupSave/store.ts), so a refusal that brings the page back does too.
- **A damage roll and its attack** (14). `batch` joins the parts of one roll, and `roll` names a roll from an HP change, so neither can say which attack a damage roll belongs to. `spends` on `dice.roll` does, and `spent` on its line.
- The development server (client/dev/localServer.ts) judges, refuses and names as the room does, and answers each of the five presses with `ackDetails`, so a page there learns whether a move changed anything.

**Where the build chose**

- `landsOnce` runs in `canApply` (shared/permissions.ts), after the role's own checks, and `landingsMet` beside the walk's judge in `#reduce`. Both read `rollView` (shared/project.ts) and nothing else, as `spendsOnce` (14) does: the named line, its roll's hits and the tokens they name, and the damage lines that spent its critical hit, each projected for the sender. A DM's tokens are the room's, since a line about a token that plays a character always names the character to them.
- **A DM's views as the party and the TV** (docs/design/design-v1-audience-previews.md) are on no roster, and a viewer on none reads no line, so they get no roll either. A view as a player gets what that player does. Both servers' fan-outs are tested with all three.
- What a reader is told is worked out in the projection (`readsRollOf`). A copy being written always keeps its roll, and every read asks the rule.
- **The close ahead of a player's press** happens as of just before that press. A batch's close hands out a number, its clock's, so the press's own line was numbered one past the moment it is dated by, and only where something, hidden or not, was waiting in the batch. Twin rooms of which one hears nothing at all in that tick found it. The press now takes the number it takes with no batch open.
- **A player's ring of copies.** It is bounded by bytes, and a copy keeps its roll whoever is told it. Counted, those bytes would move where its reader's live log starts, so two rooms that read alike would hold different logs. `lineBytes` (shared/logRings.ts) leaves them out, as it does what a copy keeps of a concentration check.
- **The size guard** counts the roll at its width on every HP line of a player's exact part, told or not, as it counts `undone`.
- **The fan-out projects a viewer's log lines together** (`entityProjector`), so the hits of one roll read its dice once between them. Measured below.
- **The move's hash** holds the fog and the party vision of every floor of the scene the players go to (D-261231-900), since they see its open floors too.
- **The label** of a move with `lift` is the move's, and "ending the blackout" where the players were there already.
- `closes` also settles the occurrence of a request a save ends, as a close of it does. No save page has one.
- The older page's refusal of a clock that is gone keeps the reducer's words for the new check too.
- **Three rules, one version.** `keepsRoll`, `zeroMaxIsNoWound` and `revealsAtFirstTurn` in shared/migrate.ts. The reveal is `revealRow` (reducer/encounter.ts).
- `takenBackLines` (shared/logRings.ts) says which HP lines were taken back for the HP Log, the Log, the server's undo and `landings` alike. It was worked out in three places.

**Tests.** The replay fixture was written by the build at 78, before any change, with every op of it checked against that build's schema (reducer/oneRoll.replay.test.ts). The random search runs over the real projection, and each room's answers are compared too (oneRoll.random.test.ts, kit in oneRollTestutil.ts). Both fan-outs are compared with a fresh projection, batch by batch and op by op (client/dev/oneRoll.fanout.test.ts). Twin rooms run through the room's actor (server/rooms/oneRoll.twin.test.ts), random tables with pages that lag behind (server/rooms/oneRoll.random.test.ts), and the wire (server/rooms/oneRoll.itest.ts).

**Measured**, on a Mac mini with other work beside it:

| What | Took |
|---|---|
| The check of a group save of 100 creatures, its roll on 180 hits in a log of 400 lines | 0.26 ms, 0.36 ms at the 95th percentile. Its reducer takes 1.7 ms |
| The check of one press on that log | 0.35 ms, 0.5 ms at the 95th percentile |
| `landings` after a log change, on a DM's log of 400 lines | 0.04 ms |
| 9 hits of a roll of 20 lines of 20 dice, for 47 players | 5.7 ms a batch, 46 ms before their lines were projected together |
| 20 presses of a player at once | 20 frames in place of 1, and 110 ms in place of 93 ms until the last answer, on a database that answers at once |
| A busy fight of 30 hits by 12 rolls of 3 dice | 3.1 lines a batch projected again beside 14.3, and none of them sent unless its roll changed |

The build at 78 opened a room this one saved after a clean stop, gave its player no roll and went on, and served it read-only with a change at 79 after the snapshot.

**Not built here:** everything on the pages, FEATURES.md and the guide, which came with lanes B to D below.

**The sheet's record (lane D)**

`recordOver` (shared/rules/pcSync.ts) is called by `savePatch` (client/features/pcstats/draft.ts) with what `sheetRecord` (flow.ts) says the Save brings. What the build settled:

- **What a record was made from.** A read is reviewed over the sheet as it opened, but the fields beside the block and the class resources are reviewed live. So each part starts from its own record: the block's from the one the sheet opened with, the others from the one the character had at Use it (`RecordsBefore`). From the opened one alone, an AC left unticked beside the DM's newer one would come in by itself at the next re-sync (D-261231-981).
- **A value set from the Save's own read keeps that read,** also where it said what the one before did. The record then shows no change on that side, but the sheet holds what this read gave. By the rule as written the re-sync's entry would stand, and the next re-sync would call D&D Beyond's own value the player's (D-261231-982). A read whose Use it found nothing new has the record it found as its own, for the same reason.
- **Both linked the same character** since the sheet opened: the two records are of one character, so they are merged, and the entries of the one before count for nothing. The Save's stands whole only where the two differ (D-261231-980).
- **No record in the room,** with the block there or not: the Save's own goes as it is (D-261231-984).
- **A part of the base that one of the two lacks** goes by the same rule as one entry, since a part cannot say which of its values were read.
- **Markers.** Past 40 the oldest go, as in any sync. A roll that comes back with its entry leaves no marker that says it was removed.
- **One key, one link.** Entries are held by the id of a roll or class resource here, and each names one key of D&D Beyond's. Where the two sides link one key to different ids, one link stays: the Save's if it puts that one on the sheet, and the room's if not. Two rolls read in under one key are one roll already in the patch (`asLinked`, draft.ts), with the stored one's id and the Save's version (the next point says when not). Class resources go whole and expect the list they were planned from, so there only the links can meet.
- **What a person owns on a roll.** A re-sync never takes what a pass takes, and keeps a roll somebody edited. A Save does the same. What a pass takes is merged apart from the rest of its roll, for every roll both sides have (`rollOver`, draft.ts): each part is the Save's where the sheet changed it, and the room's where it did not. Where two reads became one roll and the sheet holds it just as its read gave it, one that somebody typed on meanwhile stays as it was typed: its name, bonus, dice, riders and dice at higher levels, with its own link (`asStored`). Typed on both sides, it is the Save's. Its place in the list is the room's. Once an edit on either side took the import's mark off, it stays off, whoever the parts are from, since a re-sync with no record to go by takes away or replaces every roll that bears it. One roll that both had from the start, updated here by a read and typed on there, is the Save's, as a score is.
- **A removed block** is brought back by any Save with something to send, as the sheet was typed, with its level, which one cleared here takes away. Without a read it takes the record the sheet opened with, its time included, since nothing was read since (D-261231-983).
- **What a Save expects.** The record it merged with, also where that left the room's as it is, and every part of the block it writes. Before, a flag alone, such as Alert, could land on a block removed on its way and leave an empty one with Alert in it.
- **The editor opens on a record the room had.** It now also waits for a Save of the record alone that is still on its way (open.ts).
- **A level typed after a read** is the one saved. The read's level went over it.

A number still reads as the player's in one case: a Save puts back what the record has, while another's sheet holds a newer read that leaves that field as it is. It stays until someone takes D&D Beyond's.

Tests: each rule in shared/rules/pcSync.record.test.ts. Random sheets in client/features/pcstats/record.prop.test.ts, where the record each Save leaves is worked out a second time on flat entries. In twoEditors.prop.test.ts a review calls a number the player's own only when someone typed it, now also where reads cross. The browser steps are srec-1 to srec-3 of e2e/resync.e2e.ts.

### Lane C, the DM's presses and the calendar

- **`state/press.ts`** has two hooks. `usePressExpect(press)` hashes in its selector and gives `{ expect }` or nothing, to be spread into the op. `useMoveExpect()` gives the same by scene, for a list of them, from the players' place and the scenes the control was last drawn with. `MoveRoom.pressedOn` carries it to all four ways of moving the players: the scene's menu, the notice after a new scene, the DM menu and the search.
- **Show players is one op.** `movePlayers` sends the move with `lift`, and its answer names no step any more. A lost answer that finds the players on the scene and still in the dark is `notShown`, with words of its own (D-261231-971). The words for a lift refused alone went.
- **The sound** waits for the answer. `OnAnswer` tells of an op that was taken and changed nothing by `idle` (`TakenHow`, client/state/types.ts), read from `ackDetails`. Where the answer was lost, the sound goes out if the players are there and nobody started, stopped, paused or changed the music or a background sound since the press (D-261231-970, `soundChanged` in scenes/moveSound.ts). Music that ran to its end by itself is no such change. A page closed before the answer sends none. One gap is open: music that another DM picks between the move's landing and its sound, one trip to the page and back, is replaced. Before, the sound went out right behind the move. Closing it takes a field on the move that carries the sound.
- **"Not saved." is dropped** for the five sentences, for the two of a roll's second landing, and for "Nothing to publish." (D-261231-976).
- **Remove floor** sends a `scene.delete` with no `expect`. It takes one floor by its id, and no other change can make that more (D-261231-975).
- **The calendar's edit has two parts**, `calendar` and `at`. `at` holds the moment, its claim and the calendar it was typed in, for its words alone. Both are made from the room's calendar as the dialog opened on it. `partIn` (edits/parts.ts) is the one place that joins a part with the room: a date stands in the calendar it was made from and in the one that comes with it, and the room has it once the line with its claim is in the log. A date that is the time already moves nothing and writes no line, so the room also has one while it stands at that date in that calendar. Once the clock has moved on from there, its writer is asked. A date typed again before the answer takes the place of the first.
- **Use the room's is not offered** for a calendar. It would leave nothing of the edit, as a discard does, and there is a button for that. A date shows under the calendar it was typed with, and goes the way of that one (D-261231-977).
- **The open dialog** takes another DM's calendar while nothing is typed in it (D-261231-972), which the words of section 6 do not cover.
- **With its clock stopped** the dialog used to go, with all that was typed. It is the panel's now and no clock's, so it stays, keeps what was typed as an edit the room refused, and shows it to be copied (D-261231-973). What was typed after Back to editing takes the place of the save before it. Fields that hold no whole calendar stay as they are under "This clock was stopped, so its calendar cannot be saved."
- **Two versions of one thing** are each at most a fifth of the screen high, in every editor. At 30% two calendars of 24 months pushed the buttons that choose out of sight at 1440 x 900 (D-261231-974).

**Tests.** state/press.test.ts draws each control over a room that another DM changes, heard and not heard. clock/CalendarDialog.test.ts does it for the calendar. edits/calendar.random.test.ts runs two DMs' calendars and dates through lost answers, reloads, stopped clocks and choices, with five things that always hold. In the browser np-1 to np-4 (clock), np-5 and np-6 (vision), np-7 to np-9 (fe-scenes) and np-10 (losttext) hold a second DM page's op at its socket (e2e/helpers/heldOps.ts). chips qc-3 to qc-3d and floors-menus flrm-4 are about the one op now.

### Lane B, damage on the pages

- **One selector,** client/features/dice/roomLandings.ts, over `landings`: `rollHits` (whom a roll is on, by `holder`, each with its landings), `linesOn` (every line of the roll on a creature, one taken back too) and `rollLine` (the line a press names, or none where the room could not check it). Chips, toasts, HP entries, their Use and the group save ask it of the confirmed room.
- **What the page keeps** (`RollApplied` in apply.ts) is the press on its way, whom its presses were taken for, whose answer was lost with the lines that were there then, and the row's words.
- **A go-ahead** (`Told`) is the ids its words spoke of, and the creatures named with no hit to show. The ids go out as `landed`. While a press is on its way to a creature no second one goes there, from any control.
- **An entry hears its press once** (`EntryHeard`), when every answer is in: whom it was taken for, whom it left out, and that it changed nobody. Its `waits` is that press until something is typed, picked or sent, so an older answer never speaks in a newer press's place. For a number that a roll filled in, Apply is busy until then and the press keeps the entry as it was (`held`), which comes back where nobody took it.
- **"Nothing changed"** is the room's own word. `ackDetails` says of each op of a DM whether it changed anything, and an HP change's own line in the Log no longer counts as one (`changedFor`, shared/changedFor.ts, for both servers). A player's answers say nothing of it, since the room between two ops of one batch is in no frame. Their page reads it off its own copies of the creature, before the frame and after it, where both hold the exact HP (`hpLeftAsItWas`, client/state/hpAnswer.ts, D-270101-040). Another HP change in that frame leaves it out too, as whose did what is not to be seen then. The entry says it once every op it sent changed nothing, and reads why from the confirmed room (D-261231-968).
- **The group save** runs its outcome through the room's reducer on the confirmed room to see whom it hits (D-261231-960). A refusal over a hit brings the page back with its question at the foot, by the refusal's `ids`, or by every creature of the outcome that the roll is on where it was read from a receipt. Apply no longer closes the requests, and the room says which are open, also for an old draft.
- **What an applied row took** is read at the answer from the HP lines of its op and kept in the page and its checkpoint, so it holds after the lines left the log, and through Undo and Redo. A row shows its breakdown only where that adds up to it.
- **A chip that another device checks is not spoken.** The row's line then stands in the page for a screen reader to find.

Tests: a real room with pages around it (client/features/dice/rollTable.testutil.ts) answers the unit tests, and the random room runs 300 seeds over it (apply.random.test.ts). The browser steps are orl-1 to orl-8 of e2e/combat.e2e.ts and orl-1 of e2e/groupsave.e2e.ts. Measured on a Mac mini and not on a phone: six surfaces read 180 hits of a log of 400 lines in 0.2 ms, 0.44 ms at the 95th percentile. `worstCase` for 100 creatures with one condition each is 41.3 KB, and 44.0 KB with two hits on every one, of 56.

## 14. One critical hit doubles one damage roll

**Why.** A row's Critical lights after a natural 20 and goes out with its damage. The page that rolled knows which damage that was. The player's other page, or the same one after a reload, had only the log, where a damage roll named neither its attack nor itself. It went by names and dice, and the last review found where that fails (the table below). Two pages that press Damage at the same moment both doubled it.

**The rule** (D-261231-946). `dice.roll` takes `spends`, the log line of the attack as its sender's log has it. The damage line keeps `spent`, that attack's `batch`, since a player's copy of a line can have another id than the DM's.

- **What can be named:** a line of one roll whose die hits critically, a natural 20 or a weapon's wider range, as the chip reads it. Not a save, initiative, a roll against a DC, damage, a later part of a roll, or an attack made for several creatures at once, which rolls its own damage. A player names their own attack, a DM anybody's.
- **Spent once.** Where a damage roll in the sender's own live log spent it, the room refuses, "Damage was already rolled for that critical hit, so nothing was rolled." An attack their log does not hold, or that cannot be named, is refused with "That attack is too old to check, so nothing was rolled." The parts of one roll share a tag and count as one.
- **Refused, and not rolled as plain damage,** since that loses nobody a roll. No die is drawn, and the next press rolls with the next critical hit that waits, or with none. Dice once rolled stay in everybody's log, with no Undo. A plain roll in place of a doubled one would also cost the person the second of two critical hits, where the other page had spent the first.
- **Who is told:** the DM and the damage's roller, as with `part`. To anybody else the mark would say that an attack hit critically, which they may not read, and whose it was. So a player whose critical hit a DM spent is not told, and their own damage is taken too. A refusal would tell them of a roll the DM made in secret.

Checked before the draw, where ops arrive, never on replay. An op without `spends` rolls as today: a Critical pressed by hand, a roll made again, an older page.

| Case of the review | Now |
|---|---|
| A-CRIT-01: damage that is a d20 and whose cut name is the attack's reads as an attack, and its 20 as one more critical hit | It names its attack, so that one is over. A line that spent an attack, or that has a damage type or a critical rule, is no attack, and neither is a damage as its page sends it. **Still so** for a weapon whose name is longer than a label, where its damage is one d20 with no type and was rolled with no critical hit waiting: nothing on that line tells it from the attack |
| A-CRIT-03: Again on an older critical damage uses up a newer 20 on the other page | Again names no attack, so the newer 20 waits everywhere |
| Two pages press Damage at once | One rolls, the other is refused |
| A-CRIT-02, A-OPUSA-5: an attack in a hidden creature's turn ends a 20 on the page that made it, and lights again on the other, whose log shows no such turn | **Still so.** The log says nothing of a hidden turn, and ending a 20 at every later attack would lose the usual one, where a creature rolls all its attacks before their damage. The chip is lit before the press, one tap puts it out, and the 20 doubles one damage roll at most |

**For the page.**

- `shared/criticals.ts`: `criticalAttack(line)` gives the `batch` of an attack whose critical hit can be spent, or null. `criticalSpent(log, batch)` says whether a damage line in that log spent it. Both read the confirmed log as it is.
- Send `spends` with the damage of a Critical that a die lit: the line's id, on every part of a split roll. Again and Roll again leave it out, or the room refuses them.
- On `CRITICAL_SPENT` that 20 is over, and the chip shows what still waits. On `ATTACK_TOO_OLD` the chip stays as if pressed by hand, and the next press sends `critical` alone.
- A damage line of this person's with `spent` ends just that 20. Critical damage without it ends none. So an older page's critical damage leaves its 20 lit on a new page, until that page reloads. The room asks nothing of `critical`, so plain damage rolled with the chip off can name its attack too, and the 20 is then over on every page.
- The turn rules, the 60 seconds and the chip's own press stay the page's. The room judges no turn.

Decided:

- **D-261231-905** The op names the attack by its line, and the damage line keeps its `batch`. Rejected: the attack's own `batch` on the damage, which makes the damage a later part of the attack.
- **D-261231-906** A critical hit already spent is refused before a die is drawn. Rejected: rolling plain damage, above.
- **D-261231-907** A player is not told that a DM spent their critical hit, so their own damage is taken as well. Rejected: a refusal, which tells of a secret roll.
- **D-261231-908** What counts is what lights the chip, a weapon's wider range included. Rejected: a 20 alone, which would leave such a hit to the guessing of today.
- **D-261231-909** The room judges no turn. Rejected: ending a 20 by the turn it was made in, which for a hidden turn would have to be told to the player.

**As built, the page** (`client/features/dice/rowCritical.ts`). A row's 20s are the attacks in the confirmed log that this person rolled for the row's creature under its name, and those this page sent. The page keeps three things: an attack or a damage on its way, what the chip was tapped for, and its own turn rule. Two weapons with one name show a 20 on the page that rolled it alone. That page's damage names it too.

- **The open case, an attack in a hidden creature's turn:** the page that made it ends the 20 at once, the person's other pages and that page after a reload show it until a damage or an attack of a turn they can see, and the first damage that names it is the only one the room takes.
- **D-261231-985** Where no damage spent a 20, a page that did not roll it shows it only in the fight that goes on, or from a minute before the page opened. Rejected: every such 20 in the log, which would light one of last week.
- **D-261231-986** A 20 let go by a tap is named by that page's next plain damage, so it is over on every page. Rejected: naming none, where a reload lights a 20 the person had turned down.
- **D-261231-987** A 20 that has left the log stays lit on the page that rolled it, and its damage goes as one pressed by hand. That page keeps that another page's damage spent it, once it has drawn the row with that damage in the log. Rejected: ending every 20 there, where the log says nothing of its damage.
- **D-261231-988** A damage refused for another reason, such as too many rolls at once, gives the 20 or the press by hand back. Rejected: today's loss of both.
- **D-261231-989** A refused damage that named an attack has no Again on the newest line, whether the refusal came live or from the lookup after a lost answer, and neither has one with a part refused or one whose answer stays unknown. Rejected: keeping it, since Again names no attack and would roll the critical damage that the room had just refused.

**Tests.** On the page, rowCritical.test.ts has several pages on one log, criticalTap.test.ts the row's own buttons, and the browser step crit-2 in e2e/dice.e2e.ts two pages of one player. shared/criticals.test.ts has each case above. criticals.random.test.ts plays 2,400 random rooms in pairs: where a player reads and sends the same in both, they are told the same after every step, and a damage roll naming any line of the room hears the same. The room's actor, a restart, an export and an import are in oneRoll.twin.test.ts and oneRoll.itest.ts.
## Appendix A. Every op a page sends

| Ops | Names what it was pressed on |
|---|---|
| `actor.hp`, `actor.outcome` (`landed`), the five of 2.1, `clock.update` from the Calendar dialog, `dice.roll` (`spends`) | new |
| `journal.update`, `journal.reveal`, `token.update`, `character.update`, `monster.update`, `companionBlock.update`, `savedEncounter.update`, `trap.update`, `playlist.update` | `expect`, as today |
| `encounter.next`, `encounter.prev`, `music.queue`, `music.jump` (`from`), `actor.prompt`, `actor.deathRoll`, `actor.rechargeRoll` (`record`), `actor.saveDue`, `trap.act`, `trap.settle` (`due`), `actor.effect.remove`, `actor.checkPass` (`check`), `vision.holders` (`rev`), `sound.scene` (`onMove`), `roll.change`, `roll.reopen`, `roll.close` (`ifSettled`), `log.revise`, `undo`, `redo` (`head`) | a guard of their own, as today |
| All `.create`, `floorLink.put`, `token.attach`, `token.detach`, `playlist.add`, `handout.show`, `log.chat`, `log.whisper`, `roll.ask`, `roll.answer`, `cast.ask`, `roll.dice`, `actor.hitDieRoll`, `scene.duplicate`, `encounter.add`, `actor.effect.add`, `trap.spring`, `effect.fire`, `loop.start`, `music.play`, `encounter.start`, `clock.start` | no: they add, and take nothing away. The last two are refused while one runs |
| All other `.delete`, `token.deleteMany`, `handout.close`, `pin.remove`, `encounter.remove`, `cast.close`, `fall.settle`, `loop.stop` | no: the id is the thing |
| `drawing.clear`, `build.clear`, `fog.reset`, `fog.discard` | no: "all" means what is there as it lands. Undo brings it back, but for the explored memory that `fog.reset` clears, which today's question covers |
| `room.update`, `view.follow`, `view.blackout`, `member.update`, `scene.update`, `scene.setMap`, `scene.setGrid`, `scene.setPhase`, `scene.reorder`, `floor.open`, `floor.order`, `floorLink.update`, `token.updateMany`, `actor.life`, `actor.deathSave`, `actor.effect.update`, `monster.setSrdImage`, `template.update`, `door.set`, `encounter.setValue`, `encounter.setValues`, `encounter.update`, `encounter.reorder`, `clock.set`, `sound.update`, `loop.set`, `sound.mix`, `music.set`, all `token.move`, `token.moveMany`, `token.countLeg`, `token.climb` | no: one value or place, and the newest wins |
| `actor.use`, `actor.rest`, `clock.advance`, `actor.damageMany`, `actor.effects`, `fog.draft`, `fog.live`, other `build.*`, `pin.put`, `build.label`, `music.pause`, `music.resume`, `music.skip`, `music.stop`, `sound.stopAll` | no: one more each time, by id or cell, or playback that the next press puts right |

## Appendix B. Probes against `95db7bb7`

Scripts on the repository's pure functions, kept outside the repository. The rooms that read alike and the random search became tests (section 9).

- **Today** (probe2.ts). SP-1: Morgan 24 to 16 by one roll of 4. ASTRA-02: the stale lift lands, with the fog there switched off. ASTRA-05: Redo is refused with nothing healed and with 3 of 4, and lands with 4 of 4. SP-7: the row acts, hidden, with `hadTurn`.
- **Pairs of rooms a player reads alike today** (a model of the rules on those functions, probe2.ts). Draft 4 tells ASTRA-34's pair apart, the same-die rule and draft 5 do not, and its two control rooms, with the first attacker in view during the hit, get the link under both. The same-die rule tells the third attacker apart. Draft 5 tells none of the nine pairs apart, the disguise that comes off is refused, and a hidden hit in an open batch gives 2 frames either way.
- **Every mix:** 48,000 presses in 428 views as they are today. Under draft 5 no view is told apart and no press is heard in two ways. Two controls fail it: the link for every reader of the hit (186 and 57), and any die now with no more asked (51 and 57).
- **Random search** (random.ts): 30,000 rooms, more than half of the hits by a group save, with dice of a creature, of a character and of nobody. 9,566 twins read alike in every batch. Draft 5 tells 73 twins and 38 of 15,983 last views apart, by typed rows, and misses both Fire Breath cases. Draft 6 tells none apart, links both, and links none with the creature hidden, with nobody acting, by a secret roll or by another creature's. It gives no link on a hit that reads as typed. Its link changed 2,028 times with a show, a hide or a disguise, and each time today's `dependents` sent the line again.
- **Rings:** 84 logs with 0 to 260 newer lines, no landing lost while its roll was held. A split roll without its first part is too old.
- **Sizes** (size.ts). 400 ids take 6,401 bytes. A group save of 100 creatures with one condition each takes 41,498 of 57,344.
