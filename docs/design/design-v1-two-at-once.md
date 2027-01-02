# raccoon-vtt: two people at once (change format 80)

Status: built, the room's side and the pages (18). From draft 3, with the corrections of its last review round in 2.2, 6.2 and 12. Code is cited from `b01ec476eb`. Change format 79 becomes 80, room format 55 stays.

## 0. Today and the answer in short

**Today** some changes carry more than the person changed. Move a light and the whole light goes, lit as it was on that page. Rename a map phase and the whole list goes. So of two changes made at the same moment the later one takes the earlier one back, without a word. "The same moment" is a trip to the server, or hours: a device with no connection keeps its changes for up to 12 hours (shared/pendingOps.ts). Probes on the pure functions of format 79 show what follows:

- One DM sets Bree's initiative to 17. Another DM's Save values, typed before, puts 9 there.
- One DM makes Night dark. Another renames Day, and Night is as bright as before.
- One DM puts a light out. Another drags it, and it burns again. One deletes it, and the drag brings it back.
- One DM shows the players Night. Another lines up the grid on Day at 60 px, and every square is twice as large, since Night's image is half as wide.
- The players are moved to the Tavern, a co-DM picks a track, and then the Tavern's own sound takes its place.

**The answer.**

- **A change says what it changes,** and the room puts that into what stands there now. Both changes stay (sections 2 and 6).
- **Where both changed the same number in a form of many,** the first stays and the second DM is asked (1).
- **The scene's sound starts with the move itself,** so nothing fits between the two (3).
- **A Concentration save that still waits is part of the room,** so a page opened later asks it too (4).

Everything else keeps the rule it has: a name, a number or a switch that is saved by itself goes to the newest one.

One rule in the reducer reads the change format (4.2). All others go by a field that no older change has, so older changes replay as they did.

## 1. Initiative typed for several

### 1.1 What a DM sees

- **Save values sets a creature only while it still has the initiative the form shows for it.** One that another DM set on the way, or its player by a roll, keeps that number, and a notice offers yours: "Bree is at 17 now. You typed 12." with **Use 12**.
- **While the form is open it says so itself.** Under Bree's name: "Now 17. Save values puts your 12 in its place." Saving after that is a yes, and 12 goes in. A press within half a second of the line is none, since nobody has read it: the number is sent with what stood there before, so 17 stays and the notice offers 12.
- **A creature that left the fight is passed over,** and the other numbers go in. Today its one missing row refuses all of them, and the form has closed by then.
- **Auto Initiative and Fill monster scores follow the same rule.** Auto Initiative's card names whom it left out, and stays for that where no row took its total. Fill monster scores says nothing, since the monster has its number.
- **A box belongs to the creatures it was typed for.** Where another DM takes one of them out of its group, the number goes along into that creature's own box. The group's box keeps it only while another creature it was typed for is still in the group. Today a goblin that joins later inherits the number.
- **The words count right.** "(2 share one roll)" reads "(goes to 1 of 2)" where the other goblin has a number of its own.
- **An error goes as its box's text changes,** or as its creatures leave. Today it comes back on the next creature of that kind.

One number typed in a creature's own row, or rolled for it alone in the Dice panel, still goes to the newest.

### 1.2 The change

`encounter.setValues` gets `was?: number | null` on each of its values: the initiative the page showed for that row, null for none.

The reducer goes through the values in order. One with `was` lands only where its row is in the fight and holds `was`. Where none lands, nothing is written, no Undo step is made, and the change is taken as one that changed nothing. A value without `was` lands as today, and a missing row then still refuses the whole.

**The answer carries nothing new.** As it comes, the page compares what it sent with the confirmed room, by one function in client/features/encounter/logic.ts. One message can hold A's 12 landing and B's 17 after it, and so can the snapshot that settles a lost answer. So the words say how things stand and not what became of the number, which is true either way. A row for which this page has sent a newer number is left out. Where no fight runs, or one with another `startSeq`, the notice says that the fight is over.

**Use 12** sends the number again with `was` at 17, so a third DM's number is safe too.

## 2. Map phases

### 2.1 What a DM sees

Adding, renaming, moving and removing a phase and setting its light each change that one thing. Two DMs can work on one list, and both changes stay. Both changing the same name or the same light leaves the newest. A phase another DM removed meanwhile says so, and nothing comes back by accident. Two moves that pull at the same phases do not mix: the second is refused, so none is undone by the other. Removing a phase switches the map to the phase the question named, as a DM last left that phase, or nothing happens.

A new map image goes to the phase it was picked for, whichever one shows by then, and so does Use the still only. A grid fits the map as the DM who lined it up saw it.

### 2.2 The change

`scene.update`'s patch gets `phase`, one change to the list, never together with `phases`:

| `phase` | Does | Refused where |
|---|---|---|
| `{ add: <phase> }` | adds it at the end | the list is full, its shape does not fit the grid, its id is there |
| `{ id, set: { name?, light? } }` | changes what it names, `light: null` leaves the scene's light alone | the phase is gone |
| `{ swap: [upper, lower] }` | swaps two neighbors, as the two arrows do. Neighbors that stand swapped already are taken as done | either one is gone, or they are neighbors no more |
| `{ id, remove: true, to: <id> or null }` | removes it. `to` is the phase the map switches to, null where it does not show. One that is gone is taken as done, and one whose going switches nothing always lands | it is the last one, or it shows as the change lands and the map would switch to another than `to`. Null is another then |

The reducer makes the new list from the one that stands there and hands it to `withPhases` (shared/reducer/phases.ts), so the shape check, the grid, and the light of the phase that shows work as they do. What is taken as done writes nothing and makes no Undo step.

- **A map with no list yet has one phase: its image, named Day, with the scene's own id.** The reducer first makes that list and then applies the change, so a light given to Day reaches the scene. Today the page makes the list, from the image on its own copy and with a new id, so two DMs' first changes each start one and the second replaces the first. Where the map image itself is gone, every change says so.
- **`scene.setMap` gets `phaseId?`,** the phase the image is for, sent where the scene has a list. Without it the image goes to the phase that shows, as today.
- **`scene.setGrid` gets `of?: { widthPx, heightPx }`,** the size of the image the grid was lined up on. All phases share one grid, so the two widths convert the pixels, whichever phase shows by then and whatever image it has. An image of another shape refuses it, and so does a scaled grid outside the bounds a map may have (`gridFits`), with phases and without, since an export that holds one can't be imported. Line up grid and Apply send the scene's size in the same op, whose `bounds` exists, so none of it can land without the rest.
- **A file name never resizes a scene with phases,** where the sending page knows that the scene has them. They share one grid, which a new image keeps. So the page sends no size beside the image, and one that is refused leaves nothing behind. What is left is a map that gets its first phases while another DM's image with squares in its name is on the way: an image of another shape is refused there and the size still lands.
- **Show a phase** (`scene.setPhase`) names its phase already.

