# View as the party and View as the TV

Status: built (see As built). A DM can look at the players' scene as every player sees it, or as a TV at the table shows it, before anyone has joined.

## 1. The problem

A DM who prepares alone needs to know what the table will see: how far the torch reaches, whether the ambush shows, what the TV frames. Before this design the app could answer only once a player had joined.

- The DM panel's Preview held View as a player, which said that no players had joined yet and offered nothing else. The DM menu listed players only.
- View as a player (docs/design/design-v1-per-player-vision.md 7.4) needs a member on the roster, since the server projects the room as that member.
- The server already projects the room for a viewer who is on no roster and owns nothing, which is what a table display is sent. A DM had no way to ask for it short of signing a second screen in as a TV.

## 2. The design in one paragraph

Two previews join View as a player: **View as the party** and **View as the TV**. Each opens the same full-screen dialog, fed by a read-only socket that only a DM can open, with `preview=party` or `preview=tv`. The server projects both as it projects a table display, for a viewer on no roster who owns nothing, so the DM sees exactly what a TV, or a player with no character of their own, is sent now on the players' scene. View as the party draws that as the player's Room page, and View as the TV draws it as the table display's page. Nobody is added to the room, nothing on the DM's device is masked to make the picture, and nothing done in either is saved in the room.

### The rules it keeps

- **A preview is a projection, never a mask.** Each is drawn from its own socket and store, which hold only what the server sent for that audience. The Party sight switch veils the DM's own map and stays a tool of its own.
- **The party and the TV are nobody.** Neither is a member. Neither is listed, counted online, named in presence or given an id key, and opening or closing one tells nobody.
- **A preview shows the players' scene,** on the floors that audience holds, whatever scene the DM looks at, and its banner names it as far as that audience is sent it. In a blackout it names none, since the scene may be the next one and the DM's screen may be shared.
- **No preview acts on the room, a player or a TV.** It sends no op, calls no route that writes, signs nothing out and navigates nowhere. A control of the real page that would do any of these is left out or off.
- **The DM's own device is the exception.** View as the party and View as a player draw the Room page on that device, so its This device page works there, and so do the same choices where they stand elsewhere: full screen, the sound controls, a panel's width. They change the DM's device and stay after Exit, as their names say (D-261222-348). View as the TV changes no setting and stores nothing.

## 3. What each person sees

### Opening a preview

- **DM panel, Preview.** Two controls lead the group, one above the other: **View as the party** and **View as the TV**. Each has the sign of a person and an arrow, as "View as <player>" under them has, since each takes the DM somewhere and changes nothing. Their help reads "See what every player sees, or what a TV at the table shows, before anyone joins. Nothing you do there is saved." View as a player follows once a player has joined, then Party sight.
- **DM menu.** Its Preview section holds the same two, then "View as <player>" for each player.
- **Search.** The DM menu's two rows are the search's too, once each. Shift+Enter goes to the button in the DM panel.
- **Another scene.** While the DM looks at a scene the players are not on, the group adds "Players are on Battle mat, so a preview shows Battle mat." To check a new scene before anyone joins, the DM moves the players there.

### View as the party

