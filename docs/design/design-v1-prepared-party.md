# A character in the party before a player plays it

Status: built (see As built). A DM can put a character no player plays yet in the party, so a scene can be prepared, or a character run for the group, before anyone plays it.

## 1. The problem

Before this design, every rule about the party asked whether a player owns the creature. A DM who prepared alone met it three times:

- A character with no player, placed with a torch in a dark Explore scene, left the table display near black, without its token or its light. It lent no sight and stood under the fog, and with no party creature to see by it, its torch showed players nothing.
- In a fight its row in the tracker read "Secret until its turn", since players saw it only from its first turn.
- Nothing said why. Sight sources said "No party creature is on this scene.", and the character's page had only the players' checkboxes. "Shares sight with the party" on the token lent its sight, but left it out of the turn order and out of the table display's frame.

## 2. The design in one paragraph

A character gets a DM-only mark, **In the party** (`Character.party`). A marked character counts for the party exactly where a played one does, by A2 below: its tokens are always on players' maps and the TV, share their sight and torchlight, open the floors they stand on, show their turn from the start of a fight, and the TV frames them. It grants nothing a person owns (A1): no sheet, whispers, notes, rolls or controls. A character the DM makes starts in the party. Characters in rooms made before it start out of it. The DM finds the mark on the character's page, in its token's Sight section, and in the scene's Sight sources list, which names each character on the scene that shares nothing, with Add to the party. Since a mark can show players ground and floors for good, every control that marks says so first, and so does Add token before a party character opens a floor.

### The rules it keeps

An **owner** is a player named in a token's or its character's `ownerIds`. A **prepared character** is a marked one no owner plays. Sections below cite these rules as A1 to A8.

- **A1. The mark grants nothing a person owns.** Every reader of ownership stays as it is: a character's sheet and private fields, whispers, who may read a Log line, roll requests, Ready triggers, journal pages, HP access and DM notes. A player who does not own a marked character gets the public character they got before, plus the mark. Marking adds no reader to a line already written.
- **A2. The mark counts wherever the party counts.** One helper, `partyMarked`, joins these readers: what is always shown above the fog, sight and light, the floors a creature opens and holds open, the turn order players see from the start, the projected token flag `party` that the table display frames by, a trap's Who, and the DM's party bar.
- **A3. Readers about players stay about players.** These ask for an owner as before: the numbering of companions, whether a roll starts secret, the mark on a roll no player could see, roll requests and "Ask the party", the Passive Perception hint, the order in which a trap's card names creatures, companions, and who counts as played on dice and save cards.
- **A4. Sight for each player.** On a scene where each player sees for themselves, a prepared character lends its sight to every player, as a creature that shares sight does. A token a player owns, on its own or through its character, lends to its owners only, marked or not. The DM can turn on "Shares sight with the party" there, so the table display need not go dark when a player takes a prepared character.
- **A5. Hidden, blackout and floors win.** A marked character's hidden token lends no sight, is not shown, opens no floor and has no row players see. A blackout withholds everything. A floor players have not reached withholds what stands on it until the mark opens it.
- **A6. The mark is public.** Every copy of a character carries `party` as stored. It says that the DM counts the character, not whether anyone plays it, since a copy for anyone but its owner has no `ownerIds`.
- **A7. One change projects everything again.** The mark changes the projection of every token of the character, the sight of their scenes, the order and the floors, so it is a global change, as a change of owners is.
- **A8. Marking warns first, everywhere.** A mark can open floors of the players' scene, and Undo does not close them. One function works out what to say, and every control that marks shows it before the press. Each of them also says that what players were shown stays shown.

## 3. What each person sees

### The DM

- **Character page, Players group.** Below the player checkboxes, while no player plays the character, a switch: **In the party**. Help: "On, players know Thorn by name, always see it and share its sight. Off, they know only its token, by its own name and picture. What it showed stays shown." Folded, the group's summary reads "No player yet · In the party", "No player yet", or the players' names as today. While a player plays it, the switch is not shown (the character is in the party either way), and the mark stays stored (D-261222-352).
- **When the mark would open a floor.** The page switch, the token switch and Add to the party each show one warning before the press, from one function (`markOpens`, section 5). It stands first in the switch's help, or in the Sight sources row above its button. At 320 x 568 and 130% the switch's row is taller than the sheet and the switch stands in its middle, so a line after the help would be out of reach of it. The help leaves out that the sheet stays the DM's and that the turn shows from the start, which the DM guide says, so the row for a short name fits that sheet. The mark reaches every token of the character, and only floors of the players' scene open, so the words depend on what this device can know:
  - The DM looks at any floor of the players' scene: every floor that would open, by name. "Players haven't reached Attic. Thorn stands there, so this opens it to them." With several: "Thorn stands on floors players haven't reached: Attic, Cellar. This opens them."
  - The DM looks at another scene, and the players' scene has a floor they have not reached: "Players are on Tower. If Thorn stands on a floor there they haven't reached, this opens it to them." A DM's device holds no tokens of a scene it does not show.
  - No floor of the players' scene is left to reach: no warning.
  - The character is in the party already: no warning, whatever the DM looks at, since turning the switch off opens nothing.
  - A token on the DM's screen shows another name than the character's: before the floors, "Players then know Harbor master as Korvath the Spy." With two such names both are said, and with more, "Players then know its tokens as Korvath the Spy."
  - The warning follows the room as it changes, so a second DM's move shows in it at once. Undo and Redo put a mark back without a warning, as they put an owner back today.