A model of these rules over the real functions ran 20,000 pairs of random changes in both orders: added, renamed, lit, replaced, shown, lined up, swapped and removed. Of 40,000 landings 35,735 held both changes, 3,352 held the newer of two on one part, and 913 were refused in words. None lost a change in silence. Sent as whole lists, more than half of the first model's pairs lost one.

## 3. The scene's sound goes with the move

### 3.1 What a DM sees

Move players and Show players start the scene's own sound in the same step. A track a co-DM picks after that stays, however slow the first DM's connection is. A move that finds the players there already, with nothing to lift, starts no sound, as today. Undo of the move leaves the music as it is, as today.

### 3.2 The change

`room.setPlayerScene` gets `sound?: { run, seed }`, two fresh ids. The page sends it with every move, unless it knows that the server's sound is off.

- The reducer plays the scene's sound where the move put the players somewhere else or ended the blackout. It uses what `sound.scene` uses, so the same playlist plays on and the same background sounds keep going.
- **The room works out the order itself:** the playlist's tracks as they are now, mixed by `seededShuffle` with the seed where the scene's music is shuffled. No order from a device can be too old, and replay mixes alike.
- **The seed stays in the change.** Players are sent the run's id and never its order, and by an order mixed with that id they could work out the tracks to come. So `playing` holds the run and never the seed.
- **The sound never refuses the move.** A playlist that was deleted leaves the scene with no music, so the move stops what plays, as today. A track that was taken out is left out.
- It is written as bookkeeping (`writeBookkeeping`), so neither the move's Undo step nor its guard holds `playing`.
- **Where the room can't take the sound, it takes the move without it,** and stores it so:
  - A server whose sound is off takes the field off where it fills in image sizes (`withAssetSizes`, server/rooms/actor.ts). So does a room at its storage limit, which takes a move since a move adds nothing (`DELETIONS`).
  - A run of 100 tracks is 4.2 KB. Today the size guard lets a move pass that leaves the room's reserves no larger (`#bytesMeet`). From now on that holds for a move without sound. One with sound is judged as `sound.scene` is, by the far line every room has and never by the DM's own lines, and where that refuses it the room reduces the same move once more without the field. So a full room, or one beside a full scene, plays what it plays today. A move that sets more of the room aside is judged as today, its run counted. A walk is reduced a second time in the same place already.

The page's own guess whether somebody changed the music meanwhile goes (`soundChanged`, client/features/scenes/moveSound.ts), and with it the wrong one after a track's scheduled end. `sound.scene` stays for Play it and for older pages.

## 4. Concentration saves that still wait

### 4.1 What people see

- **A page opened later asks the saves that still wait.** A player who gets Bree's wolf after it was hit, and opens the page after that, gets the card. So does a DM's second device, and a phone that was asleep. Today only a page that saw the damage arrive asks.
- **One side is asked, once:** the creature's player, or the DM where no player answers for it. When the creature changes hands the card goes along, as today. It goes to the DM too when they hide the concentration from players, where today nobody is asked.
- A save answered on any device is closed on all of them, and one whose damage was undone is closed too, as today.
- **An answer that comes after its save has left the Log is refused,** as Passed is today. Failed and Legendary Resistance go through there today and end a concentration long after the hit.

What a page opened later shows is exactly what a page open all along shows. A group that settles these saves at the table and never on the cards sees the unanswered ones on a fresh page too, each until the concentration ends or its line leaves the log's newest lines.

### 4.2 The change

- **Stored:** a check's line gets `marked: true` beside its marks (`CheckMarks`), from format 80 on. It says that every answer to this save is on record, which the log cannot say of older ones: there a save passed at format 77 reads like an open one.
- **Sent:** the line's copy gets `yours: true` while `marked` is there, the check stands, nobody passed it, and this reader is the one asked. The page shows a card for each line that says `yours`, and remembers nothing.
- **One function says who is asked,** for the DM's `asks` and a player's `yours`: each player whose own copy of the line, as it reads to them now, says that the check stands and names a creature they can answer for, and the DM where there is none. They can for a character of theirs that it names, and for a token on their screen that is theirs or plays a character of theirs. The copy counts and not the DM's line, since it may name the token alone: a player saw the DM's own character hurt as any creature, and was given the character after that. A model over the real reducer and projection, 3,000 rooms with lending, hidden creatures, hidden concentrations, blackouts, moved players and Undo, met 19,834 states of open checks, and this asked exactly one side in each. Today's rule asks nobody in 479 of them: the DM hid the concentration after the hit, so the player's card went, and the DM's page still takes it for the player's. Going by the creature's players for `yours` asks both sides in 282 more, where a token's player can't see it and its character is somebody else's.
- `yours` is worked out as a line is sent and never stored. Older pages of the Log, exports and the table display do not have it. The writes that send a check's line again today (`dependents`, a change of owners, the players' scene, a blackout) cover it.
- **The late answer** is one line in `answersCheck` (shared/permissions.ts), where ops arrive: a check that the room holds no more, or that the sender can't read, refuses all three answers with one sentence for both.

An answer carries nothing new. Why an old roll may still answer a save that was asked anew stands in 16.

## 5. The party's Long Rest

Left out. Every other DM hears of it today from several lines that come together, or from one beside the clock's own. One case goes unheard: a party in which one character alone can rest, with no clock running or Move the clock on 8 hours unticked. Its line stands in Chat. A mark for it would take a field on the op and on the line, a permission, and one more export that an older build refuses, for one notice to a second DM.

## 6. Things on the map

### 6.1 What a DM sees

Dragging a light while another DM puts it out leaves it moved and out. The same goes for pins, stamps and map labels. A thing that was deleted stays deleted, and the drag says so.

**A pin's words and its readers are never joined.** One DM writes on a pin that only DMs see while another shows it to the players. Both changes together would show players words that were not meant for them. The pin's pane already follows the room in what its DM did not touch, and asks once more where the readers changed while it was open. What is left are two saves that cross on the way. There the second is refused where players would read the pin. The pane stays open with what was typed, shows the pin as it is now, and the next Done goes through. Where only DMs read the pin after it, both changes stay, so hiding a pin always works.

### 6.2 The change

- **`pin.put`, `build.lights`, `build.stamps` and `build.label` get `only?`,** the fields the change is about. The reducer takes those from the change and the rest from the room, by one function for all four, and refuses a thing that is not there, in the words of 12. Drags, turns, switches and the light's fields send it.
- **`pin.put` gets `expect?`,** a hash of what its pane showed: the label, the page, DM only, who reads the pin, and who would read it once saved. The pane's Done sends it where the label, the page or DM only is among the fields it changed, so a new color goes through on its own. Where a player would read the pin after the save, the room refuses it if any of these is another by then. Checked where ops arrive, never on replay. Place and color are not in it.
- **One shared function says who reads a pin,** DMs alone, one player or all, from DM only, the linked page and that page's access, for the pane's own line and twice in the hash, for the pin as it stands and as the save leaves it. So opening a linked page to players counts as a change of the pin, the page it is being linked to included.
- Without the fields the change creates or replaces, as today.