- The player's whole Room page over the DM's, in View as a player's dialog: the cream frame, and the banner under the top bar with Exit. The banner says "**Viewing as the party on Crypt of Bones.** What every player sees without a character of their own. Nothing here is saved." A refused tap turns the last sentence into "Read-only: nothing you do here is saved." for 2 s.
- The map, fog, sight, tokens, floors, turn order, handouts, journal pages shared with everyone and the clock are what the server sends a player who owns nothing. Of several floors the page opens on the start floor, as such a player's does.
- The top bar's name chip reads "The party", with a cream dot and the tooltip "Viewing as the party". It opens the player's menu with the X-card off.
- A token that hides its name reads as a stranger, as on the page of a player who doesn't own it, so a disguise holds here too.
- Find my token answers "You have no token on this scene.", and Characters lists every character under "The party", as for a new player.
- **Sight on Per player.** There the view holds only the sight the party shares, while each player's page adds what their own creatures see. The banner says so: "What every player sees. Here each also sees through their own creatures."
- A handout that was showing before the preview opened waits in the Library, as on a page a player reloads, and one shown meanwhile pops up. Closing one lasts until Exit.
- **No log, and it says so.** The server sends this view no log line, while players do read them. A list with nothing in it would tell the DM that players see no roll and no HP change, so three places hold a line instead (client/features/log/partyLog.ts): Chat, HP changes in Initiative, and Recent rolls in Dice. Each names what players read there and points to View as a player. Chat asks for no archive page, and has no Export and no field to write in. HP changes says no count on its folded line, and Recent rolls has no way on to Chat. Notices of new log lines, such as another player's roll, don't come up in this view.
- **What is asked of one player stays out.** A save the DM asks for, a group save's rows, a player's own save request and a concentration save go to whoever plays the creature, so this view shows none. Nor does it show the notices that tell a player what to do next, such as Make your character: nobody is there to do it.
- **A creature's card** shows what every player reads of it, its Hit Points as a number or in words and its conditions, with no field to change them.
- A control that would act for a player is off and says "Not available in a preview.": the X-card, Leave room and the log's Export, in View as a player too.
- In a blackout the page says "The DM has paused the game.", and the banner "**Viewing as the party.** The players' screens are black. Nothing here is saved.", with Exit. View as the TV says the same of the TV.
- It makes no sound and no vibration, and nor does View as a player: not for a ping, Look here, a turn that comes, time that is up, a trap that springs or a roll asked for. Each still shows. The device is the DM's, whose own map under the preview has the same ping.
- Pages of the Journal read in it, and folders folded in it, are so until Exit. Every look starts with nothing read.

### View as the TV

- The table display's page, filling the dialog under the banner: the map, the TV's turn and date where they are on, and a handout shown to everyone. The banner says "**Viewing as the TV on Crypt of Bones.** Framed for this screen, not the TV's. Nothing here is saved."
- **The banner is a strip above the page, not over it** (D-261222-375). A TV shows whose turn it is and the date at its top center, so a banner over the page would cover them. On a short screen, such as a phone held sideways, or a small one at a large interface size, every preview's banner is no taller than Exit: its first sentence, whose view it is, takes up to two lines, and More shows the rest. One line on a 320 px wide phone at 130% cut it off before "the TV".
- **One size.** Everything on the page takes the size a new TV would pick for this window, which goes by its height (client/features/display/tvType.ts). The DM's interface size sets the banner alone (D-261222-376).
- **The TV's menu** opens on a tap or a key, as on a TV. It holds the View rows, whose turn it is, and the date. Leave, Full screen, Text size, Weather, Animated maps and Volume are left out (D-261222-369), and so is the choice between Follow the DM and Fit the map: the DM's camera goes only to real TVs, so the map is always fitted here and the one answer left would do nothing (D-261231-710). The page starts at a new TV's choices, and changes to them last until Exit.
- It plays no sound, a ping's tone and vibration included, holds no wake lock, keeps the pointer in sight and stays silent for a screen reader. An X-card comes up as the DM's own, over the preview.
- On a scene of several floors it shows the floor a TV would, where most of the party stands, and moves with the party.

### Loading and failure

"Loading what the party sees…" or "Loading what the TV shows…" stands after the shared delay, and "Could not load what the party sees." or "Could not load what the TV shows." with Try again, as in View as a player.

### Players and the TV

Nothing changes for them, and nothing tells them that a preview is open.

## 4. Words