- **Add token, before the tap** (D-261222-349). While Add token holds a character that counts for the party, played or marked, and the floor on screen is one of the players' scene they have not reached, its options row gains a second line, in the warning color: "Players haven't reached Attic. Placing Thorn here opens it to them." With several at once: "Players haven't reached Attic. Placing Thorn and Bree here opens it to them." It is said as placing starts, and it is part of the description of the row's button and of the keyboard marker, so it is heard before Enter. It asks for no second press. A character that is neither played nor marked opens nothing. It is placed hidden, with **Hidden from players** on in the options, since a token hidden by mistake takes one tap to show and a name shown by mistake cannot be taken back. Turned off, the second line reads "Players will see this name and picture.", or "Players will see this name." without a picture, on every floor: a player may hold a floor the party has not reached. The op says what the options said: hidden, or open where the DM turned that off. For a character in the party they offer no choice, so the op names no visibility, and the server hides the token of a character that is out of the party as the op arrives, since the page that sent it may be behind another DM's change. A duplicate names its original's visibility, but for an open token of a character in the party, which it leaves to the server the same way. An undo or a redo that brings back an open token hides it when its character was in the party as the token left the board and is out of the party now. One opened while the DM kept its character comes back open.
- **Characters list.** A DM's row reads "HP 10/10 · no player yet · in the party" or "HP 10/10 · no player yet", so the list shows which unplayed characters count.
- **New character.** Under Players, while no player is ticked, a checkbox **In the party**, ticked to start (D-261222-350). Help: "Players know it by this name, even before a player plays it. Unticked, players know only its token, which starts with this name and picture." Ticking a player hides the box and keeps its value, so a character made for Ana is in the party too, and stays in it if Ana leaves (D-261222-352). The box is part of the form's kept draft, so an untick survives a turn of the tablet and counts as an unsaved change. A new character has no token, so the form shows no floor warning. A player's own New character has no box.
- **A character's token, Sight section.** For a character's token no player plays, by the token's own owners or its character's, the section shows the same **In the party** switch, acting on the character, with the same help. The token's own "Shares sight with the party" switch is not shown there unless it is already on, so it can be turned off (D-261222-353). Other creatures keep it as today.
- **Once a player plays the character**: on a scene where each player sees alone, the token shows "Shares sight with the party", with the help "Every player and the TV see what Thorn sees. Off, only its players do." Without it the TV would go dark as a player takes a prepared character. On a whole-party scene it shows only where it is already on, as today.
- The Sight section shows on a scene with party vision, as today, and also whenever the token belongs to a character no player plays, so the switch is reachable on a scene without vision.
- **Fog and vision, Sight sources.** Each character that shares nothing yet gets one row after the party's rows: its name, "No player yet and not in the party: shares no sight", the floor warning where one applies, and a small button **Add to the party**. That is an unmarked character with an unhidden creature token on the scene and no token of it in the party's rows, so one already lending by "Shares sight with the party", by an owner of its token or by an old owner is not listed twice. The empty line "No party creature is on this scene." stays when there are none of either. One line stands above these rows, however many there are: "In the party, players know a character by name. What it shows them stays shown if you take it out later." So the DM reads it before the press on a scene with one floor too, where no floor warning can show. With five or more such rows, the first three show and a line says "and 2 more characters with no player". On a scene where each player sees alone, a prepared character's row reads "Lends its sight to every player" (client/features/vision/holders.ts `lendsText`).
- **The party bar** lists prepared characters after the played ones, in name order, and shows as soon as the party has anyone, so a DM preparing alone has it on a computer too. With nobody, the phone's Party panel says "No one is in the party yet. Characters players play, and ones you put in the party, show here." "Ask the party" stays players only (D-261222-357): with only prepared characters it opens on today's "No player plays a character yet."
- **Traps.** A trap set to Party goes off for a prepared character, and one set to Others does not (D-261222-358). The Passive Perception hint stays with creatures a player owns.
- **Initiative.** A marked character's row loses the "Secret until its turn" tag, since players see it from the start.
- **Undo.** The mark is a setup change ("Setup history"). Undo reads "Undid putting Thorn in the party." or "Undid taking Thorn out of the party."