### 6.3 A scene's vision and light

`scene.update`'s `vision` takes `on` and `light` as optional, as `perPlayer` and `byClock` are, and at least one of the four. What a patch leaves out stays, and a scene that never had any reads as off and bright.

| Control | Sends |
|---|---|
| Players see, each preset | fog and `on` |
| Party vision, Fog | `on`, or fog |
| A light level | `light`, and `byClock: false` |
| Time of day | `byClock: true` |
| Sight | `perPlayer` |
| Copy these settings to other scenes | all of them, on purpose |

So Explore or Sight set by one DM no longer turns the scene bright again after another DM has switched to Night, which would light the map for every player and keep it on their remembered map.

## 7. The other changes that carry a whole

Every op with a list or an object in it was read for this. Those a table would meet are taken above.

| Change | Who loses what | |
|---|---|---|
| Map phases, a phase's image, the grid by another phase | the other DM's light, name or picture, or the grid's scale | taken, 2 |
| A light, a pin, a stamp, a map label | the other DM's switch, place or words, or a pin players should not see | taken, 6 |
| A scene's vision with its light | the other DM's light level | taken, 6.3 |
| A creature's or a character's players, who may move any token, who may draw | one of two players ticked at once | left: one tap ticks it again, and the missing tick shows |
| The order of scenes and of floors | the first of two orders | left: setup, seen at once |
| Weather, the grid's look, dawn and dusk, a creature's speeds, its range rings and other pictures, a druid's known forms | the first of two picks in one row | left: setup, seen at once, one tap |
| The order inside a tie of initiative | the first of two drags in one tie | left: seen at once, one drag |
| Remove map image | a phase another DM added as it was pressed | left: one Undo brings all of it back |
| A first map image on a scene without phases, which brings its grid | a grid another DM lined up in the same moment | left: the page reads the newest grid as the upload ends |
| Legendary counts typed in Stats | a use spent at that moment comes back | left: a maximum is setup, and the pips show it |
| A trap's effects, checks, damage and squares | the first of two lists | left: two DMs on one trap in one moment |
| Death saves, both counts at once | nothing, on purpose: two people who tap the same save count it once | stays whole |
| A scene's own sound | nothing: one press sets all of it | stays whole |
| Journal pages, notes, stat blocks, classes, class resources, encounters, playlists, the calendar | nothing: they name what they were made from and ask | done in earlier formats |

## 8. Who may send it, and what a player is sent

- Every new field is on an op that is the DM's alone. A player's ops stay as they are.
- **A player is sent one thing more:** `yours` on a check's line. They get it only as the one who is asked. Whoever is asked plays the creature and so reads its exact HP, and for each way a check closes they are told `gone` today. So `yours` tells them that the save waits for them, and its absence nothing that `gone` does not say. It carries no number and no word on answers that were taken back.
- **The difficulty stays as it was written.** A player who could not read the damage as it happened is asked without the DC, as today, since the DC tells half the damage.
- **The seed of a shuffle** is in no answer and no copy, a DM's included.
- A phase's name and light, a pin's refusal and a light's name reach no player. A player's copy of a scene has the showing image and the light, as today.

## 9. Undo and Redo

- **Save values** is one step for each 100 numbers, as today, which takes back those that landed.
- **A joined change is a step of its own.** Undo of the rename is refused once another DM has changed the same scene since ("it was changed since"), as for every scene setting today. The DM who changed it last can take theirs back first. The same holds for a light, a pin, a stamp and a label.
- **The move** takes the players back and leaves the sound.
- **An answer to a save** opens it again with Undo, and every page asks it, one opened later too. Redo closes it again.
- **A Redo** brings back the whole thing as the step left it, which its guard allows only while nobody has changed it since.

## 10. Replay, older pages and versions

- **OP_VERSION 80,** an identity step. SNAPSHOT_VERSION stays 55, as at 76 to 79.
- **Replay.** One predicate in shared/migrate.ts, `marksChecks(opVersion)`: a check's line gets `marked` from 80. Nothing changes the mark later, so an Undo made by an older build after going back leaves the same line here as there. Every other new rule goes by its field.
- **An older snapshot** opens as it is. Its checks have no mark, so only pages that saw them come in ask them, and a reload of the same tab as today. The tab's own store (client/features/encounter/checksKept.ts) stays for those lines.
- **An older page on the new server** sends none of it. Its whole lists, lights and pins land whole, on top of a new page's change too. Its move plays the scene's sound a trip later, as today. It reads `gone` and `asks` as before and does not know `yours`, so it asks the saves it saw come in.
- **A new page on an older server,** as after going back, meets a strict schema. Save values, a phase's change, a move of the players, a grid, and changes to lights, pins, stamps, labels and vision are refused with the schema's raw sentence until the page reloads to that server's code. Each is one op, so none lands by half.
- **An older build on a room from this version** makes no use of the mark and gives a player none of it, since it takes `parts` out of their lines. A phase with the scene's id is a phase like any other to it.
- **Import and export.** A file carries the mark. The saves that waited then wait in the imported room, and its pages ask them.

The update note, on top of "Since v0.7.0" in docs/self-hosting.md, wrapped there as its neighbors are:

> - **Two people at once**: change format 80, room format unchanged. Two DMs who change different things about one map phase, light, pin, stamp, label or scene light now both keep their change. Initiative typed for several leaves alone a creature whose number another DM set meanwhile, and says so. Moving the players starts the scene's sound in the same step. A page opened later asks the Concentration saves that still wait, for damage since the update. Back up the database just before the update, and reload DM pages first, since a page from before still sends its lists, lights and pins whole. An older build makes no use of the new marks. On a server set back to one, a page left open from this version is refused most changes to scenes and maps, Save values and moves of the players until it reloads. An older build also refuses to import an export whose Log holds a Concentration save since the update.

## 11. Limits and sizes

- `was` adds up to 11 bytes a value: 100 of them make a change of 7.4 KB, of the 64 KB a frame holds.
- `only` names each field of its thing at most once, 10 for a stamp, and `phase` is one phase. The list stays at 8 phases, and `add` on a full one is refused with today's words.
- `marked` adds 14 bytes to a check's line and `yours` 13 to the copy of the one asked. sizeGuard.ts counts the first in `checkMarks`, and `yours` on a player's line as it does `gone`. Like the other marks, `marked` does not count toward where a player's live log starts.
- No new collection, setting, limit or table.

## 12. UI and UX: the words

No new control, panel or setting. Each sentence shows where that control's refusals and notices show today. All of these refusals are `invalid`, since a page says nothing at all for `gone`.