| Where | Words |
| --- | --- |
| Buttons, menu rows, search | "View as the party", "View as the TV" |
| Help | "See what every player sees, or what a TV at the table shows, before anyone joins. Nothing you do there is saved." |
| Another scene | "Players are on Battle mat, so a preview shows Battle mat." |
| The party's banner | "Viewing as the party on Crypt of Bones. What every player sees without a character of their own. Nothing here is saved." |
| The party's banner where Sight is Per player | "Viewing as the party on Crypt of Bones. What every player sees. Here each also sees through their own creatures. Nothing here is saved." |
| The TV's banner | "Viewing as the TV on Crypt of Bones. Framed for this screen, not the TV's. Nothing here is saved." |
| Players on no scene | "Viewing as the party. No scene is shown to players yet. Nothing here is saved.", and the same for the TV |
| A blackout | "Viewing as the party. The players' screens are black. Nothing here is saved.", and the same for the TV |
| While it loads | "Viewing as the party. Nothing here is saved.", and the same for the TV |
| Refused tap | "Read-only: nothing you do here is saved." |
| A control that is off | "Not available in a preview." |
| Chat | "Players read chat, rolls and HP changes here. The party's view has no log, so view as a player to see them." |
| HP changes | "Players read HP changes here. The party's view has no log, so view as a player to see them." |
| Recent rolls | "Players read rolls here. The party's view has no log, so view as a player to see them." |
| Name chip | "The party", with the tooltip "Viewing as the party" |
| Wait | "Loading what the party sees…", "Loading what the TV shows…" |
| Failure | "Could not load what the party sees.", "Could not load what the TV shows." |
| Dialog name | "Viewing as the party", "Viewing as the TV" |

The banner names the scene by its own name and no floor's, since the two previews may stand on different floors of it (D-261222-896). It reads the scene from the preview's own copy of the room, never the DM's (`audienceScene` in client/features/dm/preview.ts, D-261231-948), so a floor players have not reached says nothing of its Sight either.

## 5. The socket

- **The query.** `/ws?room=<id>&preview=party` or `&preview=tv`, decided before the upgrade in server/rooms/ws.ts. Only a DM's grant may open one, with no `as` beside it. Any other caller, a player or a table display among them, any other kind, and `preview` with `as` get `403 no_access`.
- **The viewer.** The socket views as `preview:party` or `preview:tv` (`PREVIEW_IDS` in shared/protocol.ts). Members get version 7 ids, so nobody on the roster can have either, and `as=preview:party` fails the roster check as any unknown member does.
- **What it is sent.** `projectState` for that id with the role `player`: no log line, whisper, roll request, creature of its own or id key, and `partyFloors` as a display gets it. The snapshot's `you` carries the role `player` for the TV too, so the page that opened the socket is what knows it draws a TV.
- **Everything else is a preview's as before:** read only, a client key of its own, the snapshot budget, and closing with the DM's grant. It stands whoever joins or leaves, where View as a player ends when its player does.
- **Presence.** A preview that opens or closes sends nobody a `presence` frame, View as a player included (D-261222-891). A player or a table display is sent a `presence` frame only when who is online changed, so a table display that connects or a member's second device is not told to them either. A DM's page is sent one each time a socket comes or goes, since its list of DM devices asks again on it.
- **Music.** The members rule (docs/design/design-v1-music.md 6.4) counts a preview as nobody, so one left open beside a TV never keeps the music going. One left alone in the room keeps no timer for it.
- **Images** come through the DM's own routes, as in View as a player. The projection names only images players may load.
- **No version steps.** The state, the ops and the snapshot's shape are unchanged.

## 6. The page

- **One preview at a time.** `ViewAsTarget` (client/features/dm/viewAs.tsx) is a player, the party or the TV, and every entry opens the one preview the Room page holds. While it has a target the DM's announcer drops what it would say, so the covered room is not read out.
- **The TV's floors.** The room store follows the party's floors when a snapshot's role is `display`. View as the TV is answered as a player, so its store is made with `display: true`, which holds through every snapshot. The party's store is not, and keeps a player's floors.
- **`DisplayScreen` with `preview`** (client/features/display/DisplayRoom.tsx) is the TV's page inside the preview:
  - It fills its box, where a TV's page fills the window.
  - It runs no wake lock, idle pointer, sound or voices, and draws none of the rows that act on the device or on a display's session.
  - Its choices start at a new TV's and are kept in memory. It reads and writes none of the display choices this device keeps.
  - An ended socket is the preview's to tell, with Try again, and never a TV signed out.
  - The strip keeps clear of a phone's notch, so the page under it has `--rvtt-safe-top` at 0.