Phone, upright and sideways: the switch, checkbox and rows are the existing Switch, Checkbox, Row and small Button, in the character sheet and the scene settings sheet as today. Tablet and computer: the side panel. At 200% the help and the warning wrap under the switch, and a Sight sources row's button wraps under its words (FieldRow's existing wrap). No new layout.

### Players

Nothing new to press. A prepared character behaves for them as another player's character: always on the map, its sight and torchlight light the dark, its turn shows from the fight's start ("Player characters, the rest on their turn"), and the Floors menu names it among the party. Their Characters panel lists it under "The party" as today, with no sheet. A player never sees the switch, and a player's op carrying the mark is refused.

Its companions do not come with it (D-261222-356 and 364). A prepared wizard's owl stays the DM's creature: under the fog where players do not see it, numbered, outside the TV's frame, secret in the order until its turn, and an Others creature to a trap. "Shares sight with the party" on the owl shows it above the fog and lends its sight, and changes none of the rest. The DM guide says so.

### The TV

The prepared character stands on the TV and the TV's map fits it (client/features/display/logic.ts reads the projected `party`). On a scene of several floors the TV follows the floor where most of the party stands, prepared characters counted.

## 4. Words

| Where | Words |
| --- | --- |
| Switch (page and token) | "In the party" |
| Its help | "On, players know Thorn by name, always see it and share its sight. Off, they know only its token, by its own name and picture. What it showed stays shown." |
| Its help while a DM owns the character | "Players know Ilse by name while Sam (DM) owns it. On, they also always see it and share its sight. What it shows them stays shown." |
| First in the help and in the Sight sources row, where a token goes by another name | "Players then know Harbor master as Korvath the Spy." |
| Shared sight on a played character's token | "Shares sight with the party", help "Every player and the TV see what Thorn sees. Off, only its players do." |
| Floor warning, one floor | "Players haven't reached Attic. Thorn stands there, so this opens it to them." |
| Floor warning, several | "Thorn stands on floors players haven't reached: Attic, Cellar. This opens them." |
| Floor warning, another scene shown | "Players are on Tower. If Thorn stands on a floor there they haven't reached, this opens it to them." |
| Group summary | "No player yet · In the party", "No player yet", "Ana, Ben" |
| List row detail | "no player yet · in the party", "no player yet", "played by Ana" |
| New character checkbox | "In the party", help "Players know it by this name, even before a player plays it. Unticked, players know only its token, which starts with this name and picture." |
| Sight sources row | "No player yet and not in the party: shares no sight", button "Add to the party" (accessible name "Add to the party, Thorn") |
| More rows | "and 2 more characters with no player" |
| Line above those rows | "In the party, players know a character by name. What it shows them stays shown if you take it out later." |
| Add token's second line, one character | "Players haven't reached Attic. Placing Thorn here opens it to them." |
| Add token's second line, several | "Players haven't reached Attic. Placing Thorn and Bree here opens it to them." |
| Add token's second line, a character out of the party | With the button "Hidden from players" on, as it starts, none. Turned off, "Players will see this name and picture." or "Players will see this name." |
| Token panel, Owners, on a covered token | "An owner sees that it is Korvath the Spy, by name and picture. Everyone else sees only this token." |
| Per-player source | "Lends its sight to every player" |
| Party panel, nobody in it | "No one is in the party yet. Characters players play, and ones you put in the party, show here." |
| Trap Who help | Party: "Creatures a player owns and characters in the party set it off." Others: "Every other creature sets it off." Any: as today |
| Undo | "putting Thorn in the party", "taking Thorn out of the party" |
| Player's refusal | "Only the DM puts a character in the party." |

## 5. Model