| Where | Words |
|---|---|
| Type several values, a number set or cleared since | Now 17. Save values puts your 12 in its place. Or: Now empty. Save values puts in your 12. |
| The same where you emptied the box | Now 17. Save values clears it. |
| The same for a box of several | Goblin 2 is 17 now. Save values puts your 9 in its place. |
| Notice, one with another number, or with none | Bree is at 17 now. You typed 12. Or: Bree has no initiative now. You typed 12. **Use 12** |
| Notice, one you cleared | Bree is at 17 now. You cleared the box. **Clear value** |
| Notice, two or three that all have an initiative | Bree is at 17 and Goblin 2 at 15 now, not at what you typed. **Use mine** |
| Notice, more, or where one of two or three has none | Bree, Goblin 2, Wolf and 2 more are not at what you typed. **Use mine** |
| Notice, a creature left | Goblin 2 is no longer in the fight. |
| Save values after the fight ended, or another began | The fight is over. |
| A group's box, its number for some of them | Goblin (goes to 1 of 2) |
| Auto Initiative's card | Bree is at 17 now: it changed after you pressed. |
| A phase that is gone | Not saved. That phase was removed. |
| Remove on the last phase, after another DM removed the other one | Not saved. A map keeps its last phase. |
| A move whose neighbor moved | Not saved. The order changed as you pressed. |
| A removal that would switch the map to another phase | Not saved. The map would switch to another phase now. |
| A change for a map whose image is gone | Not saved. That map image was removed. |
| A full list | A map can have at most 8 phases. (as today) |
| A map image for a phase that does not show | Night has its new image. The map still shows Day. |
| A map image whose phase was removed | The phase it was picked for was removed, so no image was replaced. The new one is in the Library. |
| A grid for an image whose shape changed | Not saved. The map has an image of another shape now. |
| A light, pin, stamp or label that is gone | Not saved. That light was deleted. |
| A pin's save that crossed another | Not saved. Another change to this pin came first. |
| An answer to a save that left the Log | Not saved. That save is no longer in your Log. |

**Where both changes landed nothing is said.** The list, the light and the pin show both.

Checklist:

- **Loading.** Save values closes the form at the press, as today, and the notice comes with the answer. Done on a pin is busy until the answer. A move shows "Moving players…" as today. Nothing else waits.
- **Keys and focus.** The line under a name moves no focus. **Use 12** is reached as every notice's button is. A pin's refusal leaves the focus on Done and its words stand over it, in the open pane beside the pane's own line on who sees the pin. A card that stands as a page opens takes no focus.
- **Screen readers.** The line under a name is a polite status, said once for each number. Notices are spoken as notices are. Cards that stand as a page opens are spoken as the turn card is, with no chime.
- **A notice with many names** keeps its button on screen at 320x568 and 130%, where it wraps to four lines.
- **Sizes, planned.** The form with the line under three names, the notice with its button, the pin's pane with its refusal, and the column with three saves on a page just opened, at 1440x900, 390x844 and 320x568, each at 100% and 130%. The alignment sweep holds the form and the column already, and the pin's pane with a refusal is added if the pane's own change has not done so.

## 13. Edge-case matrix

U = unit tests beside the files, M = the model of 14, I = integration, E = browser, R = replay. A and B are two DMs unless said otherwise.

| Case | Expected | Test |
|---|---|---|
| **Initiative** | | |
| B sets Bree to 17, or her player rolls it, then A's Save values lands with 12 for Bree and 9 for two goblins | Bree 17, goblins 9, A's notice names Bree | U, E |
| A's Save lands first, then B's 17 in a later message | Bree 17, nobody is told, as for one number | U |
| The same in one message, or in the snapshot after a lost answer | Bree 17, and A reads that she is at 17 | U, I |
| A saves 12, then 14, with no connection between | 14, no notice for the 12 | U |
| A clears Bree as B sets 17, or saves 12 as B clears her | B's stands, and the notice has words for both | U |
| B's 17 arrives while A's form is open, A saves | The line under Bree, then 12 | U, E |
| B removes Goblin 2 as A saves | Goblin 1 has 9, a notice for Goblin 2 | U, E |
| B ends the fight as A saves, or starts another | "The fight is over." Nothing in the new one | U |
| 150 values, and B changes one row between the two halves | All but that one land, two Undo steps | U |
| A saves offline, B sets two of five, A is back within 12 hours | Three land, a notice with both names | U, E |
| Use 12 while a third DM sets 20 | 20, and the notice again | U |
| Auto Initiative lands as B types for one monster | Theirs stays, the card names it | U, E |
| The same where that monster is the only one | The card stays with its line, until it is dismissed, rolled again, or the fight ends | U |
| B ungroups Goblin 1, for whom A typed 9, and a new goblin joins | Goblin 1's own box has 9, the group's box is empty | U |
| An error for "x" in the goblins' box, the goblins leave, a new one joins and A types in its box | No error | U |
| **Phases** | | |
| B makes Night dark, A renames Day, either first. Both rename Night | Both. The newest name | U, M, E |
| B removes Night, A gives it a light, and the other way round | A is told, or Night goes with its light | U, M |
| On a map with no list, A adds Fire or renames Day, and B adds Snow | One Day, and both changes | U, E |
| A and B each remove one of two phases, or both the same one | One stays, the second is told. Both the same: no error | U, M |
| Of Day, Night, Rain, Fire, A swaps the first two and B the last two | Both swapped | U, M |
| Of Day, Night, Fire, A moves Fire up and B moves Night up | The first stands, the second is told | U, M |
| Both move Night up | Once, no error | U, M |
| A moves Night up, B removes Day | A is told, the order stays | U |
| A removes Day, which shows, over "switches the map to Night", and B moved Fire up. Or Night, which B shows by then | A is told, the map shows what it showed | U, M, E |
| A removes Day over "switches the map to Night", and B shows Fire first | Day goes, and the map still shows Fire | U, M |
| A gives Day a dark light on a map whose list B's Undo just took away | A list of one, and the scene is dark | U |
| B shows Night while A's image for Day uploads | Day has it, the map shows Night | U, E |
| B shows Night, half as wide, as A lines up Day at 60 px | The grid A saw on Day, on Night too | U, E |
| B replaces the image with one twice as wide as A lines it up, with a list and without | As many squares as A saw, the origin too | U, M |
| B replaces it with one of another shape, or with one so small that a square is under 1 px | A is told, the scene's size stays too. An export imports | U, I |
| A's new image for Day has squares in its name, and B removes Day first | A is told, the scene keeps its size | U |
| A renames a phase offline, B removes the map image and sets another | Told that the phase was removed, or the new image's Day is renamed where that was the only phase | U |
| An import, and a duplicate of a scene whose first phase has the scene's id | The list as it was, changes work on it | U, I |
| **Sound** | | |
| A moves the players to the Tavern, B plays a track one batch later | B's track stays | U, I, E |
| The players are there already. Lit, or in the dark with Show players | No sound. The scene's sound, as today | U |
| A's answer is lost, a track ends by itself, B stops the music | Silence stays | U, E |
| B deletes the Tavern's playlist as A moves | The move lands, and the music stops, as today | U |
| B takes a track out of it as A moves | The move lands, and plays without that track | U |
| A player who knows the playlist and each run's id | Can't tell the order | U |
| The server's sound is off, the room is at its storage limit, or the run is too much even for the far line | The move lands, the stored change has no `sound` | U, I |
| The room or any scene is past the DM's own size lines | The move lands with its sound, as the sound sent alone does | U |
| Undo of the move, Redo | The players go back and forth, the music plays on | U, I |
| **Saves** | | |
| The wolf is hit, then lent to Morgan, whose page opens after that | Morgan is asked, and the DM on no device | U, I, E |
| The wolf goes back to the DM, and a DM page opens after that | The DM is asked | U, I |
| Morgan alone sees the DM's Mira hit, where players see for themselves, and is given her character after that | Morgan is asked. Given to a player who has no line of the hit, or with the party moved to another map, the DM | U, M |
| The DM presses Passed, then Undo, and a page opens after that | Asked | U, I |
| Morgan rolls and goes offline. The DM presses Passed, then Undo | Morgan's card and roll stand there, and the roll counts, as today (16) | U |
| Failed from a phone that was offline, after the save left the Log | Refused, the concentration stays | U |
| The creature is hidden, the game is blacked out, or the players are elsewhere | One side is asked, by the same function | M |
| The DM hides the concentration after the hit, and shows it again | The card goes to the DM, and back to the player | U, M |
| A save from before the update, on a page opened after it | Not asked, as today | U, R |
| View as Morgan, the table display, an older page of the Log | The card Morgan has, no log, no `yours` | U, I |
| A room imported in the middle of a fight | Its open saves are asked | I |
| **Things on the map** | | |
| B puts the light out, or renames the label, as A drags it, either first, offline too | Both | U, E |
| B deletes the light, pin, stamp or label as A drags it, or the pin as A's Done puts all of it | Gone, A is told | U, I |
| B makes the pin DM only as A's new label is on its way, either first | Renamed and DM only. Where B was first no player gets the label | U, I, E |
| B shows the pin to players as A's label is on its way, either first | The second is refused, and the next Done goes | U, I, E |
| A presses Done without a connection, and the save, of the whole pin or of some fields, arrives after B hid the pin | The pin stays hidden: the whole one is refused, and a new name alone lands on the hidden pin | U, I |
| The same where it arrives before B's hiding, pressed offline too | Saved, then hidden | U, I |
| B opens the pin's linked page to players, or gives it to another one, before A's label lands | A is told | U, I |
| B opens the linked page just after A's label landed | Players read the label, as today (16) | U |
| B moves or colors the pin as A renames it, either first | All of it | U |
| A links a labeled pin to a page for one player, and B opens that page to everyone first | A is told | U, I |
| B hides a stamp as A turns it | Turned and hidden. No player got it in between | U, I |
| B switches to Night, which is dark, as A turns on Sight per player | Per player and dark | U, I, E |
| The same with Explore in place of Sight, and with each preset | Explore and dark | U, I |
| A picks Dark on a scene that follows the time of day | Dark, and no longer by the clock | U |
| **Old, new and away** | | |
| A page reloads with any change of this note on its way | It landed or it did not, as today, and the page shows the room as it is | U |
| A moves the players offline, and is back an hour later | Refused where the players or that map changed since (format 79). Else the move and its sound | U |
| An older page's Save, list or light after a new page's change | The older page's, whole, as today | U |
| A room with changes at 78, 79 and 80 in its tail | The 78 and 79 part byte for byte as the build before made it | R |
| A page of this version on the build before | Each change refused as 10 says, nothing half done | U |
| A room saved by this build, opened by the build before | Opens, no mark reaches a player | I |