- **Handouts closed in any preview** are kept in memory (client/features/handouts/closed.ts, D-261222-377). They were stored under the previewed id, so the DM's next look hid a handout that players still saw.
- **The Journal's read marks and folded folders** are kept in the preview's own memory (`lookSlot` in client/features/journal/store.ts). The marks start empty. The folders start as the device's own Journal is folded, as every fold in a preview does, and are never written. They were stored under the previewed id, so the next look showed as read what its player had not opened.
- **Silence.** PingController, `useAnnounceTurn` (client/features/encounter/alerts.ts) and `useTrapAlerts` ask whether they stand in a preview.
- **The board's text size is a small store** (client/lib/boardScale.ts, D-261222-376):
  - `setBoardInterfaceScale` sets the device's size, and `holdBoardScale` lays another over it until it is released. The size in force is the newest hold's, else the device's. Listeners hear a change once the new size is in force.
  - `useBoardScale` (client/canvas/useBoardText.ts) reads it in React. The label layouts of the Top-down and Isometric boards list it, and so does the key the canvases mount by, so a label laid out while the preview covers the board is laid out again at the DM's size on Exit.
  - The TV's preview holds a new TV's size (`newDisplayUiScale` in client/features/display/remember.ts) from its first render to its last. Exit, a failure and leaving the room all release it.
- **Follow me stays still.** The board's text size draws the DM's board again as a preview opens and closes. Follow me sends a place only for a move of the DM's own map (client/features/dm/camera.ts), so neither moves a player's map.
- **The TV's colors.** The page draws in the dark palette with the crest's accent, as a TV does, whatever theme and color the DM's device has (D-261222-895).

## 7. Privacy

- The DM may see everything, so no preview can leak to the DM. The risk is a preview that shows the DM less or more than players get. The preview's store holds only what the server projected for that audience, by the function a TV's socket uses, and two random tests in server/rooms/previews.twin.test.ts hold it:
  - **PV4, a preview is sent what a real display is.** Over random rooms and random play, both previews and a display get equal states, changes and live frames, and the party's page also each place a DM sends players alone, through blackouts, floors, hidden creatures, sight for each player and characters put in the party. The state also equals a real player's who owns nothing, less the log and the floors a display follows. The DM's camera goes to real displays alone.
  - **PV5, a preview is nobody.** Previews that open and close at random leave the roster, presence, the online count, the log and every frame sent to anyone else as they were.
- **Nothing in a preview reaches a real TV.** The DM's browser may hold a table display's session, from Open on this device, and Leave would delete it with every room it shows. So the menu has no such row, and nothing the TV's page draws with `preview` calls the API, navigates or stores a display choice.
- **A preview cannot act.** Its socket sends nothing but `hello`, `ping` and `time`, and the server closes it for anything else.

## 8. Keys, focus, screen reader

- No new key. The previews answer no key of the room, as View as a player does.
- **Whose key it is in View as the TV** (D-261222-374). On a TV any key opens the menu, by a listener on the window. In the preview the same window holds the banner and the DM's own dialogs, so the page asks first (`previewKey` in client/features/display/logic.ts):
  - It acts only on a key pressed in the page, on the preview's dialog, or on the body, where focus falls when a button goes. Enter and Space on Exit press Exit.
  - While another modal dialog is over the preview, the X-card or the question about what players remember, the page takes no key at all. A dialog that was open before the preview is under it, and does not count.
  - Escape closes the TV's open menu, from the banner too. Otherwise it leaves the preview, over a handout too.