- **State.** `Character.party?: true` (shared/model.ts), DM only, stored as `true` or absent, never `false`.
- **Ops.** `character.create` takes `party: z.literal(true).optional()` (protocol.ts `characterInput`). `character.update` takes `party: z.boolean().optional()` in `characterPatch`, where false removes it. The reducer (shared/reducer/tokens.ts `characterUpdate`) writes `if (p.party !== undefined) setOrDelete(next, "party", p.party ? true : null)`. The guard matters: `setOrDelete` deletes on `null`, so without it a rename, a sheet edit or the assignment of a player would clear the mark, and a player's own allowed edit would clear a field only the DM may set. `characterCreate` (tokens.ts) and the client's `newCharacter` (tokens/factory.ts) build the character field by field, so each copies `party`. No new op kind.
- **Permissions.** `party` is not in `OWNER_CHARACTER_FIELDS` (permissions.ts), so an owner's update is refused already. `createCharacterCheck` refuses a player's create that carries it, "Only the DM puts a character in the party." The DM may set it on any character.
- **Global change.** reducer/tx.ts `isGlobalChange` for a character adds `(a.party === true) !== (b.party === true)` beside its owners (A7), so every projection is made again, as for an ownership change. The vision cache needs nothing: each state computes its sources from `candidatesOf`, whose signature names the sources.
- **The warning.** client/features/party/markOpens.ts, pure: `markOpens(view, character, sceneId): string | null`. It reads the DM's scenes and opened marks, which every DM device holds whatever it shows, and the tokens of the scene shown. Floors come from `floorsOf` the players' scene that `openFloor` refuses. When `onPlayersScene(view, sceneId)`, it keeps those where an unhidden token of the character stands. Otherwise it answers conditionally, as `moveWarning` does for a scene it cannot see (client/features/vision/moveWarning.ts). It counts exactly what `markOpened` would open (shared/reducer/floors.ts), objects included. It answers null first for a character that counts already, by its mark or by any owner id, since its floors are open and pressing the switch opens none.
- **The placing warning.** `placingOpens(view, pending, sceneId): string | null`, beside `markOpens` and sharing its test for a floor of the players' scene not reached (`onPlayersScene` and not `openFloor`). It reads what Add token holds (`Pending`, tokens/placement.ts): a character by its id, or a batch by a new optional `party(view)`, the characters its next tap would place. It speaks when one of them has the mark or an owner id, the two things that make a new token of theirs count (rules/floors.ts `unhiddenPartyMember`: Add token places a character's token unhidden and with no owner of its own). Its names are the row's own words (`describePending`), so the two lines never disagree. An encounter's batch has no `party` and never warns.
- **Traps.** `setsOff` (rules/traps.ts) and `readingOf`'s kind (traps.ts) both read `partysToken`. The reading is shared by every walk of one kind in an op, so changing one alone would let a monster moved with the character decide for both.
- **Versions.** OP_VERSION 72 to 73 (`PARTY_OP_VERSION`), an identity step: the patch and create inputs take a new field that an older build's strict schema refuses. SNAPSHOT_VERSION 53 to 54 (`PARTY_SNAPSHOT_VERSION`), an identity step: a stored character's `party` is new and optional (server/rooms/stateSchema.ts `party: z.literal(true).optional()`). No first commit forces a snapshot, since only a version 73 op writes the field. docs/self-hosting.md has the update note.
- **Replay.** No rule needs a version gate. Every reader asks the stored mark, which no op before version 73 writes and no migration sets, so every stored op replays to the state it made, trap walks included. A version 73 op that marks a character and a later move that opens a floor replay alike (case table).
- **Migration and old snapshots.** The identity step leaves every existing character unmarked, so no room changes as it loads. An older build refuses a version 54 snapshot rather than failing on the field.
- **Export and import.** The room export carries `party` as stored. Import validates it with the state schema, and the id remap keeps it on the remapped character. The session log export is unchanged.
- **Size.** The mark is a DM write, which the size guard measures exactly. Every copy of a character carries it as stored (A6), so a player's copy of their own character equals the stored one there and the guard's per-player copy table (server/rooms/sizeGuard.ts `character`) needs no entry. A marked character adds no sight holder (A4), so the widest holder count is unchanged. The source cap (`LIMITS.partySourcesPerScene`, 12) now counts prepared characters, ranked with player characters.

### The readers of A2, by file