## 14. Tests

- **Replay fixture first,** written by the build at 79, as `oneRoll.replay.test.ts` does it: whole phase lists, puts, moves with `sound.scene`, checks with Passed, Undo and Redo, each op's state and log.
- **The phase model** of 2.2 as a test, with a fixed seed: pairs of changes in both orders, on lists and on maps with none. What holds: both changes are there, the neighbors of a swap and the squares across a map included, or the second was refused in words.
- **Who is asked,** a random room with a fixed seed: creatures and characters lent, taken back and given on, hiding, moved players, blackouts, per-player sight with a wall between the creatures, hits, answers, Undo, Redo. What holds while the Logs hold the check: one side for each that stands, the players who can answer it from the page they have or else the DM, nobody for one that does not, and a page opened now shows the cards of a page open all along.
- **Paired rooms for `yours`,** as the last format's: rooms that read alike to a player without it read alike with it, unless the save waits for that player.
- **Two DM pages and an older one,** 300 seeds: values, phases, lights, pins, offline gaps, lost answers, reloads. What holds: a change is in the room, or was replaced by a newer one of the same part, or its sender read why not.
- **The list of ops** in shared/presses.ops.test.ts says how each op goes by a room that changed. The changed ones move from "newest" to a new word, "joins".
- **Mutations** that must turn a test red: `was` in the reducer, the missing row, `startSeq`, the card of a skipped roll, the first phase's id and its list before its light, `phaseId`, `of`, `gridFits` after it, `to`, the swap's neighbors, each refusal's code, the sound's bookkeeping, the field taken off in all three cases, an order mixed by the run's id, the mark's version, `playerAnswers` put back to the creature's players, the late answer, `only` with a field that is absent, the pin's hash without the page's access or without the page linked to, its check where only DMs read, each optional part of `vision`.
- **Browser:** combat, fe-joinfight, fe-scenes, maps, vision, music, notes and `reach`. The second DM page's op is held at its socket and let go after the first, as vision.e2e.ts does it.

## 15. Build plan

Lane A goes first. B, C and D run beside each other after it, and no file is in two of them.

**Lane A, the room.** shared: protocol.ts, model.ts, migrate.ts, limits.ts, project.ts, logRings.ts, permissions.ts, reads.ts, newIds.ts, reservedIds.ts, undoScope.ts, presses.ops.test.ts, reducer.ts, reducer/encounter.ts, phases.ts, room.ts, sceneVision.ts, sound.ts, map.ts, pins.ts and tx.ts, and pinReaders.ts (new). server/rooms: actor.ts, undoLabels.ts, stateSchema.ts, sizeGuard.ts. client/dev/localServer.ts, docs/self-hosting.md.

1. `test(replay): a room's ops at change format 79 keep their bytes`
2. `feat(encounter): several initiative values leave alone a number set meanwhile, change format 80`
3. `feat(scenes): a phase's change and a map image name their phase, and a grid the image it was lined up on`
4. `feat(sound): a move of the players starts the scene's sound in the same step`
5. `feat(combat): an open concentration save is asked on every page of whoever answers it`
6. `fix(combat): an answer to a save that left the log is refused`
7. `feat(maps): lights, pins, stamps, labels and a scene's light keep what another dm changed`

undoScope.ts and undoLabels.ts read an absent `on` or `light` as unchanged. `phase` joins `phases` where a scene's images are checked, filled in and named: `withAssetSizes`, `mapVideosUsable`, assets in use, new ids, reserved ids and labels.