- **Escape with a panel's sheet open** in the party's page or a player's leaves the preview, once no open question, menu or dialog takes the key. The preview hears the key after everything else on the page, so a question closes first wherever the focus is, except in a text field, as in the room. The DM's own panel does the same once it has become a sheet under the preview, as when a tablet turns. The preview listens for this press itself: Chrome counts the open sheet as the next thing Escape closes, then leaves it as it is, since it is not modal, and never asks the preview.
- **Back on a phone** leaves the preview, whichever it is and whether it has loaded, since the dialog registers with lib/backClose.ts as sheets do. A sheet open in the previewed page closes before it, and the DM's own sheet under it stays, with its draft. That holds too for a sheet that comes up under an open preview, as the side panel does when a tablet turns upright: its place in the order is under the preview's (the layer `preview` in lib/backClose.ts).
- **Focus** goes back on Exit to the control that opened the preview: the button in the DM panel, the DM chip for its menu, and for the search the control that opened it.
- **Screen reader.** The dialog is named "Viewing as the party" or "Viewing as the TV", the banner is a status, and the TV's own polite status is left out, so its floor and weather lines are not read as the DM's. Its turn, its date, a lost connection and a loading scene show and are not read out.

## 9. UI checklist

- The two controls in Preview are as wide as their words, and their signs stand on the text's own edge.
- The dialog fills the screen on every device. On a phone held upright the TV's page is drawn upright, as it is framed for that screen.
- The Preview group, the party's banner and the TV's strip are in the alignment sweep, at 1440x900, 820x1180, 390x844, 844x390 and 320x568, each at 100% and 130%, and at 1440x900 at 200%.

## 10. Cases