One helper in shared/players.ts: `partyMarked(state: Pick<RoomState, "characters">, token)`, true when the token's `actor.ref` names a character with `party === true`. Inline actors, companions included, are never marked (D-261222-356). Then:
- shared/project.ts: `isPartyMember` adds `partyMarked`, and its callers follow (`withheldFromPlayers`, `projectPlayerToken`'s `aboveFog`, walkWorld.ts). `playerOwned` itself does not change: its other caller, `dependents`' route corners, is about owners' own paths. `partysOwn` and the character branch of `shownFromTheStart` add it. Both `out.party = true` lines read a new `partysToken(state, token)` in players.ts (`playersToken || partyMarked`). `projectCharacter`'s non-owner copy carries `party`.
- shared/rules/vision.ts: `partyMember` adds it. `candidatesOf`'s group puts a marked character's `pc` token in group 0 and any other marked token in group 1. `carriedLights`' rank does the same. `lendsTo` lends a token to every player when `partyVision` or (`partyMarked` and not `playersToken`), so a token lent to a player on its own counts as played (A4).
- shared/rules/floors.ts: `unhiddenPartyMember` adds it, which `markOpened`, `partyFloorsCtx`, permissions.ts and the client's floor words and Move to floor read.
- shared/rules/traps.ts: `setsOff` and `readingOf`, as above.
- client/lib/scene.ts `drawsAboveFog` (the DM's board, whose `characters` Pick gains `party`), client/features/vision/holders.ts `lendsText` (the test `lendsTo` makes), TokenSight.tsx's `owned`, client/features/party/party.ts (a `partyBarCharacters` beside the unchanged `partyCharacters`) and PartyDock.tsx `hasParty`, which asks whether that list holds anyone.
- shared/perPlayerTestutil.ts restates `playerOwned` and gains the mark. floors.test.ts holds the restated copies equal over random rooms with marks.

Everything A3 lists stays as it was.

## 6. Privacy

What each device may receive, with the mark:
- **DM:** everything, as today.
- **An owner** of the character: their character whole, as today. The mark changes nothing for them.
- **Any other player and the TV:** the marked character's tokens as a played character's (`aboveFog`, `party`), their share of its sight, its rows from the start, the floors it opens, and the public character with `party`. Never its sheet fields, `ownerIds`, DM notes, its rolls' secret parts, roll requests, or lines a player reads only as its owner. A Hidden token, a blackout and an unreached floor withhold as for any party member (A5).
- **What the mark reveals by design:** ground the character sees joins the party's explored map and stays there after unmarking, and a floor it opens stays reached. Each control that marks says so before the press, and warns of the floors (A8). This is what giving the character to a player does today. Hide from players still closes a floor once no party member stands there. The mark also gives everyone the character by its own name and picture, whatever its tokens are called. A token that hides its name stays a stranger.
- **Log lines.** From the mark on, lines about the character (hit points, conditions, life, turns) reach the table as a played character's do. Lines written before keep the readers they had (D-261222-347).
- Paired-view tests PV1 to PV3 (section 11) hold the line: marked equals played for everyone else, equals `partyVision` sight per player, and grants nothing owned.
- A player's edit can never touch the mark, in either direction: a patch naming it is refused, and one that does not leaves it as it was.

## 7. Keys, focus, screen reader, reduced motion

- No new key or gesture, so the shortcut sheet and its FEATURES.md section do not change.
- The switch is the existing Switch: Space and Enter toggle it, its help is its description. Toggling keeps focus on it. When "Add to the party" takes its own row away, client/lib/handFocus.ts moves the focus (D-261222-362): the next Add to the party, else the one before, else the list's first row, whose name takes focus from script alone. So a keyboard DM adds three characters with three presses. When "Shares sight with the party" hides as it is turned off, focus goes to In the party beside it, else to the section's first control, else to the panel's home. The New character checkbox hides when a player is ticked, and focus is on that player's checkbox then, so nothing is lost.
- Screen reader: the switch reads "In the party, switch, off" then its help. The row button reads "Add to the party, Thorn". The warning is part of the switch's description while it shows, and of the Add to the party button's, so it is heard before the press. That button's description also holds the line above the rows. Add token's second line sits in the row's polite live region, and describes Place in the middle, Place at the marker and the marker itself.
- Reduced motion: nothing animates beyond the Switch's existing thumb, which already honors it.
- Escape: no new layer. The page and sheet keep their order.

## 8. Files

- **The mark and its readers:** shared/model.ts, protocol.ts, permissions.ts, players.ts, project.ts, rules/vision.ts, rules/floors.ts, rules/traps.ts, reducer/tokens.ts, reducer/tx.ts, migrate.ts and perPlayerTestutil.ts, with server/rooms/stateSchema.ts and undoLabels.ts.
- **The controls:** client/features/party/markOpens.ts (the warnings), PartyHelp.tsx (a switch's help with its warning), party.ts, PartyDock.tsx and PartyBar.tsx. In client/features/tokens: CharacterCard.tsx, CharactersPanel.tsx, factory.ts, panelDraws.ts, placement.ts, placeTool.tsx and dmSearch.ts. In client/features/vision: TokenSight.tsx, VisionSettings.tsx, settings.ts, sources.ts and holders.ts. client/lib/scene.ts, client/features/settings/form.ts, client/features/traps/TrapPane.tsx.
- **The second line of a tool's options:** client/features/measure/controls.tsx, client/features/placing/PlaceRow.tsx, PlaceMarker.tsx and placers.ts.

## 9. UI checklist

- **Loading:** none new. The switch dispatches one op applied at once on the device. A refusal snaps it back with the op's refusal toast, as every Switch does.
- **Keys and focus:** section 7.
- **Screen readers:** section 7. The list row's detail is plain text in the row's description.
- **Large interface sizes:** existing components, wrapping at 200%. The alignment sweep measures the character page's Players group, the New character form, the Sight sources list and Add token's row, nothing over 1 px.
- **Words:** section 4, in the app's voice.

## 10. Cases

| Case | Expected | Test |
| --- | --- | --- |
| DM makes a character with no player | made with `party: true`, the box was ticked | CharactersPanel unit, fe-party e2e P1 |
| DM ticks a player in the form | box hidden, value kept, made in the party and owned | CharactersPanel unit |
| Box unticked, then the panel crosses 900 px, or a player ticked and unticked | still unticked | CharactersPanel unit |
| Made for Ana, Ana removed | still in the party | reducer unit, party.itest |
| Rename, sheet edit, size, picture, assign and unassign by the DM, and an edit by its player | the mark stays, live and on replay | reducer unit (each patch field in turn), party.itest |
| Existing room loads (snapshot 53) | every character unmarked, step to 54 | migrate.test, party.itest |
| DM marks a character on an Explore scene, dark, torch | player and TV get the token above fog, its sight and torchlight, explored grows | project.party unit, party.itest, fe-party e2e P2 (TV context) |
| DM unmarks it | token back under fog where unseen, explored stays | project.party unit, party.itest |
| Marked character's token Hidden | no sight, not shown, opens nothing, row not shown | project.party unit, vision.party unit |
| Marked character on unreached floor of the players' scene | the named warning before, floor opens after the op | markOpens unit, reducer floors unit, party.itest |
| Copies on two unreached floors | both named, both open | markOpens unit, party.itest |
| DM on another scene, an unreached floor exists on the players' | the conditional warning | markOpens unit, fe-party e2e P5 |
| Every floor of the players' scene reached, or a scene with no floors | no warning, nothing opens | markOpens unit, floors unit |
| Each of the page switch, the token switch and Add to the party | the same warning before the press, in its description | CharacterCard, TokenSight and VisionSettings units |
| Thorn in the party, DM on another scene, an unreached floor on the players' | no warning, on the page and on the token | markOpens unit, CharacterCard and TokenSight units |
| Add token holds Thorn, marked, or Bree, played by Ana, on an unreached Attic | the second line, before the tap. The floor opens as the token lands | placingOpens unit, fe-party e2e P6 |
| Thorn and Bree at once | "Placing Thorn and Bree here opens it to them." once | placingOpens unit (a batch with `party`) |
| An unmarked character no player plays, a monster, an encounter, a blank token | no line, nothing opens | placingOpens unit |
| The same character on a reached floor, or on a scene the DM prepares in private | no line | placingOpens unit |
| Second DM shows the Attic to players, or takes the mark off, while the line stands | the line goes | placingOpens unit (view change) |
| By keyboard, and on a phone | the marker's and the row button's descriptions hold the line, and Cancel stays in reach at 200% | fe-party e2e P6, sweep (the placing row's root) |
| Second DM moves Thorn to the Attic while the first has the page open | the first's warning appears | markOpens unit (view change) |
| Fight starts with a marked unplayed character | its row shown to players from round 1, no DM tag, its Initiative roll not hidden | project.order unit, reducer dice unit, combat e2e run |
| Per-player scene, marked unplayed | lends to every player, "Lends its sight to every player" | vision.party unit, holders unit, PV2 |
| Per-player scene, marked and played by Ana | lends to Ana only | vision.party unit |
| Per-player scene, marked, one token lent to Ana, another not | the lent token lends to Ana only, the other to everyone | vision.party unit, holders unit |
| Per-player scene, Ana takes a prepared character | "Shares sight with the party" shows on its token, on keeps the TV lit, off leaves Ana alone | TokenSight unit, party.itest (TV sight tiles) |
| The same token once Ana gives it back | In the party again, the shared switch only while on | TokenSight unit |
| Player Ana takes a marked character, then is removed | still marked, still in the party | reducer unit, party.itest |
| Player sends create or update with `party` | refused, "Only the DM puts a character in the party." | permissions.party unit |
| Marked character's companion | unmarked: under the fog, numbered, no `party` flag, row secret until its turn | project.party unit |
| Same with "Shares sight with the party" on | above the fog and lending, row still secret | project.party unit |
| Trap set to Party, prepared character walks on it | goes off | traps unit, traps e2e run |
| Trap set to Others, prepared character walks on it | does not go off | traps unit |
| Either, the character and a monster moved in one gesture, in both id orders | each judged for itself | traps unit (`readingOf`) |
| Trap set to Others, a prepared character's companion | goes off | traps unit |
| Prepared character near an unfound trap | no Passive Perception hint | trapNotice unit (unchanged) |
| Secret roll default for a prepared character | starts secret (no player plays it) | secret.test (unchanged) |
| Numbering of a prepared character's companion | unchanged | numbering tests (unchanged) |
| Sight sources, unmarked unplayed character on scene | row with "Add to the party", press marks it, focus to the next Add to the party | VisionSettings unit, fe-party e2e P3 |
| The last such row | focus to the list's first row name | VisionSettings unit, fe-party e2e P3 |
| Unmarked character whose token shares sight, or is lent to a player, or keeps an old owner | no such row | sources unit |
| Five such characters | three rows, "and 2 more characters with no player" | VisionSettings unit |
| One such row, a scene with one floor | the line on what stays shown above it and in its button's description | VisionSettings unit |
| Token Sight of a character with no player | "In the party" switch, token switch hidden unless on | TokenSight unit |
| Party bar | prepared characters after played ones, Ask the party unchanged | party.ts unit, rolls logic unit |
| Only prepared characters, on a computer | the dock shows them, Ask says "No player plays a character yet." | PartyDock unit, fe-party e2e P1 |
| TV on a tower, prepared party upstairs | `partyFloors` names that floor | project.floors unit, PV1 |
| DM undo of a mark | "Undid putting Thorn in the party.", mark gone | undoLabels unit, undoScope unit |
| Replay of stored ops 71 and 72 | identical state | project.replay, floors4.replay (unchanged fixtures) |
| Replay of a 73 op marking then a climb | same reached floors as live | party replay unit |
| Export then import | mark kept on the remapped character | importRoom unit |
| Move players to a dark scene where only a prepared character sees | no "No party creature on this scene can see." warning, since the server's sight counts it | party.itest (the DM's sight tiles), scenesetup e2e run |
| 200% on a laptop | switch and help wrap, alignment clean | fe-party e2e P4, alignment sweep |

## 11. Tests

- **Unit:** shared/players.test.ts (`partyMarked`, `partysToken`), shared/permissions.party.test.ts, shared/reducer/party.test.ts (create stores it, set, remove, every other patch field keeps it, global, replay at 73), shared/project.party.test.ts (each A2 reader with and without the mark, and each A3 reader unchanged), shared/rules/traps.party.test.ts (Who, alone and in a group move), shared/rules/vision.party.test.ts (source, cap order, light rank, `lendsTo`), floors unit for `markOpened` and the remove guard, migrate.test (both steps), protocol.test, stateSchema.test, undoLabels.test, client units for CharacterCard, CharactersPanel, TokenSight, VisionSettings Sources, holders, markOpens, factory, PartyDock, party.ts, scene.ts `drawsAboveFog`.
- **PV1, the mark equals a player:** for every viewer who owns neither the character nor a token of it, and for the table display, the projection with the character marked and unowned equals the one with it marked and played by another player, on scenes where the party sees together, for a character with no companions.
- **PV2, the mark equals shared sight:** on a scene where each player sees alone, with no fight, no token of the character an object and no player owning any of them, every player's and the table display's sight, fog and set of tokens are equal whether the character is marked or each of its tokens shares sight, within both caps.
- **PV3, the mark grants nothing owned:** marking a character leaves every owner list, whisper, roll request and refusal, journal page, owner's field and DM note as it was, and no line already written gains a reader.
- **Property (paired views):** shared/party.paired.random.test.ts runs PV1, PV2 and PV3 (above) over random rooms from perPlayerTestutil, square and hex, with and without floors, blackout and hidden tokens. floors.test.ts's restated-rule equality gains marks.
- **Integration:** server/rooms/party.itest.ts: DM, player and display sockets. Mark, unmark, hide, blackout, a floor opened, a restart that replays the tail, a version 53 snapshot loading.
- **E2E:** e2e/fe-party.e2e.ts, steps labelled `fe-party`: P1 New character starts in the party. P2 a dark Explore scene with a torch, the TV context sees the token and its light, unmark and it goes. P3 Sight sources' Add to the party. P4 the page at 200%. P5 the warning from another scene, then by name on the players' scene, and the floor open after the press. P6 Add token with a party character on an unreached floor, by a tap and by keys: the line, then the floor open on the player's device.
- **Mutation checks the builder runs:** drop `partyMarked` from each A2 reader in turn (a unit or PV test fails for each), make `lendsTo` lend a played marked character to everyone (PV2 or vision.party fails), add the mark to `playersToken` (an A3 test fails), drop the `!== undefined` guard (the rename case fails), drop `party` from either create path, change `setsOff` without `readingOf` (the group case fails), test the character's owners alone in `lendsTo` (the lent token case fails), drop the first test in `markOpens` (the case of a character in the party fails), read the mark alone in `placingOpens` (Bree's case fails).

## 12. Decisions

- D-261222-350: a character the DM makes in the New character form starts in the party, whether or not a player is ticked. The box shows while none is, and keeps its value while hidden. Rejected: unmarked when a player is ticked (it would drop out of the party when that player leaves), unticked by default (every new room would keep the problem of section 1, and the panel already calls characters "the party's"), marking the characters of existing rooms (a secret one would be shown by an update).
- D-261222-351: the switch shows only while no player plays the character, on its page and its token's Sight section. Rejected: always shown (a played character is in the party either way, and a switch there reads as able to take it out).
- D-261222-352: the mark stays when a player takes the character, so it stays in the party if that player is removed. Rejected: clearing it on assignment (the DM's choice would vanish unseen).
- D-261222-353: a character's token no player plays shows the character's "In the party" in place of the token's "Shares sight with the party", which stays for other creatures and wherever it is on. Once a player plays the token, shared sight shows on a scene where each player sees alone. Rejected: both on an unplayed token (two names for one idea), neither on a played one (the TV goes dark with no way back).
- D-261222-354: Sight sources names each unmarked unplayed character on the scene that has no row there already, with Add to the party. Rejected: every unmarked one (one already sharing sight would get two rows that disagree). Rejected: a toast at placement (gone before the DM looks at the dark TV), a warning with no action (it would name the problem and leave the DM to find the switch).
- D-261222-355: marking opens every floor of the players' scene its unhidden tokens stand on, as giving it to a player does, with a warning first at each control that marks (D-261222-361). Rejected: a mark that opens nothing (a second floor rule to keep in step).
- D-261222-356: companions of a marked character stay unmarked. "Shares sight with the party" covers a familiar. Rejected: marking them with their character (it would change what a companion's link tells players, and its number).
- D-261222-357: the party bar lists prepared characters and shows for them alone, "Ask the party" does not. Rejected: one list (a roll request to a creature no player plays is refused, NOT_PLAYED).
- D-261222-358: the Passive Perception hint, secret-roll defaults and numbering keep "a player owns it" (A3). A trap's Who counts the mark. Rejected: Who left with owners (an Others trap would spring on the party).
- D-261222-359: no toast as a character is placed. Rejected: a toast (D-261222-354).
- D-261222-360: a marked character's sight explores for the party and its floor opens, and neither undoes on unmarking. Rejected: unmarking that hides explored ground (no rule today takes explored ground back on an ownership change).
- D-261222-361: one warning function for every control that marks, naming floors where the device can know them and conditional where it cannot, beside the control before the press. Rejected: a second press on Add to the party (two controls for one act would then behave apart), asking the server which floors would open (a round trip for a line, and the conditional words are true), a warning on the page alone.
- D-261222-362: focus after Add to the party goes to the next one, as after any press that takes its own row away. Rejected: the marked character's row name (it costs a keyboard DM a Tab back for each character).
- D-261222-363: the empty Party panel says who shows there, played or put in the party. Rejected: today's words (they would be false).
- D-261222-364: the design and the DM guide say what a prepared character's companion lacks. Rejected: silence (the words "as another player's character" promised it).
- D-261222-361, for a character in the party: `markOpens` is silent for a character that counts already. Rejected: showing the conditional line under a switch that is on (it speaks of a press that opens nothing).
- D-261222-349: Add token warns in a second line of its row, for played and marked characters alike, in the row's own names. Rejected: marked ones alone (a played one opens the floor the same way), a list of names of its own (the two lines could disagree), a second press (as at the controls that mark).
- D-261222-379: one line above the Add to the party rows says what stays shown. Rejected: the words in every row (three times the same sentence), the floor warning alone (a scene with one floor has none, and that is the scene of section 1).

## As built

The mark and its readers:

- A DM who owns a character is nobody playing it, so its tokens still lend to every player where each sees alone.
- A companion's link to its character still asks for a player, so a prepared character's companion shows players no link.
- An owner's edit that carries `party` is refused in the same words as a create (D-261222-801). Undo names the mark when the edit held nothing else (D-261222-802).
- PV1 leaves out scenes turned for each player, a Ready action's words and the character's companions. It also runs on a played character, marked and not, for every viewer and every kind of scene.
- PV3 lets a line come back only where it was written for that reader, everyone's or their own copy, as a turn line does once its creature is in sight again.
- **Its name.** Everyone reads a party's character by its own name and picture, and any other only as the tokens they see. The switch's help says so before the press, on the page, in the token's Sight, above Sight sources' Add to the party, and on New character. Where a DM owns the character, the help says that players know it by name while they do, and the Players list shows them with a tick that comes off.

- **Long Rest for the party** reads the mark too (A2): it rests the characters the party bar lists (`partyBarCharacters`), so one the DM keeps out of the party gets no HP back and no line in the Log. The card says that characters outside the party do not rest, and with no one to rest the button is off and says why.

The controls:

- **The warning's second line.** A tool's options take a second line, `StripLine.under` in client/features/measure/controls.tsx. It wraps under the first line where the first is cut to one, and it stays while the options are tucked away, since the tap it warns of still works then (D-261222-810). On a map so short that the options hide their line, the warning goes from sight with it and a screen reader still says it (D-261222-811).
- **Several floors** are named from the top down, as the Floors menu lists them (D-261222-812).
- **The marker's description** says the warning first, then the keys, so it is heard before Enter (D-261222-813).
- **Sight sources** shows up to four characters outside the party whole. From five on it shows three and counts the rest, since a line for the fourth alone would take its row's place (D-261222-814). A character a player plays is never offered there, whoever owns its token.
- **Search** finds "In the party" wherever the page draws the switch, by the page's own rule (`offersParty`, client/features/tokens/panelDraws.ts): while no player plays the character, a DM who owns it aside (D-261222-815).
- **Shared sight in words.** Every sentence in Fog and vision about whose sight all players share uses one phrase (`SHARED_EYES`, client/features/vision/settings.ts), which names prepared characters beside the creatures that share sight.
- **A played character's token** keeps its earlier help for "Shares sight with the party" on a scene where the party sees together (D-261222-816). The words of section 4 are for a scene where each player sees alone.
- **The New character box** hides by the ticked players the form lists, so a player removed while the form is open brings it back (D-261222-817).