**Lane B, the fight.** client/features/encounter: ValueEntry.tsx, logic.ts, autoRoll.ts, autoState.ts, AutoInitiative.tsx, alertHooks.ts, checksKept.ts, FightAlerts.tsx. client/panels/TrackerPanel.tsx. FEATURES.md 1164 to 1172 (1167 promises a new roll on every device that was offline, which a player's phone does not keep) and 1536, docs/dm-guide.md 1387 and 1820.

1. `feat(encounter): type several values says whose number another dm set meanwhile`
2. `fix(encounter): a typed value stays with the creature it was typed for, and its error goes with the text`
3. `feat(combat): a page opened later shows the concentration saves that still wait`

**Lane C, the scene.** client/features: phases/PhasesSection.tsx and rules.ts, uvtt/ImportDialog.tsx, animmap/MapVideoRow.tsx, grid/outcome.ts and Options.tsx, scenes/SceneSettings.tsx, movePlayers.ts, moveSound.ts and thumbnail.ts, vision/VisionSettings.tsx, settings.ts, playersSeeRules.ts and copyRules.ts. FEATURES.md 550, 608 and 2455, docs/dm-guide.md's Map phases.

1. `feat(scenes): two dms can work on one list of map phases`
2. `feat(scenes): a map image goes to the phase it was picked for, and a grid keeps the squares it was lined up with`
3. `fix(sound): a track picked as the players arrive stays`
4. `fix(vision): a scene's light, party vision and sight are sent apart`

**Lane D, things on the map,** once the pin's pane that follows the room is in. client/features: lights/pointer.ts and LightPane.tsx, pins/PinTool.tsx, PinPane.tsx and rules.ts, builder/tool.tsx, LabelPane.tsx, labelEdit.ts, builder/stamps/pointer.ts and StampOptions.tsx. FEATURES.md's lines on lights, pins, stamps and labels, the sweep's pin pane.

1. `fix(maps): dragging or renaming a light, stamp or label keeps what another dm changed`
2. `feat(pins): a pin's save that crossed another one says so`

A crossing asks once. The room's refusal stands for the pane's own question: the readers the pane then shows count as the ones its DM agreed to, so the next Done goes. A pure test holds it, where B shows the pin as A's label crosses: one refusal, one more Done, saved.

**To measure:** a room's first paint on a DM's phone with ten open saves (no slower than today by more than 5 ms). A Save of 100 values in a fight of 200 rows. sizeGuard's exact test with both marks on every check, and with a run a move started. The build at 79 opening a room this one saved.

## 16. Left out

- **A druid's tie in Wild Shape.** The order breaks an equal total by the character's own initiative bonus, not the beast's that the roll added. The party's characters come before the rest there, so for a player's druid it mostly decides between two player characters with one total, which the 2024 rules leave to their players. Only a druid whose token hides its name ranks with the creatures, and there the DM decides. Dragging the rows settles both. The cure needs the beast's bonus stored on the row, and the builds before this one send a player every field of a row they do not know, so after going back the bonus would reach players, unless the room format steps too.
- **A maximum of 0 on a dying creature.** Format 79 settled it: a creature that lives keeps its life at 0 of 0, a hit on it there changes none, and one that was dying before is dying again once it has a maximum. A creature given a maximum from 0 whose question about its HP goes unanswered stands at 0 HP alive, which the page can mend with no change of format.
- **What a phase holds as it comes to show.** A removal names the phase the map switches to, not its image or its light. Where another DM lights or replaces Night in that moment, the map shows it as it is then, as Show a phase does today.
- **A joined Undo.** Taking back one part of a scene under another DM's later change would need a guard for each part. The refusal is as today.
- **An old roll on a save that is asked anew.** A phone is offline while the DM presses Passed and then Undo. Its card still shows the roll from before, and that roll may answer. It is the player's own roll for that very save, against the same damage and the same DC, so the result is not wrong, and Undo takes it back. A cure needs the room to know which roll belongs to which asking: a field on three ops, a number that each Undo moves and older builds do not, and a refusal that must not tell a later owner of the creature that an answer was taken back. That costs more than the case.
- **A page shared as a label lands.** Opening a journal page to players shows its pins with the labels they have by then, as today. A DM who shares a page is not asked about a label written in that same moment.
- **A DM whose own Log moved past the check.** After 50 newer whispers of a player's their Log starts past it, their card goes, and the DM is asked (18). After 50 newer whispers of the DM's own, the DM's Log starts past it too, and nobody is asked. To keep the line there would leave a gap in the Log that no older page fills.
- **Older checks.** A save asked before the update is not asked on a page opened after it, and one whose line left the newest 200 goes with it, as today.

## 17. Decided

Guesses, each with what was turned down. 444 takes the place of D-261231-829, and 446 of the half of D-261231-957 that refused an image. Draft 2 changed 447, 448, 452, 456 and 459, added 470 to 476, and dropped 451, 453, 455, 460 and 461 with what they were about. Draft 3 added 477 and 478.

- **D-270101-440** In a Save of several initiative values, a creature whose number changed meanwhile keeps it, and the DM is asked. Rejected: the newest wins as for one number, since one Save sends many and nobody would see which one went. Refusing the whole Save, which loses the others.
- **D-270101-441** The open form says what changed under a typed number, and Save then replaces it. Rejected: a question at Save, one tap more for something already on screen.
- **D-270101-555** Save values is a yes to a line that has stood for half a second. For a younger one the number goes with what stood there before, so the room keeps the other DM's and the notice offers this one's. Rejected: a yes at once, which took back numbers within 70 ms of their coming. Holding Save back, which makes every DM wait.
- **D-270101-444** The room joins two changes of a phase list. Rejected: the page working its change out again after a refusal, which meets the same race a trip later. Both lists side by side, too much for a name.
- **D-270101-446** A new map image goes to its phase though another one shows. Rejected: replacing nothing, as today.
- **D-270101-447** A phase's arrow swaps two neighbors, and is refused where they are neighbors no more. Rejected: naming the one it goes before, as draft 1 had it, where the second of two moves could undo the first. The last order wins with a notice, one more sentence for the same tap.
- **D-270101-448** The move names a run and a seed, and the room works out the order. Rejected: the device's order, which a changed playlist makes invalid, and then the move would fail over its music. The run's id as the seed, which players are sent.
- **D-270101-450** A page opened later asks every save that waits. Rejected: only those of this turn or the last minutes, since a page open all along has no such limit and the two would differ.
- **D-270101-452** The player's copy says that the save is theirs and nothing else. Rejected: a count of how often it was asked, or a token in its place, which tells whoever gets the creature later that an answer was taken back.
- **D-270101-454** One function says who is asked for both copies. Rejected: the creature's players for the player's copy, which asks two sides.
- **D-270101-469** Where the DM hides a concentration from players after the hit, the DM is asked. Rejected: nobody, as today. The player, who would learn of the concentration that was hidden.
- **D-270101-459** A pin's save names what its pane showed of its words and its readers, and is refused once where that changed and players would read it. Rejected: joining them, which can show players a note for DMs. Comparing who may read before and after, which needs a rule for each side. Refusing a save that hides the pin, which must always work.
- **D-270101-470** A removal names the phase the map switches to. Rejected: switching to whichever is first by then, which shows players a phase nobody confirmed. Naming its image and light as well, which Show a phase does not (16).
- **D-270101-471** A grid names the size of the image it was lined up on. Rejected: the phase's id, as draft 1 had it, which misses a replaced image.
- **D-270101-472** The notice after Save values says how things stand. Rejected: "Not set for Bree", which is untrue where the number landed and was replaced within one message. The room's answer naming the rows, a new part of every answer's format for one form.
- **D-270101-474** An old roll may answer a save that is asked anew (16). Rejected: draft 1's guard, which five findings of the review were about.
- **D-270101-477** A move whose sound does not fit is stored without it. Rejected: refusing the move over its music. Counting no run, which lets moves grow a room past its limit.
- **D-270101-476** Opening a page to players does not ask about its pins (16). Rejected: a part of its own in the page's save.
- Plain ones, with what was turned down: **442** a creature that left the fight is passed over (not the whole Save refused). **443** a number typed for a group goes along with a creature taken out of it (not dropped, nor left for whoever joins). **445** the first phase has the scene's id and is made by the room (not by the page, which gives two DMs two first phases). **449** Undo of a move leaves the sound (not the music from before, which could be an hour old). **456** the party's Long Rest gets no mark (5). **457** four ops name the fields they change and send the thing whole (not four new ops). **458** what was deleted stays deleted (not brought back by a drag). **462** light, party vision and sight are parts of their own (not compared as a whole). **463** nothing is said where both changes landed (not a notice with nothing to do). **464** death saves stay two counts sent together (not one more each, which counts a save twice where two people tap it). **465** and **466** the druid's tie and the maximum of 0 are left out (16). **467** lists of people stay whole (not an add and a remove on five ops). **468** the room format stays (not a step that closes the way back for a mark the older build passes over). **473** more than 100 numbers stay several Undo steps (not a larger op). **475** an answer to a save that left the Log is refused, whichever it is (not Passed alone). **478** a scene with phases keeps its size whatever a new image's file name says (not size and image in one op, for a grid that the image does not change).

## 18. As built

The room's side (lane A), with the seams the three other lanes build on.

**For the pages**

- **Initiative.** `was` on each value of `encounter.setValues`. Where no fight runs, a step whose values all name theirs is taken with nothing changed, as one in another fight is. What the page compares afterwards stays the page's (client/features/encounter/logic.ts): nothing on the server needs it.
- **Phases.** `patch.phase`, `phaseId` and `of` as in 2.2. shared/reducer/phases.ts has the sentences of section 12 (`PHASE_WORDS`) and `FIRST_PHASE_NAME`, whose copy in client/features/phases/rules.ts can go. The room sends its sentences without "Not saved.", which the page puts before a refusal (`refusalText`, client/state/store.ts). A phase that is gone is refused in one sentence, for an image too, and the upload's own longer one is the page's to say. The first phase has the scene's id, so the page sends that id for a map with no list.
- **The move's sound.** `sound: { run, seed }`. The run is an id of a new thing (`newId()`), and the seed is none, as a shuffle's in the queue is none (`randomTag()`, client/state/ids.ts).
- **Saves.** `yours` on a player's line, and `asks` on a DM's as before.
- **Things on the map.** `only` stands beside the put and holds for everything it puts. One of several things that is gone refuses the whole put. A put with `only` makes nothing, so a page's retry with new ids leaves its id alone.
- **Pins.** shared/pinReaders.ts: `pinReaders(pin, journal)` for the pane's own line, `pinExpect(room, save)` for `expect`, where `room` holds the pins and pages as the pane showed them and `save` is the op about to go, and `PIN_CHANGED`. A Done that puts the whole pin, as the pane does today, takes `expect` as well, and then no longer shows a pin that another DM hid since, nor brings back one that another DM deleted.
- **Vision.** Any of the four parts of `vision`, at least one. A floor from a file still brings `on` and `light` both, since it has none to keep.
- The development server (client/dev/localServer.ts) needed no change: it refuses, joins and answers by the same functions.
- **A check that a player's Log moved past** is asked of the DM (`asksPlayer`, shared/project.ts). The start of a Log moves with lines the DM never reads, so the fan-out projects the DM's line again as any player's start passes it, with that player's page open or not (`checksPassedBy`).
- **Show a phase** that another DM removed stays the silent refusal it was, since its press names the phase already.

**Where the build chose**

- **A grid out of bounds on a map without phases** is refused in words of its own, "Not saved. That grid does not fit the map's image now." With phases today's sentence stays.
- **Two sizes of one picture** are compared at the smaller one, since the rounding to whole pixels shows there. A 1500 by 1000 image and its 101 by 67 copy are one shape.
- **A light that stands outside the scene** since the scene shrank can be switched or renamed where it is. Only a put that names its place is judged by it.
- **A stamp's image** is asked about only where the put names the art, so turning a stamp whose image was deleted works.
- **Who is asked** is one rule, `asksReader` (shared/project.ts), read off a player's own copy. A player's `yours` goes by it, and a DM's `asks` by whether it holds for any of the creature's players, each by the copy projected for them. `playerAnswers` stays for the word a line is stored with. The first build judged by the DM's line, and a character given to a player who had read of its token alone left the save with nobody. The model says who can answer without the rule: from each fresh page and the room's own answers to Passed and Failed. Over 3,000 rooms, 78,000 states of open saves, `yours` and `asks` named exactly those.
- **How a save was settled** is told to a late answer by what its sender may know. Two rooms that read alike to a player could answer them apart in two ways, both possible at 79. A player who only reads the creature's exact HP could name its save in an answer of their own and hear that it had passed, where their copy says only that it is settled. And a player whose concentration the DM had hidden, and which had ended to them, heard that the save had passed since, which says that it goes on. The first hears nothing of it now, and the second that the concentration ended. Pairs of rooms that read alike answer alike word for word.
- **The run of a move** meets the far line alone where the move sets no more of the room aside (`#bytesMeet`), and its bookkeeping reserve is open to it, as for `sound.scene`. Where a move sets more aside and both fit only apart, the move lands without its sound.
- **A move whose sound the room refuses** is reduced once more without it whatever the refusal was. A move that fails for its own reason fails the same way twice.
- **A vision patch that names only the light** is a Play step, as one that sent the switch along was, and one that switches party vision or Sight a Setup step.

**Tests.** The replay fixture was written by the build at 79 before any change, each of its ops checked against that build's schema (reducer/twoAtOnce.replay.test.ts), with one tail that holds 79 and then 80. The phase model ran 20,000 pairs over the real reducer, both orders: of 40,000 landings 33,490 held both, 5,019 the newer of two on one part, and 1,491 were refused in words (reducer/phases.change.test.ts). Two pages of this version and one from before changed one room at random, and every change that landed changed the parts it names and no other (twoAtOnce.random.test.ts). Who is asked, and pairs of rooms that read alike to a player, run over one random table (checksTestutil.ts), which both fan-outs are compared on too, batch by batch and op by op (client/dev/checks.fanout.test.ts). Pins have a random test of three panes, and one of a Done pressed offline that meets another DM's hiding or showing, in both orders, as a whole pin and by its fields (pinReaders.test.ts). A hundred and ten mutants, one for each rule, each refusal and each code of 14, each turned a test red. Nineteen more went at who is asked, a move's sound and a deleted pin after those rules changed. Seventeen turned a test red. The other two read the creature's names off the line the room keeps, and no room can show the difference: a token plays one character for its life, and a copy that names the token alone is read only while the token is in sight.

**Measured** on the Mac mini with other lanes running. A Save of 100 values in a fight of 200 rows: 0.53 ms in the reducer, 0.47 before. A whole projection of a full log with ten open saves: 0.09 ms for a DM and 0.16 for a player, 0.09 and 0.17 before. With 100 of them open: 0.19 ms for a DM and 0.27 for a player, 0.20 and 0.25 before.

**The build at 79** opened a room this one had saved with all of it in, gave its players no mark, passed a marked save and reordered a list whose first phase has the scene's id. Behind a snapshot with changes at 80 it is read-only, as the step says. It refuses each new field by name, and an import that holds the mark.

**Things on the map (lane D).** Each drag, turn, switch and field of a light, a stamp and a label names its fields (`lightChange`, `stampChange`, `labelChange`), a pin's drag its place, and a pin's Done goes by `pinDone`.

- **A thing deleted under the finger** is sent to the room all the same, whose refusal says so. Before, the lift did nothing and said nothing.
- **A label's pane** holds only what its DM has set. The rest follows the room, as in a pin's pane, so an older size never goes back with a new text.
- **The refusal of a pin's save is followed by who will see what now**, since it stands for the pane's own question: "Not saved. Another change to this pin came first. Every player will see “Old mill”. Tap Done again to save it." The pane agrees to the pin as the page holds it when the answer comes, before it is drawn, so a change in the same message counts. One that comes later asks anew.
- **A save that crossed the very same change**, such as two DMs who show one pin, closes its pane and says nothing: the room holds it already.
- **The pane's questions name the label**, and the page where the label or the page changed, since the fields may be scrolled out of view. A save that changes the color alone asks nothing.
- **A question can come of the DM's own change** of the linked page: the pane does not know who changed it. Its words hold either way, and the feature list says so.
- **A name typed for a light** that another DM deletes is told of, as an unsaved label or pin is (formStops.ts).

Two panes' saves crossed at random over the real reducer, 15,000 tables (pins/crossing.test.ts): players read only what the pane that saved it showed, and one refusal took one more Done.

**The fight's pages (lane B)**

- **One new file,** client/features/encounter/sendValues.ts, sends the values, waits for every answer and compares with the confirmed room, for Save values, its notice's button and Auto Initiative. It notes this page's own later changes until the answer, so 12 and then 14 with no connection says nothing of the 12. A later Save that the room took takes its rows out of a notice that stands. While it stands the notice goes by what the room has confirmed, whoever changed it: a row leaves as it leaves the fight or as any op of this page's has set it, a roll's or Auto Initiative's too, and another DM's newer number takes the place of the one it told of.
- **What is typed is kept by creature and not by box,** so it goes along through Group, Ungroup and Split. Two creatures typed for apart and grouped since keep their own boxes for the life of the form.
- **The line under a name** is as wide as the whole row. In the name's own column it stood a word or two to a line at 320 px and 130%.
- **Words section 12 lacks.** For a box of several with two or more changed: "Goblin 1 is 17 and Goblin 2 is 15 now. Save values puts your 9 in their place." Where one is empty or there are more than three: "Goblin 1 and Goblin 2 changed meanwhile. Save values puts your 9 in their place." On Auto Initiative's card with many: "A, B, C and 1 more are not at these totals: they changed after you pressed." Rows of one name read "Lair action 1" and "Lair action 2", by which joined first.
- **The cards that stand as a page opens** wait until the page is idle, one second at most, since ten of them drawn with the room put the map's first frame 66 ms later. In Safari, which has no idle callback, it is a timer of 50 ms. A save asked after the opening snapshot comes at once.
- **Two notices that read alike** both stand where their buttons act on different things (`ToastAction.of`), which two trap alerts needed as well.
- **First paint,** ten open saves, a DM's phone of 390 by 844, medians: the map at 490 ms against 492 before, and 1,173 against 1,196 at a quarter of the speed. The cards at 551 and 1,543 ms.

**The scene's pages (lane C)**

- **A name typed for a phase that is gone** is sent and refused in words, where the page used to drop it without one. The name is lost with its row either way, and the sentence says so.
- **The phase an image was picked for** is known by its id, or by the scene's for a map that had no list. In a list that a page from before started, whose first phase has an id of its own, it is the one with the map's image, as before. Where Undo took the whole list away the image goes to the map, if it was for that first phase.
- **"Night has its new image."** comes with the room's answer, over the page, whether the row is in sight or not, since the map looks as it did. It goes by what shows then, so an image for the phase on screen says it too where another DM shows another one first. The room's refusal for a phase that went meanwhile is told in the upload's own longer sentence.
- **Line up grid's box** has to move with the image under it. It stands in the image's pixels, so as another phase half as wide came on screen it covered twice the squares, and Apply would have sent those. The box, a drag in hand and what a search left (Use default's grid too) are now scaled as the image changes, and stay on their squares. On a picture of another shape the box stays where it stands, and what a search measured goes.
- **A size alone** is still a change of the scene, without the grid: sent along, a grid that is there already would take back the one another DM just lined up.
- **Square count's Apply** goes the same way as Line up grid's, as one change.
- **The move's sound** goes with every move, for a scene without one too, since another DM can have given it one by then.
- **One picture** is for the page what it is for the room: a scene's phases by the grid they share, and an image in place of another by `sameShape`, which is exported for it. Whether a new image keeps a scene's grid at all stays the page's older rule of 1% (scenes/create.ts).
- **The fog picked for a first map image** goes out only while the scene has no image as the upload lands. By then another DM's map can be there, which the image now goes to by its phase, and that map's fog is theirs.
- **"Crypt has a new map phase" and "Crypt has its map image"**, for a map with phases, wait for the room's answer, since another DM can take the list's last place or the phase first.
- **Files outside the list:** grid/store.ts, calibrate.ts and tool.tsx for the box. moveSound.ts is gone.
- **Tests:** two pages over one room, each with the page's own store (phases/twoDms.test.ts, grid/otherImage.test.ts, scenes/mapImage.test.ts, scenes/movePlayers.test.ts), in both orders and with hours offline. In the browser two-1 to two-3 (fe-scenes, with a player's page), two-4 (vision) and two-5 (music).