| Case | Expected | Test |
| --- | --- | --- |
| Nobody joined, View as the party | a player's page on the players' scene, named in the banner | fe-preview e2e V1 |
| Nobody joined, View as the TV | the TV's page, holding what a real display holds | fe-preview e2e V2, PV4 |
| A prepared character with a torch in the dark | both previews show it lit | fe-preview e2e V3 |
| A character out of the party there | absent from both, which stay dark | fe-preview e2e V3 |
| A hidden creature, DM notes, whispers, roll requests | absent from both | PV4, preview.party.itest, fe-preview e2e V13 |
| A disguised character's token, in sight, out of sight and unmasked | reads in both as on a player's page | previews twin unit |
| Blackout | the pause screen, a banner that names no scene, and Exit works | preview.party.itest, preview words unit, PlayerPreview unit, fe-preview e2e V4 |
| A blackout begins or ends while a preview is open | the banner's scene goes and comes back | fe-preview e2e V4 |
| A floor players have not reached has Sight on Per player | the party's banner does not say that each player sees more | preview words unit |
| A ping, Look here, the previewed player's turn, a trap on their creature, or a roll asked of them | each shows, with no sound and no vibration | previewSilence unit |
| A Journal page read and a folder folded in a preview, then a second look | new again and open again, with nothing stored | Journal preview unit |
| The TV's turn and date on, its connection lost, and a handout that loads | all show, and none is read out | DisplayScreen unit |
| A tablet turns while a preview is open, either way | Back and Escape leave the preview first, and the DM's panel stays | PlayerPreview unit, fe-preview e2e V5 |
| Players on another scene | the banner names theirs, and the group says so | DmPanel unit, preview words unit |
| A floor players have not reached | absent from both | PV4 |
| Most of the party upstairs | the TV's preview shows the upper floor at once, the party's the start floor | store.floors unit, fe-preview e2e V8 |
| The party moves down, ties, then the socket reconnects | the TV's preview follows, keeps its floor on a tie, and still follows after | store.floors unit |
| A player or a display asks `preview=party`, or anyone asks `preview=bogus`, or adds `as` | 403 | ws unit |
| The DM's grant ends, or the DM is made a player | both previews close | preview.party.itest |
| Previews open and close with Follow me on, the DM at 200% | players are sent no place, and the DM's next move reaches them | fe-preview e2e V12 |
| A table display connects, or a second device of a member | no player is sent a frame | actor.online unit |
| Music plays on a TV after the last member left, and a DM's preview opens and closes | it stops when it would have | sound.actor unit |
| The DM's own socket goes and a preview's is the last one in the room | no timer for the music until a page or a display comes | sound.actor unit |
| A preview sends an op | its socket is closed | preview.party.itest |
| Previews open and close | nobody is told, and the roster, presence and log are unchanged | PV5 |
| Every control of the TV's menu pressed, in Isometric too, with a real display signed in on the same browser | no request, no navigation, nothing stored, and the display stays signed in | DisplayScreen unit, fe-preview e2e V2 |
| The TV's preview opened again | a new TV's choices | DisplayScreen unit |
| The socket ends after the page loaded | "Could not load what the TV shows." and Try again | PlayerPreview unit |
| The DM at 200%, a token moved and hurt meanwhile, then Exit | every name on the DM's board at 200%, in Top-down and in Isometric, also after a preview that could not load | useBoardText unit, boardScale unit, fe-preview e2e V6 |
| Interface size, Theme and Volume changed in View as the party | the DM's device changes and keeps them, and nothing is sent | fe-preview e2e V10 |
| A handout closed in a preview, the preview opened again | shown as players have it, with nothing stored | HandoutPopup unit |
| Escape with the TV's menu open, from the page or the banner, also over the DM's own sheet | the menu closes, and the next Escape leaves | DisplayScreen unit, fe-preview e2e V5 |
| Back on a phone, with any preview waiting, failed or loaded over the DM panel's sheet | the preview closes, the sheet stays, and the next Back closes the sheet | PlayerPreview unit, fe-preview e2e V5 |
| The Log, HP changes and Recent rolls in View as the party | one line each on what players read there | partyRoom unit, fe-preview e2e V1 |
| Players on a scene with Sight on Per player | the party's banner says that each also sees through their own creatures | preview words unit, PlayerPreview unit |
| Escape with a panel's sheet open in the previewed page | an open menu closes first, then the preview | PlayerPreview unit, fe-preview e2e V5 |
| The same with a question open in that sheet and the focus outside it, in the page or on the banner | the question closes first, then the preview | PlayerPreview unit, fe-preview e2e V15 |
| A phone 320 px wide at 130%, also with the banner in a panel's sheet | the banner names whose view it is, whole, in its two lines | fe-preview e2e V7, V9 |
| Escape, or Exit by Enter or Space, over a handout | the preview closes | DisplayScreen unit, fe-preview e2e V5 |
| An X-card over the TV's preview | its own keys answer it, and the TV's menu neither opens nor closes | previewKeys unit, fe-preview e2e V11 |
| Opened from the DM menu or the search, at 200% and on a phone | focus goes back to the control that opened it | fe-preview e2e V5 |
| A fight and a date, on a phone with a notch | the TV's turn and date whole under the strip, with no empty band | fe-preview e2e V9 |

## 11. Decisions

- D-261222-345: the two previews share a display's projection, under ids no member can have. Rejected: a stand-in player (it would join the roster, presence and every count), a mask over the DM's own copy (it proves nothing about what players are sent), a projection kind of their own (a second set of rules to keep equal).
- D-261222-346, D-261222-371: a preview shows the players' scene and says which. Rejected: following the DM's scene (players are not there, so the picture would be wrong).
- D-261222-348: the promise that nothing is saved is about the room, the players and the TVs, and This device keeps working in View as the party and View as a player. Rejected: hiding it there (it says what it changes), copies of the settings for the preview alone.
- D-261222-365: two previews. Rejected: one for both (a TV frames the map itself, and shows a turn and a date of its own), one for each prepared character (nobody plays it, so there is no one to project for).
- D-261222-366: a `preview=` query. Rejected: new values of `as` (`as=display` means a real TV's session, and the two must not be confused).
- D-261222-367: View as the party shows no log. Rejected: the lines every player reads (the log is kept and archived for each member, so a viewer on no roster would need rules of its own), the lists' own words for having nothing (players do read lines there).
- D-261222-368: View as the TV fills the DM's screen, framed by the TV's rules for that size. Rejected: a scaled-down picture of a 1920 by 1080 screen (too small to read on a phone).
- D-261222-369, D-261222-373: the TV's menu keeps what changes the picture and leaves out what acts on the device or a real TV, and starts at a new TV's choices. Rejected: reading the choices this device keeps for a TV (they may be from another day).
- D-261222-370: the two buttons come before View as a player. Rejected: two more entries in its list of players, which hides them.
- D-261222-372: entries in the DM panel, the DM menu and, through the menu, the search. Rejected: search entries of their own (each would show twice).
- D-261222-374: the TV's page takes only the keys that are its own. Rejected: leaving out the banner's keys alone (Dismiss on an X-card would do nothing), a handout keeping Escape (it would hold the DM until the players' handout is gone).
- D-261222-375: the TV's banner is a strip above the page. Rejected: over its top (on the turn and the date), over its foot (where its menu opens).
- D-261222-376: one size for the TV's preview, by a hold on the board's text size. Rejected: applying the TV's size to the device (it would resize the DM's page behind), a value the layouts cannot hear change (labels laid out under the preview would keep the TV's size after Exit), a page in a frame of its own (the security headers forbid framing).
- D-261222-377: handouts closed in any preview are kept in memory. Rejected: the two new previews alone (View as a player hid them the same way).
- D-261222-378: the party's name chip reads "The party". Rejected: no chip (no player sees such a page), the DM's name (the DM is not who is viewed).
- D-261222-891: a preview opens and closes with no presence frame to anyone, since it is nobody in the room.
- D-261222-895: the TV's preview draws dark with the crest's accent. Rejected: the DM's theme and color, which a TV does not take.
- D-261222-896: the banner names the scene and no floor. Rejected: the floor on screen (the TV's preview moves with the party).
- D-261222-897: the dot on the party's name chip is the highlight's cream in both themes. Rejected: the soft accent, which is an amber on a light page.
- D-261222-899: one line for each place the log would fill, naming what players read there. Rejected: one text for all three (it would name chat under HP changes).
- D-261231-710: the TV's menu in the preview has no row for the map. Rejected: Fit the map by itself, a choice with one answer.
- D-261231-711: both previews wear the sign of a person, as View as a player does, and their words say whose view it is. Rejected: a sign of its own for the TV (one kind of view, one sign).
- D-261231-716: no preview sounds or vibrates, View as a player included. Rejected: the TV's alone (a player's turn would still buzz in the DM's hand).
- D-261231-717: a look starts with no Journal page read. Rejected: this device's marks for that player (they are of the DM's earlier looks, never of what the player read).
- D-261231-948: the banner names the scene only where the previewed audience is sent it. Rejected: the name always (a shared screen would show what comes next).

## As built

- `useBoardScale` stands in client/canvas/useBoardText.ts and the store in client/lib/boardScale.ts, since the end-to-end runs read that file with no React in their types.
- The TV's page is a chunk of its own, loaded ahead of time for a DM, with the shared failure notice when it does not load.
- `DisplayScreen` also takes the dialogs that were open before the preview, which are the ones under it (client/features/display/previewKeys.ts).
- The preview's store never takes an X-card, so keeping the preview to the DM's own card needed no code. A test holds it.
- The dev room answers `preview=` as it answers `as=`.
- e2e/harness.ts leaves `preview=` sockets out of its tap on the page's own socket, as it leaves out `as=`. A `page.routeWebSocket` pattern for `as=` does not match them, so a test that holds one names `preview=` too.
- The Back of a phone has a layer of its own for a preview (client/lib/backClose.ts). As a dialog's it would stand over the sheets of the page the preview holds, and close the preview before them.
- The TV page's status lines keep the role `status` and carry `aria-live="off"`, so a name on them stays allowed.
- The `LoadBoundary` around the TV's page stands inside the preview's context, so its Reload waits for what the DM's own page has not saved (client/state/roomReload.ts).
