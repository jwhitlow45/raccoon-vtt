# RaccoonVTT features

RaccoonVTT is a self-hosted virtual tabletop for D&D groups playing the 2024 rules (5.5e) on a square grid, 5 ft per square, or on hexes. It is made for phones first, and it works on tablets, laptops and a TV too. It suits a group around one table, players joining from elsewhere, or both, and a group that plays apart talks over a call of its own. One server hosts many groups at once, each in its own room. Dice roll on the server, so everyone sees the same result. Anyone can still roll real dice and type the total.

This page lists what RaccoonVTT does today, grouped by area. "The DM" means anyone who holds DM in the room, co-DMs included. [docs/design/mvp.md](docs/design/mvp.md) is the planning list: what is planned next, and what was skipped and why.

The app's Docs page (/docs) lists every written doc. To learn the tools as a DM, read the [DM guide](docs/dm-guide.md): a quick start, how to build maps and run fights, and worked scenarios.

<!-- Keep this page current: update it in the same change that adds, changes or removes a feature. -->

## Secrets stay secret

- The DM sees everything. Hidden things show translucent or dimmed to the DM.
- Players' devices receive only what the DM has revealed and what the party can see. Nothing else reaches them:
  - On the map: hidden tokens, hidden stamps, lights, monsters and map labels under the fog, the DM's fog edits before they are published, the map's other phases, and scene folders and thumbnails.
  - Ground: on a scene with fog, the build (floors, walls, doors, heights and stairs) where the party never saw or was shown it. On a scene where each player sees for themselves, the creatures and ground only other players' characters have seen.
  - Creatures: monster stats, other players' companion stat blocks, creatures out of the party's sight, and, where the DM keeps them secret, monsters' places in the Initiative order and their Initiative rolls until their turn.
  - Traps: traps nobody has found, and what any trap does.
  - Stairs, ladders and openings: ends on a floor a player does not hold or on ground they have not seen, the far end of a pair, a pair the DM hid, and the floor a pair leads to unless they hold it. Also fall cards, a trapdoor's rig, and what lies under or over a hole on a floor the players have not reached.
  - Notes and sound: DM notes, DM-only journal pages, secrets not yet revealed, the room's sound library, playlists and what plays next.
- The log never tells players what happened to a creature while they could not see it, even after it is revealed.
- The map image itself reaches players whole, and each player's device draws the fog over it. A group has to trust its players with that.

## Rooms and joining

- A room is one campaign. It holds the scenes, tokens, characters, journal, log and Initiative tracker.
- Anyone who can reach the site can create a room from the Home page. Whoever creates it becomes its DM and gets a private DM link, the way back in as DM. Save it before going on.
- Each room has a short ID, such as `K7QH-2MXA`, and a player password the DM sets, at least 8 characters. The form suggests a three-word passphrase such as `owlbear-druid-wand`, easy to type on a phone.
- Players join with the room ID and the password, then pick themselves from the player list, so a new phone carries on as the same player. Someone new joins with a name and a color.
- Anyone, DMs included, can change their own color at any time: Menu, then Members, then Color on your own row. Your pings, laser, rulers and buttons change at once. Drawings, pins and areas you already made keep their color. Here and on the join page, a color someone else uses carries their initial ("DM" for a DM, or a count when several share it) and stays pickable. The sample button and its note follow the theme: on light, orange buttons use the crest's darker shade.
  - Layout: Done stands under the help, at the end of the picker.
- The player link carries the password, so opening it skips typing it. The DM can copy or share the link, or show its QR code for phones at the table, at any time from the DM panel or Members. "Copy player link" is in the Menu too. "Show password", beside the link, is there for anyone who would rather type it.
- **Joining**, in Menu, then Members, sets how new players get in: **With the password** (every room starts here), **With the password, or by asking**, or **Only by asking**. In Only by asking the password and the player link let nobody new in, devices already in stay in, and the Player link section says the link opens the join page, where new players ask. Changing the setting updates every DM device at once.
- **Asking to join**: in With the password, or by asking, the join page shows a "No password?" card under the password card, with Ask to join.
  - In Only by asking it shows the ask card alone, and a player link opened there sends nothing and says to ask instead.
  - The newcomer types a name, picks a color and waits on a page that says "Waiting for the DM", with a spinner that reads "You asked to join as Rowan."
  - A reload, a new tab or a locked phone keeps the request, and Cancel ends it.
  - If the DM stops taking requests, the page says so, and if they turn requests back on, that card offers Ask again.
  - Until a DM answers, the newcomer learns nothing about the room: not who is in it, which colors are taken, whether a DM is online or how many others are waiting.
- When someone asks, every DM device shows a toast, "Quinn asks to join.", with Review, and the DM tab, and on a phone the Panels button, show a count.
  - A **Join requests** section sits at the top of the DM panel while anyone waits, each request with Let in and Turn away, and Turn away all when two or more wait.
  - The first answer from any DM device wins.
  - While a request is being let in, its row stays on every DM device with its buttons off, a slow one says "Still letting Quinn in…", and one that fails, such as into a full room, says why on every DM device and waits to be answered again. The words stay for about a minute, then go on every DM device, even one with the panel already open.
  - A DM device that opens the room while someone waits says so once.
  - Nothing lets everyone in at once.
- **Let in as** on each request is Someone new by default, or a player who joined before (never a former DM), for a player on a new phone. Picking a player always says what the device will get: that player's characters, tokens and whispers. While that player is online, it says so too. A typed name that matches a player's is only a hint.
- A request ends by itself after 10 minutes. A device that was turned away can ask that room again after 15 minutes. At most 8 requests wait at once from one address in a room, and 50 in a room. One address may ask 30 times an hour in a room, not counting asks that were let in, and 60 times an hour across rooms. After 20 asks in an hour, a room asks each newcomer for the human check, if the server owner turned it on, and its DM devices stop toasting each ask, saying so once.
- If asking stops working, switch Joining to With the password, or by asking, and share the player link.
- A device stays signed in. Coming back never asks for the password again.
- Home lists the rooms this device has been in, and as whom. "Leave room" in the Menu goes back there.
- Forget on Home asks for confirmation before removing a room from this device's list. Cancel, Escape and Close keep it. Forgetting leaves the room itself and this device's sign-in intact.
- The DM can kick a player, change the player password and delete the room. A new password signs every player out and stops old player links. On Members, Manage on a member's row holds Kick and Remove. In a room set to Only by asking, a kicked player stays out, even one whose let-in was still finishing when the kick came.
- Creating rooms is limited: a few per address a day, 20 a day across the site, and a storage limit per room. The server owner can turn on a free, usually invisible human check (Cloudflare Turnstile) on the create form.
- Wrong passwords meet growing delays. Guessing cannot lock a room's players out. After many wrong passwords in an hour, joining that room with the password needs the human check, if the server owner turned it on.
  - A join that the server refuses for too many tries reads "Too many tries. Wait 30 minutes and try again.", the wait coming from the server, since the same refusal also meets a right password after 30 joins from one address in an hour or 60 joins in the room in an hour. A DM link or invite refused because the room is full does not count as a join.
  - A newcomer with the right password at a room of 50 members reads "This room is full. Ask the DM to remove a player who left, then try again." on the name step, which stays so Join works once a place is free.

### DM devices and co-DMs

- Opening the DM link on a device makes it a DM device. A new device asks who it is: "This is me" carries on as the same DM, with the same whispers and undo, and a new name joins as a co-DM. A player can never be picked there.
- A DM device can show a one-time QR code, good for 10 minutes, to add another device.
- A DM link or co-DM invite opened at a full room, to join as a new DM member, is refused without spending the invite, also when the room fills while the claim runs. The claim page says the room is full, keeps the link in the address bar and offers Try again, so the same link works once a seat frees, until an invite expires. Try again sends the name the co-DM typed, or the member they picked, again, so they do not type it twice.
- The DM devices list under Members shows every DM device and table display, which are online, and Sign out for each. The DM can also take DM away from a co-DM.
- Replacing the DM link signs out every other DM device.
- "Enter a DM link or invite" on Home works in the installed iPhone app, which cannot open links itself.
- If every DM device and the DM link are lost, the server owner can make a new DM link from the command line.

### Room limits ([design](docs/design/design-v1-player-limits.md))

- Each player has limits of their own on what they add, counted over only their own things that they can see. Reaching one, a player reads which limit it is and what to remove, in the toast after "Not saved.", or in Add a companion as the form's red line, without "Not saved.":
  - On a map, its floors together: 33 tokens of their characters and those characters' companions ("You can have 33 tokens of your own on this map. Remove a companion first."). A creature the DM lends them doesn't count.
  - On a map, its floors together: 20 areas on creatures ("You can have 20 areas of your own on creatures here. Remove one first.").
  - On each floor: 40 other areas ("You can have 40 areas of your own here. Remove one first.").
  - On each floor: 400 drawings and kept rulers ("You can have 400 drawings of your own here. Remove one first."), with 40,000 point values between them ("Your drawings here can hold 40,000 point values. Remove one first.").
  - In a fight: 40 rows of their own creatures and characters ("You can have 40 rows of your own in this fight. Remove one first.").
- Only adding meets a player's limit: a new thing, an Undo that brings one back, and putting an area on a creature or taking it off. Moving, climbing and editing never do, so a player the DM gave more companions than their limit is refused only their next add.
- A player can't add their own creature to the fight while the DM has it hidden: "The DM adds a hidden creature to the fight." The DM adds it, and "Reveal hidden combatants on their turn" decides when players see it.
- A player adds at most 2,000 new things in 30 minutes, rows, conditions and asks included, and a DM 20,000: "Not saved. You are adding things very fast. Wait a few minutes."
- The DM's own limits, such as a scene's 500 tokens and 200 areas, count only what isn't within a player's limits, so players' things never use up the DM's room, on whichever floor of a map they lie. They refuse only a change that adds to what they count, so hiding something, handing a character on and deleting always go through.
- **Size limit**: a room holds up to 11 MiB, and each scene 6 MiB, of everyone's things together.
  - The DM's own things also stop at 8 MiB in the room and 3 MiB in a scene. That count leaves out what players' own limits hold (their tokens, areas, drawings, rows and asks) and their companions' stat blocks. Their characters, chat and rolls do count there. The DM's new things, edits that add, and an Undo or Redo that brings something back then read "Not saved. The room is full. Delete scenes you are done with, Per player ones first, or journal pages and drawings you no longer need." or "Not saved. This scene is full. Delete drawings, walls or creatures you no longer need from it.", while the DM's moves, turns, HP, conditions, rolls, chat, hiding, showing and locking go on.
  - The room keeps room for what the players add. The DM's new things and edits that add stop that much sooner than a player's, both counting room for six players' maps on every Per player scene, so Per player scenes and the DM's new things and edits never use up the players' room to add. The kept room holds 1 MiB for the players' own play and what the creatures, characters, shared log and roll requests each player gets count toward their limit. With "Who can move any token" set to "No one", or to "Chosen players" with nobody chosen, and "Players can apply damage and healing" off, that is 2.25 MiB for up to 7 members, 2.5 MiB from 8, 2.75 MiB from 25 and 3 MiB from 42. With either on it is 2.75 MiB, 3 MiB from 15 members, 3.25 MiB from 32 and 3.5 MiB from 49. A player's own rolls, asks and rulers take their own share, so each player keeps more than 0.75 MiB of it less what those take. The DM reads "Not saved. The room is full: it keeps the rest for what the players add. Delete scenes you are done with, Per player ones first, or journal pages and drawings you no longer need." Turning on "Who can move any token", which "Chosen players" does once someone is chosen, or "Players can apply damage and healing" keeps more, so in a room at the DM's limit the change is refused in those words. A player who joins may leave the DM past it, which stops only the DM's adds. The DM's Undo and Redo only put back what the room held before, so they go past the kept room to a player's limit, while the DM's own 8 MiB and 3 MiB still hold them.
  - New things and edits that add stop 512 KiB short of the room's 11 MiB and 256 KiB short of a scene's 6 MiB, while moves, turns, HP, conditions, rolls, chat, hiding, showing and locking go on to the limit itself, so play goes on once nothing new fits. Past it, every change that adds is refused, and deleting always works. A player reads "Not saved. The room is full. Delete a drawing or area of yours you no longer need, or ask the DM to delete scenes they are done with." or "Not saved. This scene is full. Delete a drawing or area of yours you no longer need, or ask the DM to clear some of the scene.", and the DM reads the DM's words above once the room is past the players' line by the DM's count, which can come a little before or after a given player is refused. A companion's or character's stat block save the room has no space for reads "Not saved. The room is too full to save this stat block. Ask the DM to delete scenes they are done with, then save again." for a player, and a DM reads it as "Not saved. The room is too full to save this stat block. Delete scenes you are done with, then save again." The words show at the top of the stat block editor, scrolled into view.
  - A refused Undo or Redo gives the same words after "Could not undo …:".
  - Hiding or showing a creature, a group, an area or a creature's name, and locking or unlocking a creature, go on past the DM's limits and the kept room to the room's limit itself, as moves do. So does the DM's Undo or Redo of them, with a fight row shown or hidden in the same step, whatever the creature numbers did since. A DM in a full room can still reveal a hidden creature. Hiding a name numbers the creature among the names players read ("Unknown creature 2"), so the Undo of that hide puts its earlier number back too and meets the limit as an edit does. The Redo of a name reveal meets the limit as an edit does too, since it numbers the creature again.
  - A fight's start sets no room aside for its turn history or its walks. The walks of the turn under way count in one fixed share of about 0.3 MiB, fight or not, and the fight's history counts toward neither limit.
  - A room whose saved size passes 17 MiB, such as one restored from an old backup, drops its oldest log lines only the DM reads that the log archive already keeps, then its oldest turn history steps, until it fits. The DM's log then starts after the last line dropped, and Show older brings those lines back from the archive.
  - While "Players can apply damage and healing" is on, each creature's and character's HP, life and damage types count at their largest toward the room's and each scene's limit, about 200 bytes more each.
  - Counts have a line of the same kind for everyone, such as 2,150 tokens a scene and 4,000 Initiative rows: "Not saved. This scene can hold at most 2,150 tokens."
  - While the room is over it, a DM device shows "This room is over its size limit by 2 MiB. New things and edits that add to it are refused until that much is freed." as a toast when it loads the room, and again on a later load once the number has changed. A table display never shows it.
- **Storage limit**: a room stores up to 1,024 MB unless the server sets another limit (see Images and art). At the limit it still takes deletions, and any other change reads "Not saved. The room is at its storage limit. Ask the DM to free some space." for a player and "Not saved. The room is at its storage limit. Free some space in the Library, then try again." for the DM. A stat block save there reads "Not saved. The room is at its storage limit, so stat blocks cannot be saved until the DM frees space. Deleting a stat block still works." for a player, and the DM's reads "until you free space" in place of "until the DM frees space".

## Phones, tablets and connection

- Every change shows on every device at once, and your own edits show before the server confirms them.
- The connection mends itself. A dead connection is noticed within about 35 seconds. The app reconnects when the phone wakes or the network comes back, and catches up without a reload. Music and background sounds that a server restart cut off load again on their own once the room reconnects, and the Sound panel reads the server's sound switch again, so a restart that turned sound files on or off shows without a reload. Edits made offline are sent once it is back. A burst of large edits, such as two Builder rooms on a large map, goes out at the pace the server takes it, so every edit lands within a few seconds.
- A small dot shows the connection. A banner appears only after a few seconds offline.
- A page left open across an update of the server may refuse what it adds with "Not saved. This page is out of date. Reload it and try again." or "Not saved. This page is out of date. Reload it, then add that again.", and a reload sets it right.
- Work made offline, or in an editor left open a long time, is saved once when it goes out. If the server still can't take it, the page says "Not saved. That could not be added. Try again."
- A change the server fails to handle is refused with "That change could not be made: something went wrong on the server.", and the connection stays up, so the next change goes through. A device whose changes fail like this three times within a minute shows the third refusal too, then is disconnected and reconnects by itself.
- A change the room cannot store is refused with the same words. Every device in the room reconnects once by itself, as after a server restart, so Undo history is cleared, and everyone's other changes still land.
- On a short screen, a notice that lasts (Reconnecting, the Starting view bar, a part that did not load, "Viewing as") keeps to one line, its buttons in the same row and More to read the rest, so it never stands over the toolbar. Where even that leaves no room for a row of the tool's options, the options stand over it.
- Other people's token drags move live, with their name over the token in their color.
- One finger uses the current tool, and with the Select tool a drag on empty map moves the map. Two fingers pan and pinch-zoom. With a mouse, the wheel zooms at the pointer, as two fingers on a trackpad do, and pointing at a token shows its whole name. Nothing needs a long press.
- Wheel and keyboard zoom wait until a token drag ends, so its grabbed point stays under the pointer.
- When the top bar is short of room, "Players see black" becomes an outlined crossed-eye icon in the DM badge's place. Its accessible label still says who you are and what players see. It opens the DM menu, whose first items are End the blackout and Show players <scene>.
- **The top bar gives way in a fixed order** as it fills, and gives everything back as soon as there is room again: when a fight or a blackout ends, a chip's words get shorter, or the window widens.
  - Search goes to its icon first and stays on the bar from 900 px up. Below 900 px it starts as its icon and, as the bar fills, moves to the field at the top of the Panels list.
  - Then, from 900 px up, in a fight the turn chip's next faces drop from five to three, the clock chip leaves, Now playing shrinks to its icon, Players see black becomes the crossed eye, the DM chip keeps its dot, Now playing leaves, Full screen leaves, the Phase menu leaves, Floor shrinks to its icon, the next faces go, the gaps tighten, View and Floor fold into the Menu, and the speaker leaves.
  - What leaves the bar is in the DM menu: Volume first, under This device, and Time and Now playing at its end. Map phase is always there on a scene with two or more phases. A player's You menu holds Volume before X-card. W and the Menu still reach Full screen.
  - On a cramped bar the turn chip then cuts the acting creature's name, and drops it, with the whole name shown on hover or focus. An overrun timer shows only the time past it, such as "+1:25", and keeps its name "Turn time is up, 1:25 over".
  - On a player's own turn, if the bar is still short of room, the words "Your turn" leave the chip while End turn stays. A screen reader still hears the turn arrive.
  - On the tightest bar during a blackout, the crossed eye drops its caret to take the dot's width, keeping its name and tooltip.
  - Undo, Redo, the Search icon, the turn chip's round, face and timer, Next and Fit never leave.
- Tapping a token opens its action bar.
  - On a screen 600 px or wider, or a phone on its side, it opens as a window at the bottom right of the map instead of under the token.
  - Drag it by its header, or by the grip at the header's start ("Move window"). With the grip focused, the arrow keys move it, and Shift moves it further.
  - On a computer, drag the round handle at its free corner, or an edge beside it, to resize it ("Resize window"), and with the handle focused the arrow keys resize it.
  - It scrolls inside when it is smaller than what it holds.
  - This device remembers the spot and the size for every token's window, and the reset button left of Close ("Reset window position and size") puts both back.
  - Beside a phone's sideways sheet it narrows, and where it would be too narrow it folds into the sheet's header.
  - "Fit the map" keeps the map out from under it.
  - On a phone held upright it rests as a strip at the foot of the map with the token's name, AC and HP, a Damage or Heal switch, the HP entry and the actions used most that fit, such as Conditions and Roll. It stays put as you pan, so every token can be brought above it, and as it opens it moves the map just enough to keep its token in view.
  - On a screen too short for either, it opens taller, over the Multi-select bar and if need be the toolbar. Close it to reach the toolbar again.
- On a phone held upright, Expand, just left of the action bar's Close, opens the whole bar and moves the map so the token stays in view above it.
  - Collapse rests it again, and so does Multi-select, so the map is free for picking tokens. Each is a chevron with its name beside it where the resting bar has room for it and the token's whole name, as on a phone at the 85% interface size, and else the chevron alone, its name shown on a long press.
  - Conditions in the resting bar opens the bar with its grid, and closing the grid rests it again. A roll card that comes meanwhile leaves the grid open, and the bar opens again with it as the card goes.
  - A token dropped under the expanded bar moves the map once so it stays in view. A bar you open afresh rests. On a screen too short to expand, the resting bar scrolls to everything else.
  - While you type an HP change, the line under the name says what Apply will do, a kept Critical Hit and who it leaves out included, or why it cannot, and a longer message shows just above the bar.
  - Toasts keep above the resting bar, and where the map above it is short, a new toast shows as one line over the top bar, its button whole, and a tap on its words shows all of it, its time held until Close or Escape.
  - A phone's open sheet bounds the toasts the same way. In the very short sheet the toasts' place holds that one line too, and a tap on its words shows all of it until Close or Escape, with the sheet left open. A toast that waited there unseen when the sheet closes shows over the map as a new one.
  - Beside a sideways sheet the keyboard raises over the top bar, the one line keeps to the map left of the sheet. Where a sheet covers the one line's place, as a bottom sheet that fills a page the keyboard shortened, and in the very short sheet while the keyboard is up, the toasts wait until it closes, their time starting as they show, so a toast never hides under a sheet or moves the field you type in.
  - When an open menu takes Escape, including while its button holds focus, Escape closes the menu first and leaves the toast expanded. While it shows, the fight's alerts row that stood over the top bar moves into the resting bar's header, and goes back as the toast goes.
  - A toast that comes while the expanded bar's header stands where the toasts show starts just under the header, so Close and Collapse stay in reach.
  - The fight's alerts stand over the resting bar only where all their cards leave a band of map above it, else as their one row.
  - Layout: The whole bar is up to about two thirds of the screen. The toasts stay 60 px above an open sheet, and where under 44 px is left there, or beside a sheet held sideways, the newest shows as that one line and the older ones wait, their time starting as they show. With the on-screen keyboard open the sheet stands on it, and the toasts keep 60 px above that. With no sheet open they keep 8 px above the keyboard, and above the tool's buttons where those stand on it, and show as the one line where that leaves under 44 px.
- The action bar opens with a summary: AC, HP, then Speed after its footprints and "PP" for Passive Perception, as the token panel's quick numbers show them, for a creature whose stats you have, then the HP entry, then for the DM a monster's or NPC's six saving throws and its resistances, immunities and vulnerabilities from its stat block.
  - On a phone held sideways, a window made shorter than 300 px, or a screen too short for the whole bar, such as a small phone held upright at a larger interface size, the bar keeps AC, HP and the HP entry at the top, and "More stats" holds the rest. A phone held upright keeps one layout whichever token you tap, with Apply in view.
  - "Stat block" opens the whole block in the token's panel, with the action bar still open beside it on a wide screen or a phone on its side, except where the panel fills a very short screen. "Details" sits beside it.
  - A player's own character ends the summary line with a small "Sheet" link, named "Open the sheet", as the token panel's numbers do.
  - Where the summary does not fit on one line, Speed, PP, the "Sheet" link and the elevation, which a narrow window shows at the line's end, go together onto a line of their own, and where the saves do not, they wrap three and three, so nothing stands alone on a line. A Speed with several modes that do not fit on one line keeps its last mode beside PP, and what follows PP, such as Init or the "Sheet" link, stays on PP's line where it fits.
- The action bar's buttons come in rows.
  - On a phone held upright the resting bar shows what fits of these, Undo move as its arrow in Roll's place, and Expand shows them all.
  - Go up or Go down (see Several floors), Undo move (for players), Doesn't count and the door lead on a line of their own when they apply.
  - Then come Conditions, Hidden and Multi-select, always together on one line, then Roll (for the DM and the token's owners), Uses, and Light on a scene with party vision or while the token carries a light.
  - Uses leads with a lightning bolt in these rows, and keeps its word alone in the resting bar, where an icon would push another button out. Conditions and Multi-select keep their words alone, since an icon would cost the rows a line on a small phone.
  - Uses shows for the DM and a creature's owners when it has something to spend: Legendary Actions, Legendary Resistance, a recharge or X/Day ability, Regeneration, class resources or spell slots. It opens the creature's uses above the button rows, where Conditions opens its grid, and one tap closes either.
  - A monster whose stat block is still loading holds the button's place, so Light and Attach never jump.
  - The last row holds Locked, Duplicate and Delete for the DM, or Dismiss for a companion's player.
- A tap on empty map closes the action bar. Panning, pinching and holding a finger down to ping leave it open.
- The fight's alerts and a docked action bar share the right of the map without covering each other.
  - Where there is no room for both, the alerts show as one row naming the most pressing one and how many more wait, and its tap hides the bar and shows them. A column that cuts its last card short, such as on a phone held sideways, says "Scroll for more".
  - Where the tool's options leave the alerts too little room for one whole card, as on a small phone with the Ruler, the same row stands for them, clear of the tool's buttons and of End turn.
  - Its tap opens a roll waiting for your answer, or shows the alerts over the tool's options until you tap elsewhere, and opens the alerts over the screen where the column has no room, until you tap Close, press Escape, go Back or press a card's button that opens a panel, such as a trap's Save and damage. A card you unfold in the column that no longer fits there opens the same way, over the tool's options or over the screen, so it stays in view.
  - A label's, pin's, light's or trap's pane opened as a bottom sheet folds the alerts away until it closes, so its header and Close stay in reach, and their row sits on the pane's top edge where there is room for it, and a tap on it closes the pane and shows them. A toast that comes while such a pane is open starts just under the pane's header, and one already showing at the top moves there as the pane opens.
  - A toast shown at the top while the phone is held sideways moves below all drawn cards as the phone turns upright, or stays above them where no toast row fits below.
  - A trap's toast, which comes with its own card, takes its place below all drawn cards as its card shows, or above them when no toast row fits below.
  - A toast already showing as a creature's turn starts follows that same rule once the turn's card or death save card shows, so the card's Show and words stay in reach.
  - A toast that comes while one at the top reaches down past the drawn cards starts under that toast instead, so neither covers the other's button.
  - Turned sideways with a pane open, the toast under its header moves to the top of the screen, or below all drawn alert cards, where a toast row fits.
  - Where toasts would run down over the tool's buttons, as on a small phone held sideways at 130%, the oldest whose words stay in the log and that have no button give way first, such as whispers, while a refusal or error the log does not keep stays. Past three toasts, only an older one of those gives way, so refusals, errors and toasts with a button all stay, and the stack scrolls where it runs past its room.
  - The rest scroll in the room left, the newest in view, so a trap's Save and damage always takes a tap, and a tap beside the scrolling toasts still reaches the map.
  - A screen reader hears each toast once, as it comes, even when it moves, and an alert that comes while the alerts are folded away names a trap only once.
  - On a wider screen the same pane, opened as a card by its thing, keeps left of the alerts, and where the screen leaves it no room beside them the alerts show as their one row, which the pane keeps under and whose tap closes the pane and shows them, so a trap that goes off while its pane is open never covers the pane's header, Close or sections.
  - Where the top bar leaves the pane too little room, as on a small phone held sideways at 130%, the pane stands over the top bar, so its header and Close stay in sight and take a tap.
  - The action bar keeps clear of notices that last, such as Reconnecting or the Starting view bar.
  - A creature's turn card never puts the alerts into their one row or moves the bar: under 600 px wide, or where it would not fit above the bar, it folds to one row, "Adult Red Dragon's turn: 3 uses", with Show, and where even that row would meet the bar, it waits in the creature's tracker row and bar instead.
  - A turn card opened with Show stays open over the bar: it stops above the bar and scrolls, with "Scroll for more", so the bar's Apply and End turn still take a tap.
  - Layout: Toasts keep 8 px left of a docked action bar, and the one line over the top bar, where the keyboard raises the bar there, keeps 12 px. On a phone, a toast that comes while the alerts show cards starts 8 px below all drawn cards, a creature's turn card included, so it clears their buttons. If less than 44 px remains below them, it stays above the cards, which reserve at least an 8 px gap below the toast.
- A toast that has no room below the measured alerts stays above them.
  - Layout: The cards immediately clear its bottom by at least 8 px.
- Alert cards keep their pushed position when only a toast expires. A change to the shown cards, the lane layout or the interface size resets that position to the current notices.
- A toast action keeps keyboard focus when the toast moves under a pane header or between stacks. A toast moves below its own alert card even when an older, shorter toast remains above it. The card starts below that older toast, leaving its buttons clear without moving the toast already being read.
- New toasts join the stack still on screen after its alert card, pane or expanded bar closes. They do not start another stack over the toasts still being read.
- On a phone held upright, an open sheet folds the token's action bar and the fight's alerts into one row on the sheet's top edge: a button with the token's name, its Close, and one button that names the most pressing alert and how many more wait. The token's name closes the sheet and brings the bar back as it was, a half-typed HP entry included. The alert button closes the sheet and shows the alerts, or opens a roll waiting for your answer. Where the screen is too short for that row, its buttons sit in the sheet's header.
- The fit button in the top bar ("Fit the map to the screen") brings the map back into view. A pinch anywhere but the map never zooms the page.
- Full screen gives the room the whole screen, without the browser's bars.
  - On a computer, Full screen at the end of the top bar turns it on, and Leave full screen, in its place, turns it off. W does both, for the DM and players.
  - Menu, This device has a Full screen switch, so a tablet or an Android phone has it too.
  - None of these show where the browser can't go full screen, such as Safari on an iPhone.
  - Where a narrow window leaves the top bar no room for the button, it waits until the window is wider, and W and the switch still work.
- On a Mac, full screen moves the window to a Space of its own, as the window's green button does. In Chrome and Edge, Escape keeps closing what is open, and holding Escape leaves full screen. In other browsers Escape leaves full screen first. The browser's own full screen, from F11 or the green button, is separate: Full screen still hides what the browser shows there, and leaving goes back to it.
- Android's Back button and the Escape key close an open sheet, handout or action bar before they leave the room. While the token's panel shows that token, they and the bar's Close put the bar away and keep the token in the panel. With the bar away, Escape lets go of the token.
- On a phone, panels open as sheets from the bottom, and the toolbar names each tool under its icon, as it does on any touch screen.
  - On a tablet held upright, the sheet is no wider than a dialog and stands in the middle of the map, with the token's actions and the fight's alerts on its top edge as on a phone.
  - On a screen 900 px or wider, panels are tabs in a side panel, in one row: the most used first, as many as fit, then More, which lists the rest.
    - Each tab shows its panel's icon, which leaves room for four, and names it on hover and keyboard focus.
    - A panel opened from More shows its icon and name on More, or its icon alone where the name would not fit, and the tabs never move.
    - On a touch screen, such as a tablet or a phone held sideways, the panel's name shows above it whenever the tabs show its icon alone, so no one needs a long press to learn which panel is open.
    - A count on a panel inside More shows on More too.
    - Hide panels at the end of the tabs, or the S key, hides the side panel, and Panels in the toolbar brings it back. This device remembers the choice.
    - A short screen, such as a large phone held sideways, starts with it hidden, unless a panel is open as the phone turns, which then stays in view and comes back as a sheet when it turns back.
  - Each panel opens scrolled where you left it, whether you come back by its tab, More or a link, in either of two panels, or in a phone's sheet. The Token and Dice panels do so for the token they showed, and open at their top for another.
  - The toolbar scrolls sideways when its tools do not fit, and with a mouse the wheel scrolls it.
  - On a phone held sideways, Hide in a panel's header tucks the panel away with its place kept, and Panels brings it back.
  - A panel's button that places something on the map, such as Add and place, leaves the side panel's panel open, so a tablet turned upright shows it as a sheet. One that waits for a tap on the map, such as Place a token or Pin to the map, keeps it tucked away behind Panels instead, with the map and the tool's options in view.
  - Where the screen is too short for a panel beside the map, it opens over the whole screen, with the token's actions and the fight's alerts as buttons in its header, and the room's notices, "Your turn" and messages between the header and the panel.
- Two panels, at the top of More, shows two panels at once, one above the other, such as Initiative above a token's stats, or for a player their character's page.
  - The tabs pick the top one. The bottom one starts on Token for the DM and Characters for a player.
  - The bar between them names it: press its name to pick another, or use Swap panels or Close, and drag the bar, or move it with the keys, to share the room.
  - A link that opens a panel, such as Stat block, Details or a pin's page, leaves an open panel where it is and otherwise opens in the other pane, so the panel you are reading stays.
  - This device remembers the two panels and where the bar sits, for a DM and for a player.
  - A side panel too short for two shows the top one until there is room, and a phone shows one panel at a time.
- From 900 px up, drag the side panel's left edge to widen it, from 360 px to 640 px, as far as the map keeps 600 px, so a window under 960 px keeps the panel at 360 px.
  - Reset width, beside Hide panels, or a double-click on the edge puts it back.
  - With the edge focused, Left and Right resize it, and Home and End give the default and the widest.
  - This device keeps the width.
  - A narrower window draws the panel narrower until there is room again, and the top bar gives way as the map narrows and brings each part back once it fits.
- Swipe a sheet down to close it: from its header at any time, or from anywhere on it once it is scrolled to the top.
  - A short grabber at the top of a sheet shows that it swipes, in the design picked in This device, and fills with your color and stretches as you pull it, fully when a slow release would move it.
  - A sheet holding unsaved input keeps the handle from filling completely toward closing, while expanding or stepping down still fills it.
  - A slow swipe settles on the nearest place: past halfway down it closes, and short of that it springs back. A quick flick down closes it at once.
  - Panels, the menus and pickers that rise from the bottom (such as a scene's menu, the monster filters and Request a roll), the X-card, and the label, pin and light panes all close this way, and a roll request swiped down waits for later, as Later does.
  - A sheet holding something you typed and have not sent or saved, such as a chat message or an encounter being edited, springs back and stays open.
  - A sheet on the right of a phone held sideways keeps Hide and Close.
- Swipe a panel up from its header to fill the screen, as a video app's comments do, or use the Expand sheet button that Tab reaches in its header (the up arrow, with a mouse). From there a short swipe down brings it back to its normal height, a long swipe past halfway to the bottom or a quick flick down closes it, and a slow swipe between the two settles back at the normal height. Each panel opens at its normal height.
- With a mouse or trackpad on a window under 900 px, a sheet that swipes shows a small up arrow and down arrow beside its grabber.
  - Up (Expand sheet) fills the screen.
  - Down brings a full sheet back to its normal height (Shrink sheet) and, from the normal height, puts the sheet away as a swipe down does (Put away sheet). A sheet with something typed in it stays, as it does for a swipe.
  - Menus, pickers and panes at the screen's foot show Down only, and on a roll request it is Put away roll, which waits for later as Later does.
  - The strip around the grabber also drags with the mouse, as a finger swipes. A drag on the title or the content selects text as before.
  - A touch laptop keeps its swipe too, and only one of the two moves the sheet at a time. A touch-only phone shows no arrows.
- Swiping right in a panel goes back.
  - Swiping back keeps the live page's radio choices unchanged.
  - Swipe right in a panel to go back, as its Back at the top left does: from a panel to the list of panels, with focus where Back puts it, and from a page inside a panel, such as Members or a journal page, to the panel.
  - The panel's page follows the finger under its header, over where Back leads, the list of panels or the panel's first page, dimmed until the page has gone. Where that panel is very long (over 2,000 elements, as a full Initiative list is), the swipe shows the plain dimmed panel there, not a picture of it.
  - Past half its width, or with a quick flick right, it goes back, and short of that it springs back with nothing changed.
  - The first movement decides: a swipe that starts up or down stays a scroll or a sheet swipe all the way.
  - A swipe that starts on something that scrolls sideways and is not at its left edge, such as the quick dice or a wide table, scrolls it instead. Sliders, text fields, selected text and a held roll button keep their own drags too.
  - A swipe that starts at the screen's left edge stays the browser's or the phone's own Back.
  - A panel holding something you typed and have not sent or saved springs back and stays, as it does when swiped down.
  - Reduced motion goes back or springs back at once, with no slide.
  - A mouse never swipes back.
- On a phone, whatever you type in rides on the on-screen keyboard: its foot stands just above the keyboard, it grows no taller than the room left above it, and the field you type in scrolls into view with its buttons, such as Lay on Hands' amount with Spend and Cancel, or the HP change field with Apply.
  - That holds for a sheet and the row on its top edge, a sheet on the right of a phone held sideways or over the whole screen, a dialog such as Add a class resource, the token's action bar with its HP entry and its Uses drawer, the tool's options, a roll request card at the foot, the fight's alerts, a label's, pin's, light's or trap's pane, and a pop-up, which opens in the room above the keyboard.
  - A scroll of your own while you type is left alone, a tap on a button such as Spend lands with the keyboard still up, and once the keyboard closes everything goes back where it was.
  - Where there is too little room for the field and its buttons, as on the smallest phones or a phone held sideways at a larger interface size, the sheet, the dialog or the token's window takes the whole height above the keyboard, over the top bars, the dock's buttons join the sheet's header, a dialog's title steps out of sight and a pop-up's title and "Scroll for more" go, all until the keyboard closes.
  - While you type the room never turns sideways or changes its layout, even where the browser makes the page shorter.
- On a phone, the DM's setup tools (Add token, Pin, Trap, Map builder and Line up grid) sit behind Setup in the toolbar, which then shows the one in use. Their keys still pick them directly. On a computer all eleven tools stay in the toolbar. On a phone held upright the tools share the whole row up to Panels, so a player with few tools, such as with drawing off, still has them end where Panels starts.
- A tool's options take one row.
  - On a phone held upright it sits above the toolbar.
  - On a phone held sideways it shares the toolbar's row, so the map keeps its whole height, and where the tools and the options do not fit side by side the toolbar shows Select and the last tool you used, whose second tap opens every tool.
  - On a computer it floats above the toolbar.
  - What does not fit the row waits behind ⋯ (More options), and a wider screen shows more of it.
  - Choices with many values, such as the drawing tool, a color or an area's shape, show their value on a button that opens a small pop-up above the row, and the map stays live under it: two fingers still pan and zoom, and a tap on the map closes it without drawing or pinging.
  - Buttons that show a value, such as an area's shape, add their icon where the row has room.
  - The tool's hint or reading floats above the row on one line, and a tap shows all of it when it is cut.
  - A device whose main pointer is a mouse or trackpad reads "Click" where a phone reads "Tap", in every line of the app that words it that way: the options line and its "options hidden" line, the Area tool's casting hints, Multi-select's help, the second press of a Delete, Clear or Stop button ("Click again to delete"), the help and note lines under a control, toasts and refusals, the shortcut sheet's rows and the descriptions a screen reader reads. A word is never changed inside a name, so a pin page called "Tap Room" keeps its name. Lines quoted in this file are the phone's words, with the computer's noted where they stand out.
  - A button that asks for a second press, such as Clear all, Fog all and Reveal all, shows its whole question when it stands behind a tool's ⋯, with the pop-up as wide as the question so no word is cut off. Pressing it the first time moves nothing.
  - A wait there, such as "Finding the way…", "Checking players' remembered map…" or "Looking for a grid…", is muted with a small spinner and keeps the line's place, so nothing over the map moves for it.
  - A refusal or a failure, such as "No grid found.", reads in the warning color, and the green says only that something worked.
  - A second tap on the active tool hides its options, and another brings them back, while the tool stays in use. For a tool behind Setup or the tool menu, picking it again there does the same.
  - While a task is under way, such as an area not yet placed, a small "options hidden" line stays, and a tap on it brings them back.
- With a keyboard, the key of the tool in use shows its options if they are hidden and goes to its next main choice: Area's shape, Draw's drawing tool, the Ruler's Straight or Walking, Fog's Clear fog or Add fog, the builder's mode, Add token's blank kind and the Trap's zone.
  - Shift with a letter key goes back, and a held key moves once.
  - A drag in progress keeps the choice, and so does anything a change would lose: a shape, a room or text not yet finished, an area from a spell, or a label being edited.
  - Select, Ping, Pin and Line up grid have no such choice.
- Panels are listed with the ones used in play first, in an order that never changes with use. A DM's phone list and the side panel's More group them under In play (Token, Initiative, Dice, Log, Journal, Areas), Run the table (DM, Scenes, Sound, Time) and Prepare. A player's list has no groups, and Sound and Time follow Areas for them.
- A page inside a panel, such as a journal page, a character's page, a monster's stat block, an area's damage page, the encounter editor or a Menu page like Members, puts its own name at the top, with a back button that says where it goes, such as "Back to Journal".
- Add to Home Screen installs it as a full-screen app on an iPhone. The screen stays awake during a session.
- The app's icon is a raccoon face on a white rounded square, the shape of an iPhone app icon, in the browser tab, on the Home Screen, on Home and About, and over the docs.
- Phones load a smaller copy of each map, and the map redraws only when something changes.
- A page reloads itself once when the server's change format is newer than the page's. The server sends its version as the room opens, and a page on a lower one shows "RaccoonVTT was updated. Reloading…", waits until its changes are saved and no new creature is still waiting on the server's answer, and reloads. A page that cannot keep a record for the tab does not reload. If the reload brings the same old code back, as a cached page does, it does not reload again for that version. An update that changes only the page's code reloads nothing.
- A panel that cannot load, offline or after the site was updated, says so inside itself, and the rest of the room keeps running. Its Reload waits until your changes are saved and the connection is back, and opens the panel again. The SRD monster list and stat blocks offer the same Reload when they did not load.
- A map or token image the server refused for reading too many images in a minute is asked for once more after the server's wait (or a second after a failure the server then answers fine, which a map whose bytes arrive but will not decode gets too), so a device that opened the room cold gets its images back without a reload. A map that is refused twice says "The server asked this device to slow down. Reload in a minute." in its toast, where any other failure still says to check the connection.

## Scenes and maps

All of this is the DM's.

- A room holds many scenes. The DM moves the players to a scene, and can prepare another one privately while the players stay where they are. The Scenes panel marks the players' scene "Players here". Each scene's row says whether it has a map image, its size as its Size and view summary says it (the whole hexes a hex scene holds, not its steps), and whether fog is on.
- A new scene is a Battle mat (a blank grid with a background color), a Map image, or a Builder scene. Its **Grid** row picks Squares, Hex rows or Hex columns. "From a Universal VTT file" brings in a whole map (below), and a Builder scene can start from a generated dungeon (below). Cancel folds the new scene form away, and during an upload it stops the upload and keeps the form. Each new scene starts on what players see of it, the room's choice or "Like" the scene on screen (Fog and vision).
- **A scene's settings**, under New scene, start with the scene's name under **This scene** and gather the rest in seven groups by what the DM is doing: **Floors** first (see Several floors), **Light and weather** (the light, **Light per phase**, and the weather), **Scene sound** (the scene's own sound, while the server offers sound files), **Fog and vision** (Players see, Sight, who sees for themselves and **Sight sources**, the **Switches** fold of Fog and Party vision, and Copy to other scenes…), **Map and grid** (the map image, its phases, the grid lines' look, **Grid shape**, Line up the grid, Find the grid and the **Square count**), **Walls and movement** ("Walls and ledges block players' moves", Automatic walls, Open the builder and Clear the build) and **Size and view** (size in squares, or in feet steps on a hex scene with the hexes it holds, background, starting view and suggested view).
  - **Export** follows them and never folds. Delete is in the scene's ⋯ menu.
  - Each group is a row like the token panel's, with its icon, and a tap on its name folds it or opens it again.
  - Folded, a group says what it holds at the row's end: "Dim · Heavy rain · Strong wind" (the light only while party vision is on, and "Clear" with no weather), "Tavern night, Cave drips", "Silent" or "None of its own", "Explore" (with "· Per player" when Sight is), "Map image · Hex rows, 50 px" or "No map image · Squares", "Walls block moves" or "Walls do not block moves", and "20 × 14 squares" or "40 × 34 hexes" (with "· Isometric" when that is the suggested view). Where the row has no room for both, the summary moves whole under the group's name.
  - Folded on Explore over a map image with no walls, Fog and vision's row wears a **No walls** tag, so the warning inside is never out of sight. With party vision off, Light says it works only with party vision.
  - The Switches fold opens chevron first like the other folds, and says "Fog on · Party vision on" or how else they stand while folded.
  - On a phone only Light and weather starts open, on a wide screen every group does, and each group stays as the DM left it on that device, on every scene. Folding a group never stops an upload or loses counts typed in it. **New scene** folds too: folded on a phone, open from 900 px up and while the room has no scene.
- **Several floors** ([design](docs/design/design-v1-floors.md)): a scene holds a tower, keep or cellar as up to 8 floors, each with its own map, build, fog, light, weather, tokens and traps. They share one place in the Scenes list, one grid shape and the scene's 500 tokens, 200 areas and size budget.
  - **Building.** The first group in a scene's settings, after This scene, is **Floors**. It lists the floors top first, each with "Players here", "Reached" or "Not reached yet", marks the floor on screen **On screen**, and says "One floor" or "3 floors · Upper floor on screen" while folded.
  - **Add a floor above** and **Add a floor below** make a floor beside the floor on screen, from what **Map** picks. A blank floor appears at once, named "New floor" ("New floor 2" and on while taken), with the size, background, grid, what players see, light and Time of day of the floor beside it, and no map, weather or scene sound. A scene's first added floor names the one it was made with "Ground floor".
  - **Map**, under the floor rows and above the two adds, picks **Blank**, **VTT file** or **Dungeon** and starts on Blank each time the group opens. The help line under it follows the pick: "Starts empty, with the size, look, what players see and light of the floor on screen.", "A map from Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog, with its walls, doors and lights, at the file's size." and "Generate a dungeon for the new floor. Stairs to other floors are yours to place." The search finds it as "Map", or by "floor from a file", "import a floor", "generate a floor" or "dungeon floor".
  - **A floor from a file.** With VTT file, each add asks for a Universal VTT file and opens "Import a floor above Ground floor" ("below") on it. **Floor name** starts as the file's name, cut to 40 characters, and **Add the floor** makes the floor with the file's map, size, background, grid, walls, doors and lights. It keeps the floor beside's "Walls and ledges block players' moves", grid shape and suggested view, and one Undo setup takes the floor and all it brought back.
  - Its Players see and light start as a new scene from that file would start them: Dark with party vision when the file brings lights inside the map (unless Keep it lit is tapped), the file's own level when it is daylit, else the room's New scenes default. A **Like Ground floor** row copies the floor beside's instead, Time of day and Per player included. Beside a floor where each player sees for themselves, a preset reads "Each player still sees for themselves, as on Ground floor."
  - A file over a phone's 40 MB shows "This file is 52 MB. On a phone, import files up to 40 MB, or import it on a computer." as an alert under the adds. Before the upload and again once it is done, the add checks that the floor still fits (8 floors, no stairs between, 50 scenes in the room), and a refusal sends nothing.
  - A normal import closes the dialog onto the new floor's page with the room's "Saved. Undo in Setup history." toast. The words "Crypt level 2 is added to Tower, with every wall, door and light." show as a toast only when the dialog was hidden while the import ran. After a refusal or a dropped connection they say whether the floor exists and may lack walls, doors or lights, with Undo setup in Setup history taking it all back. A DM who moved on is told where to find the floor: "Open Tower, then pick Crypt level 2 in Floors."
  - **A floor from a dungeon.** With Dungeon, each add opens "Generate a dungeon above Ground floor" ("below"). It opens on Custom at the floor beside's size, 20 to 100 squares a side, with the remembered theme, rooms and other choices, and the size it opened with is not remembered, so the New scene dungeon keeps the size it had. **Make the floor** adds it, named for its theme ("Dungeon", "Crypt", "Cave", "Mine" or "Sewer", numbered while taken), with Automatic walls on whatever the floor beside has.
  - Its light starts as a New scene dungeon's does: the room's New scenes default, and Dark under Explore when its rooms are lit, unless Keep it lit is tapped. It stays so beside a floor on Time of day.
  - Its DM key page and pins follow once the server has taken the floor, and the page is titled from the stored name ("Tower · Crypt 2 key"). A refused floor leaves no page. Until the server answers, for 30 seconds at most, Hide reads "Making the floor…" and nothing closes the dialog, Escape included, so the floor and its key go in one Undo setup. A dropped answer ends the wait at once, and the key page may then be an Undo setup step of its own.
  - A normal add closes the dialog onto the new floor's page with the room's "Saved. Undo in Setup history." toast. "Added Crypt to Tower." shows as a toast only when the dialog was hidden while the floor was made. After a refusal or a dropped connection the words say whether the floor exists and may lack rooms, doors or traps. **Remove floor** on its page always takes it back.
  - VTT file is off on a hex scene, with "Universal VTT maps bring square walls, and Tower's floors are hexes.", while Dungeon makes a dungeon on the scene's hexes there. Both adds are off, whatever Map says, at 8 floors, between stairs-linked floors and when the room holds 50 scenes ("A room holds at most 50 scenes. Delete one to add another.").
  - A floor from a file or a dungeon starts as a floor the players have not reached, so their devices hold nothing of it, not its name, size or map, until it opens as any floor does.
  - A floor's page (**Back to Floors**) holds **Floor name**, **Height above the floor below** (5 to 50 ft in steps of 5, 10 by default, not on the lowest floor, and how far stairs and ladders between it and the floor below climb, with its stepper under the words on a narrow screen), **Show to players** or **Hide from players**, **Move up**, **Move down**, **Go to this floor** and **Remove floor**, which asks for a second tap and removes the floor with everything on it.
  - **Remove floor** is off on the floor the scene was made with ("Tower was made with this floor. Delete Tower from its menu to remove every floor."), on the start floor ("The players start here. Move the players to another floor first.") and while an unhidden party member stands there ("Move the party off Upper floor first."). **Hide from players** is off on the start floor ("The players start here.") and while an unhidden party member stands there on the players' scene ("Players are on Upper floor.").
  - Every other group sets the floor on screen, and a line under This scene says so: "The groups below set Upper floor. Each floor keeps its own." Grid shape reads "Floors share one grid shape, so it can't change while Tower has more than one floor."
  - An add past the scene's size budget reads "Tower is too full for another floor. Delete unused floors or clear some of the build."
  - In the Scenes list a scene is one row, "Tower · 3 floors", whatever floor is on screen. Delete reads "Delete Tower and its 3 floors" and waits while the players start on any of them. Duplicate copies every floor, and the row's thumbnail is the main floor's. Move players here starts the players on the floor on screen.
  - **Floor** in the top bar, shown while a device holds more than one floor of its scene, names the floor on screen ("Floor: Upper floor. Show another floor") and opens **Floors**, the floors held, top first. A DM's rows say "Players here", "Reached" or "Not reached yet" and name the party members there by initials, and the menu ends with **Floors…**, the settings group. A player's rows name the party creatures there that they see and mark "You are here" on their own creature's floor.
  - Where the top bar is full, Floor's name leaves first, then Floor folds with View into a **Floor** row in the Menu panel. On a phone Floors is a bottom sheet.
  - **[** and **]** show the floor below and above (see Shortcuts). A switch keeps the camera, since floors line up square for square, keeps the selected creatures that stand on the floor now shown, and says "Showing Upper floor." to a screen reader. A switch in the middle of a drag cancels the drag: the tokens go back where they started, and the rest of the gesture moves nothing. A dragged creature that another device takes off the floor shown, by moving it to another floor, undoing its climb or deleting it, ends the drag the same way, so it never lands where the drag lets go. A floor's map says "Loading Upper floor…" while it loads, and its weather adds "Weather here: Heavy rain, Strong wind."
  - **Which floor a player sees.** A player's screen follows their character: the selected creature they own, else their character's token, else any creature they own, else the start floor. A selected creature stays selected when its move takes the screen to its floor, so the screen stays with it. When the followed creature changes floor it says "Thorn is on Upper floor. Showing Upper floor." A floor the player picks shows "Viewing Ground floor." with **Back to Thorn**, until the creature changes floor, their turn starts or they tap Back.
  - A table display shows the floor where most of the party stands, the lower one on a tie, and the DM's floor while it follows the DM and holds that floor.
  - **Move to floor…** in a token's action bar (**Floor…** where its last row is short) and in a group's More sheet moves the creatures to the same squares on another floor with what they carry, drag and their areas, each standing on that floor's ground under its full space, since a squeezed creature lands unsqueezed. It is one Undo step, and the device that moves the creatures shows their floor. A DM's view also follows a selected creature from the floor it shows to another floor whoever moves it, another DM device or a player included. A floor row is off where a creature's space would lie outside it ("Outside Attic") or wholly over an opening ("Over an opening on Upper floor").
  - **Move to floor in the search.** With one creature selected, the DM's search lists **Move to Upper floor** for each floor of the scene it can go to, under the creature's name and in the order of the Floors menu, top floor first, and Enter moves it at once and shows the floor. A floor that would open to the players reads "Thorn · Opens Attic to players", also when a creature Thorn carries is the party member. A floor row that is off ("Outside Attic") is not listed, and a floor removed since the list was built answers "That floor is gone." Shift+Enter selects and frames the creature instead, with Move to floor in its action bar. A player's search has none of these rows.
  - Moving an unhidden party member to a floor the players have not reached opens it to them, and the floor's row warns first: "Players haven't reached Attic. Moving Thorn there opens it to them." A creature moved to another floor of its scene mid-turn keeps its Moved count for the turn, as a climb does, while a move to another scene starts it again.
  - A floor players reach stays reached. A party member on a scene the DM prepares in private opens nothing, and **Hide from players** closes a floor opened by mistake.
  - Players' devices receive only the floors they hold: floors of the players' scene they have reached, and any floor where a creature they own stands. A floor not reached sends nothing. Players see their floors numbered among themselves, so an unreached floor leaves no gap.
  - Traps go off by themselves only on floors players have reached, outside a blackout. Areas, drawings and rulers stay on their floor, except an area over an opening, which reaches the creatures across it (see Openings between floors), and a walking ruler carried over stairs (see Measuring and movement). Pings, rulers and other marks reach only the devices that hold their floor.
  - Sight and light cross floors only through an opening (see Openings between floors). Fog, explored ground and players' memory are each floor's own, and the fog tools work on the floor on screen.
  - A character's weather is that of the floor you are looking at when it stands there, else the lowest floor it stands on.
  - In a fight the tracker keeps every row the party may see, a row off the floor on screen carries its floor's name as a tag with the floors icon, and a tap shows that floor and selects the creature there, as a tap on its token does. Start a fight's "Everyone here" and "Visible to players" mean the floor on screen unless **Every floor** is picked (see Start a fight on every floor). The turn chip's name, which a screen reader reads, adds the acting creature's floor when it is another (" on Upper floor").
  - **Find my token** cycles through your tokens on every floor you can see. A pin pane's help reads "Players are on another floor, so they see it once they come here."
  - In Isometric only the floor on screen shows, with each opening drawn as a drop to the floor below (see Openings between floors). Export as image names the file for the floor, such as `tower-upper-floor-30x20-70px.png`, or saves every floor in one `.zip` (see Export every floor).
  - Undo names floors: "Undo adding New floor", "Undo showing Upper floor to players". Backups carry floors and their reached marks, and a restore remaps their ids.
- **Stairs and ladders** ([design](docs/design/design-v1-floors.md)): a pair of ends joins two floors of one scene that lie next to each other, and a creature standing on an end climbs to the same squares of the other floor. They are not the Stairs terrain, which climbs a ledge on one floor.
  - **Placing.** **Between floors** is the Map builder's last mode and shows only on a scene of more than one floor. Its row holds **Kind** (**Stairs** or **Ladder**) and **To**, which lists the floors next to the one on screen ("Up to Upper floor", "Down to Cellar"), the floor above first. The hint reads "Drag over squares to place stairs." ("a ladder", "hexes").
  - A drag draws a box of up to 4 by 4 squares (hexes on a hex scene) and a tap places 1 by 1. One placement writes an end on each floor at the same squares, and a scene holds 16 pairs.
  - The box shows red with its reason in the note while the placement is refused, and nothing is sent: "A wall crosses those squares on Upper floor.", "Those squares aren't one height on Upper floor.", "A pit trap lies under those squares on Upper floor.", "Upper floor ends before those squares.", "Those squares already have stairs to Attic on Upper floor.", "Stairs and ladders are at most 4 squares a side." or "Tower has 16 stairs, ladders and openings, the most a scene can hold."
  - A placed pair opens its pane, titled "Stairs up to Upper floor" or "Ladder down to Ground floor". **Kind** and **Locked** change both ends, **Go to Upper floor** shows that floor with the other end's pane open, and **Remove stairs** asks again as **Remove both ends**. A tap on an end in the mode opens its pane, and Escape closes it.
  - Locked's help reads "Go up and Go down are off while they're locked. A party member who climbs opens the floor to players." Where players have not reached the far floor the pane adds "Players haven't reached Upper floor, so they see "Stairs up" here."
  - The ground under an end is fixed while the pair stands. A height, paint, erase or generated build over its squares is refused with "That would change the ground under the stairs to Upper floor. Remove them first." A wall through them, a floor shrunk past them or a pit set under them is refused with "That would block the stairs to Upper floor. Remove them first." A trap's pane says "A pit can't open under stairs. Remove them first."
  - Add a floor above, Add a floor below, Move up and Move down are off where they would put a floor between two linked floors, with the reason on the dim line (on a floor's page the reasons of both moves are joined there, and each button is described by the line): "Stairs join Ground floor and Upper floor. Remove them before putting a floor between."
  - Removing a floor takes the stairs to it away, and its undo brings them back. Duplicate copies the pairs with the scene. Undo names the builder's steps: "Undo placing stairs to Upper floor", "Undo removing stairs to Upper floor", "Undo locking the stairs" and "Undo changing stairs to a ladder".
  - **Go up and Go down.** A creature the viewer may move, with its space inside an end's squares on the ground there, gets **Go up** or **Go down** first in its action bar's passing row, before Undo move, Doesn't count and the door. Its name reads "Go up the stairs to Upper floor" (without "to Upper floor" where the viewer does not hold that floor) and its tooltip "Go up the stairs (})".
  - On a phone held upright it takes Roll's place in the resting bar, as its words where they fit and else as the stairwell icon, and at 320 px wide it waits behind Expand.
  - It is off, with the reason on a dim line under the row (on a phone's resting bar there is no line, and a press says why in a toast), while the stairs are locked ("It's locked.") or the creature is too big: "Too big for these stairs. Squeeze to fit." where it stands in a narrow space, such as a corridor or a door frame, and a squeeze would fit, and "Too big for these stairs." elsewhere, so a Large creature on a 1 by 1 end in the open gets no squeeze offer. A ladder reads "Too big for this ladder." It does not show for a creature only partly on the squares, in the air over them or carried by a holder the viewer sees, whose holder takes the stairs, nor for a group selection.
  - **Where it lands.** The creature lands on the same squares of the other floor, on the ground there, with its riders, perches and carried creatures and its areas. A creature it drags along is let go. A squeezed creature stays squeezed where its full space would leave the end's squares or, on a square grid, the floor it lands on, as one squeezed along the map's edge does. A landing sets off the traps and reminders of the floor it lands on (see Openings between floors).
  - **Cost.** A climb is a leg of the turn. Stairs take the upper floor's height off the creature's speed, 10 ft unless the floor's page sets another, and the same going down. A ladder takes twice that unless the creature has a Climb speed, and a prone creature pays one more foot for each foot. Terrain, areas and diagonals add nothing.
  - **Moved.** The turn's marker counts the floors left, so a 25 ft walk and stairs 10 ft high read "Moved 35 ft" upstairs. A drag's route search and a 5-10-5 diagonal count run on from the diagonals players saw. A drag that ends on stairs reads as any walk and never routes through them, and so does a walking ruler until its stairs button carries it over (see Measuring and movement).
  - **After a press.** A player's climb shows busy until the server answers, since only the DM's device holds the far floor whole to work the climb out, and a second press or key sends nothing. The device then follows the creature ("Thorn is on Upper floor. Showing Upper floor.") with its selection kept and focus on the button for the way back. The DM's device shows the climb at once and follows a selected creature.
  - A refused climb shows as a toast: "There are no stairs here." where the stairs are gone, under fog, on a floor the player does not hold or not under the creature, and "Thorn is carried. Its holder takes the stairs." for a seated creature.
  - A party member who climbs onto a floor players have not reached opens it to them, as walking there would, even a floor the DM hid. **Locked** is the guard against that.
  - **Keys.** } and { do what Go up and Go down do for the one selected creature (see Shortcuts), or fly through an opening (see Openings between floors). Where it stands on none a note says "Thorn isn't at stairs, a ladder or an opening.", and where they lead the other way "Thorn isn't at stairs, a ladder or an opening going up." (or "going down") With two selected nothing happens.
  - **Board.** Each end is drawn under the fog with an outline, treads and a chevron for stairs or rails and rungs for a ladder, and dashed with a lock while locked. Its name reads "Up to Upper floor" where the viewer holds that floor, else "Stairs up" or "Ladder down", and the DM's reads "Up to Attic · Not reached yet" where players have not reached it, with "Not reached yet" on a line of its own where the two do not fit side by side. The landing's name gives way to the turn's marker where the marker hangs, and in Top-down, anywhere else the marker or a trap's name would meet it, or it would cover a trap's squares, the name hangs under the end instead, where that spot is clear. In Isometric the end lies flat on the ground and its name stands up, as a trap's does, and where its own edge would cover something it hangs over or under a corner of the end instead, or hides, as a hole's pills do (see Where a hole's pills hang).
  - **Player view.** A player's device gets an end only on a floor it holds and on ground it has seen, outside a blackout. It never gets the far end or the ground, and names the far floor only while holding it. A hidden creature or rider on the stairs, and what stands on the far floor, change no answer a player gets. A player who holds both floors of a pair and receives an end is also sent the climb's height, which the walking ruler counts, and a change to a floor's height reaches them at once. A hidden pair sends a player nothing, and an end carries `shift` only while its far end is sent too.
  - **Undo.** A player's Undo takes a climb back down the same stairs, with what rode on the creature and the areas attached to them now, those cast since the climb too, and Redo takes it up again, while the stairs stand as they were: "Undo moving Thorn up the stairs". It reads "Could not undo moving Thorn up the stairs: the stairs changed." once they were locked, removed or placed anew, when the player's copy lacks either end (fogged, hidden or on a floor they do not hold), or when the DM moved either end, and a later move of the creature refuses it as with any move. Stairs, a ladder or an opening edited and then put back as they stood, or removed and brought back by the DM's Undo, refuse neither, nor the Undo or Redo of a fall. A climb is a step of its own, never merged with a drag.
  - A DM's undo or redo that stairs refuse keeps its step and says "That would block the stairs to Upper floor. The DM who placed them can remove them." ("That would change the ground under the stairs to Upper floor." and "Stairs join Ground floor and Upper floor." end the same way), so the same Undo works once the stairs are gone.
  - A DM's undo or redo that would bring back a floor whose level another floor now holds keeps its step too and says "A floor added or moved since holds Attic's place. Remove or move it, then Undo again." (or "then Redo again"), so the same Undo or Redo works once the level is free. It names no floor, since adding a floor renumbers the others and the one on that level may be an old one.
  - An undo that would put removed stairs back where they no longer fit keeps its step too and names what is in their way, in the builder's words: "A wall crosses those squares on Upper floor.", or "That would change the ground under the stairs to Upper floor." where the ground is a new height.
  - A backup carries the stairs and the feet of the floors a turn left, and an import gives the stairs new ids and starts its numbering past theirs, so an old climb's undo cannot match stairs placed again.
- **Openings between floors** ([design](docs/design/design-v1-floors.md)): an opening is a hole in one floor onto the floor just below, on the same squares of both, up to 8 by 8 squares (or hexes). It is a third kind of pair beside stairs and ladders and counts among the scene's 16 pairs.
  - **Placing.** In **Between floors**, **Kind** gains **Opening**. **To** picks the other floor as it does for stairs. The end on the upper floor is the hole and the end on the lower floor lies under it. The hint reads "Drag over squares to place an opening." ("hexes" on a hex scene). The box follows the stairs' red refusals, with "Openings are at most 8 squares a side." past 8. Placed from the lowest floor, **To** offers the floor above, and the hole opens in that floor.
  - An opening's pane is titled "Opening down to Ground floor" and holds **Go to Ground floor** and **Remove opening**, which asks again as **Remove both ends**. It has no **Kind** and no **Locked** ("Openings can't be locked.") and cannot be hidden ("Openings can't be hidden. A pit trap can open to the floor below."), and changing a pair between an opening and stairs is refused with "Remove them and place an opening." ("it" for a ladder) or "Remove it and place stairs."
  - Placing or moving an opening, or changing its squares, drops every creature standing wholly over its new upper end, as a fall.
  - **Board.** The upper end is a dashed ring in the accent color and the lower end a dashed outline. Their names read "Down to Ground floor" and "Up to Upper floor" where the viewer holds the far floor, else "Opening down" and "Opening up", and the DM's adds "Not reached yet" where players have not reached it. A lower end's name hangs over its top edge. Wherever it covers something, such as a creature, another pill or another end's squares, it hangs from another corner of the end, over or under it, centered or reaching out beside it, where it covers least.
  - **What a hole shows.** On a floor with a floor below the device holds, the hole shows that floor's map and build, its creatures as flat images, and its fog and sight, under a 35% black veil, with a "10 ft down" chip over it. Where the device does not hold the floor below, the hole is black. Players see nothing of a floor they have not reached through a hole, and the DM sees every floor. The window follows the app's light theme.
    - Layout: the window is cropped from the far floor's map at most 512 by 512 pixels a hole, once a draw, and the loading notice "Loading Upper floor…" waits for it.
  - **In Isometric** each opening is drawn as a drop: the ground of its squares lowered by the drop, so its sides show like a pit's, with the floor below drawn at the bottom. Over a floor the device does not hold, or where the far end is under full fog, the bottom is black and 10 ft down. A creature over a hole is drawn at the hole's own height until it falls, and the bottom takes no pit shade. A hole's pill that cannot stand because ground it touches is under a player's fog is not drawn.
  - **Where a hole's pills hang.** A lone hole's name hangs under it and its depth chip over it: in Top-down from the middles of its edges, and in Isometric from its lowest and highest corners on the screen at every turn, so neither covers a small hole. The pills of the holes on a floor are placed together, each from a corner of its hole, centered on it or reaching out beside the hole, and a name with a mark, such as the DM's "Not reached yet", can take two lines, the mark under the name, where one line would cover more: another pill, a hole or a creature, never only more of one. A pill over another pill weighs more than one over its own hole, which weighs more than one over another hole's squares, a trap's squares or a creature (in Isometric its standing figure too), and the placement that weighs least wins, so a few lesser covers can outweigh a greater one. Each pill is judged where it draws, slid back from the screen's edge as the screen stood when the map last stopped moving, so a pan places no pill again until it stops, while a new scene or a jump such as the fit button places them at once. A trap's name on the same floor stays where it is, and a hole's name and depth chip hang clear of it, weighing a cover of it as a cover of another fixed pill. In Isometric that is the spot the name takes before it leans off a creature's text, and a name that leans keeps off the hole's pills too. In Top-down, where holes and creatures crowd together, every spot can cover something, so a pill can still meet a creature or another hole's squares.
    - In Isometric no pill of a floor's ends covers anything as it shows on screen: another pill, a trap's name, squares or icon, another end's squares, its own hole under its words, or a creature. One that would moves to a spot clear of all of them, a hole's name over a corner or its chip under one where nothing else is clear, and hides where no spot is, so on a small map on a phone some names hide until the map is zoomed in.
  - No two ends on one floor share squares ("Those squares already have an opening to Ground floor on Upper floor."), so a creature never lands on a second hole.
- **Falls.** A creature on the ground whose space ends a change wholly over an opening's upper end, with nothing holding it up, falls to the floor below, landing as a climb down does: on the same squares, on that floor's ground under its full space, with what rides or is carried on it and its areas. A creature it drags is let go.
  - **What counts.** A move, a change of elevation, a resize, a squeeze or unsqueeze, being set down from a holder, an opening placed or moved under it, and a trapdoor drop. A walk that only crosses a hole does not fall, so a DM drags a creature that should have fallen onto it. A creature in the air does not fall, and a creature held up by a mount or carrier does not fall with it unless that holder falls. For a player's move, a holder counts only if every player sees it.
  - **The drop.** The floor's height (10 ft unless its page sets another) plus the ground under the upper end less the ground under the lower end, and never less than 0. A fall costs no speed and does not change **Moved**.
  - **The fall card.** The DM gets a toast and a card among the alerts, titled **Fall**: "Thorn fell 10 ft to Ground floor: 1d6 Bludgeoning, Prone." with **Apply** and **Dismiss**, one for each creature that fell on its own. Creatures that fall with it, its riders, share its card: "Horse and Thorn fell 10 ft to Ground floor: each 1d6 Bludgeoning, Prone.", or "Horse, Thorn, Bree and 2 more fell 10 ft to Ground floor: …" with more than three. What is carried and is no creature goes down with no card. The card is the region "Fall: Horse and Thorn", with the buttons "Apply Horse and Thorn's fall" and "Dismiss Horse and Thorn's fall". Under 10 ft it reads "Thorn fell 5 ft to Ground floor: no damage." with **Dismiss** only. A character shown by two tokens is one creature: its card, region, buttons and toast name it once, while **Apply** still takes both tokens. A card for a creature on another scene names it, "Thorn fell 10 ft to Ground floor on Tower.", with **Show** and **Dismiss**, and its toast names it the same way, "A creature" only where the card does. One whose creature has left the scene on screen, moved to another scene or gone, reads "Giant fell 10 ft to Ground floor and is not on this scene now." with **Dismiss**. The names come with the card from the server, so they hold after a reload, and a creature the room no longer holds reads by the name the device last read, or "A creature" after a reload. On the scene the creature now stands on, the card names it again with **Apply**.
    - Damage is 1d6 Bludgeoning for each full 10 ft, at most 20d6, and Prone unless the fall does no damage.
    - **One card for a character's tokens.** Two tokens of one character that fall in one step, through an opening a move ends over, one placed under them or a trapdoor, get one card, so **Apply** takes the damage and Prone once and one toast reads "Shade 1 fell 10 ft to Ground floor." A token joins the first card of the step that names another token of its character, the one on its own floor first. This holds when one token falls alone while the character's other token rides a mount that falls.
    - A card keeps the drop of the first fall that made it, so tokens that fell different heights get one card at the first damaging drop, and you may type the row's own amount. A fall under 10 ft does no damage and its card has only **Dismiss**, so a damaging fall never joins one: a character whose tokens fall 5 ft and 15 ft gets a no-damage card and a damaging card, and takes the damage once.
    - A token that falls twice in one step, such as one dropped by a trapdoor onto an opening on the floor below, keeps a card for each fall. A fall in a later step is a new fall with a card of its own, whether or not the earlier card was applied. A card that names 20 takes no more, and a token of a character it already names is left off it, so **Apply** still settles the character once.
    - Apply reaches the card's creatures on any floor of the scene, and settling it takes off the card only the creatures it settled. A card stays for a rider that has gone to another scene, naming it alone, and goes once none of its creatures is left. A second device that applies the same creature is refused with "It was settled meanwhile."
    - A character the card names by two tokens, as two riders, gets one row and takes the damage once, and settling it takes both tokens off the card, on whatever scene they stand.
    - A card names at most 20 creatures, the one that fell and 19 riders. Its **Apply** opens the group save with a row for each, and the save page rolls one damage for every row. Each row keeps its own defenses and Prone, and you may type a row's own amount. A rider whose mount has gone since is named alone, and **Apply** is still offered.
    - **Apply** opens the group save on the creature's floor, filled with no save, the dice and Prone, and settling it removes the card in the same step. **Dismiss** removes it with no damage. **Show** switches to that scene.
    - A room keeps 10 cards, and a new card past that removes the oldest. A card also ends when a DM's step deletes the last creature it names, or when the move that made it is undone. A later floor change does not end it.
    - A reconnect toasts no card it already held. The toast reads "Thorn fell 10 ft to Ground floor." with **Show** where that floor is not on screen, and "Horse and Thorn fell 10 ft to Ground floor." for a card with riders. A step that makes more than 3 cards, such as an opening placed under a crowd, toasts once: "4 creatures fell to Ground floor.", riders counted and a character shown by two tokens counted once, with "on Tower" for another scene's floor. A step whose cards fill the room's 10 may have dropped more, so it reads "10 or more creatures fell to Ground floor."
  - **Players.** A player gets no card. The owner's screen follows the creature it is showing, the selected creature or else the character, with "Thorn fell to Ground floor. Showing Ground floor." A fall of another creature the player owns, such as a companion, leaves their screen where it is while the character is the one shown. A player who watched a creature fall sees it leave, and sees it land only where they hold the lower floor and see the spot.
  - **The drag.** A drag that would end wholly over a hole, with nothing holding the creature up, reads "Falls to Ground floor" beside its distance, or "Falls through the opening" where the device does not hold that floor.
  - **Undo.** A player's Undo takes their creature's fall back up with its areas. Undo of an unapplied fall removes its card, and Redo brings the same card back. A card already applied never comes back, so damage already applied is never asked for twice. A step that fell never merges with the step before it. A DM's Undo restores every card the step made or removed.
    - Undo takes a creature off a card only where it moves back every token of that creature the card names. A creature it leaves below stays on the card, since its fall is still owed: a rider you hid after the fall or took off its mount since, or a character whose other token the Undo did not move. The card goes once it names none.
    - Redo puts back only the names Undo took off, after those still on the card. If you applied or dismissed the rest in between, it writes them as a card of their own.
    - A token that joined a card of the same step other than the one its root's fall names stays on that card after the root's Undo, so you dismiss a card that then names only creatures back upstairs.
  - **Move to floor** is off over an opening ("Over an opening on Upper floor"), since the creature would fall at once. A creature moved onto a lower end by a DM reads "fell" on its line, and a trapdoor drop reads "is on".
- **Flying through.** A creature in the air with its space inside an opening's squares gets **Fly up** or **Fly down** in the action bar's passing row, where **Go up** and **Go down** stand for stairs, and on a phone in the strip. The name reads "Fly down to Ground floor" (or "Fly down through the opening" where the device does not hold that floor) and the tooltip "Fly down to Ground floor ({)".
  - } and { work the same for the one selected creature. On the ground they say "Only a creature in the air goes through an opening."
  - The creature lands 5 ft above the far end's ground and the flight costs the floor's height, with no doubling for a ladder and no Prone foot. Riders and areas come along. A rider on a mount the viewer receives goes with the mount, and one on a mount the viewer does not receive flies alone.
  - Too big reads "Too big for this opening. Squeeze to fit." where a squeeze would fit, else "Too big for this opening."
  - A walking ruler is not carried through an opening, and its stairs button offers nothing there.
  - A player's flight shows busy until the server answers, as a climb does.
- **Trapdoors.** A trap on squares that **Opens a pit** gains **Into** while its floor has a floor below: **A pit** or the floor's name, such as **Ground floor**. Choosing the floor hides the pit's depth, and the help reads "Creatures standing on it fall to Ground floor, onto the same squares." Where there is no floor below, Into does not show, and a trapdoor whose floor below is gone says "There is no floor below Cellar."
  - When a public trap with it goes off, every creature on the ground wholly inside its squares and held up by nothing falls to the floor below. Each creature that falls on its own gets a card, its riders are named on it, the tokens of one character share a card, and what is carried and is no creature goes down with no card. The squares' ground does not change and the trap may arm again.
  - A squeezed creature lands full size, except where its full space would leave the floor below, as for one squeezed along the map's edge: it lands squeezed, as a climb down does.
  - A trap that goes off in private drops no one. A trap stops a walker over its squares as an opening pit does.
  - A trap cannot stand on an opening's end, so no creature lands on a trapdoor except one dropped onto a second trapdoor.
  - A trapdoor's card line reads "Opened the trapdoor onto Ground floor."
  - One drop deals its falling damage once, from the fall card. Picking the floor under **Into** on a trap made from a pit preset, such as **Hidden Pit**, takes the preset's falling damage and the pit's description off the trap, while both its damage and its description are still the preset's at one level. The pane then shows what the trap asks, and a plain Hidden Pit trapdoor's public springing makes no trap card, only the fall card. A springing out of the players' sight in a player's op still waits on a card. The preset's other effects stay, such as a spiked pit's Piercing damage. If either was changed, the trap keeps both as written, and damage added after the choice is asked as written too. Back to **A pit**, or **Opens a pit** turned off and on, a trap from a pit preset with no Bludgeoning damage becomes a 10 ft pit with the 10 ft drop's 1d6 falling damage, and the 10 ft pit's description where it has none, whatever level it was made at.
  - A trapdoor made before v0.4.0 keeps the falling damage it holds, so remove it in the pane to avoid asking the fall twice.
- **Landings set off traps and reminders.** From change format 64, any landing (a climb, a flight, a fall or a trapdoor drop) sets off each armed trap on the floor it lands on whose squares it overlaps and that goes off on Enters, by who, size and floor, as a walk does. It reminds for each area it now lies in and each area that came with it, as a teleport does. A creature that lands in the air sets off no trap on the floor. A creature never enters its own area by landing. Move to floor stays a placement and sets off neither.
  - An op sets off arrival traps once, on each creature's last landing, so a creature that falls through two floors in one move sets off only the last. Every floor it lands on counts as reached.
- **Sight and light.** An opening joins two floors for sight and light while both floors use party vision and players see both. The brighter of the two floors' own light shows on both floors over the hole's squares, and each viewer sees the hole's squares at the better of what they see on this floor and what the same kind of viewer sees on the other. A creature in the column shows as the far floor's own rules say, never a hidden one.
  - The DM sees through with the union of the party's sight on both floors. A player on a floor where the party sees as one, and a table display, see with the party's sight on both floors. A player on a floor where each player sees for themselves sees with their own sight on both where they hold an entry on both, else with the shared sight.
  - A floor the players have not reached, a blackout, or a floor held only through a creature the DM hid makes no join, so the hole shows black. Ranges are measured along the plan, so the drop adds no distance.
  - Walls, doors and light sources of each floor stop that floor's own light. A light borrowed from the far floor is not lent on again to a third.
  - Exploring a hole's column marks it explored on the floor each player sees it from, once for all the floors in one step.
  - A player's Export as image of the player view and a table display's Follow the DM draw each floor on its own, so no live sight crosses a hole into a file.
- **Areas through an opening.** While players see both floors, with vision on or off, an area over an opening catches creatures on the floor across it. A creature across is judged by the part of it over the opening's squares, with its height moved by the floor's height (a creature on the floor below at elevation 5 is at -5 from above), under every inclusion rule, on squares and hexes.
  - It lists in the Areas panel's rows and the area's group save page, which holds both floors, so Save and damage and its Apply reach creatures on either floor. **Ask for saves** from a player's area does the same.
  - A player's list reaches only through an end their copy holds, and names a creature across only where the rays to the part over the hole are live on the area's floor and that part lies on live ground on its own. It carries no floor mark ("In area (2): Goblin, Kobold").
  - The DM's cast card counts what the page will catch, hidden creatures included ("In the area: 3"). A player's cast block names creatures across by the Areas panel's rule, so an end under full fog or hidden reads as no opening.
  - A player's ask may name a target on the floor across an opening end their copy holds.
  - An area draws only on its own floor. Its rings, aim preview, tool line, walk costs and reminders stay there too.
- **Hidden stairs and ladders.** **Hidden from players** in a pair's pane ("Players see nothing of these stairs until you turn this off.", "…this ladder…") withholds both ends. A player's copy has no key, count or id, so their climb is refused "There are no stairs here.", their bar shows nothing, and a ruler frame that names it is withheld. The pill adds "Hidden" and the DM's board marks it. The switch is a Play step. A party member who climbs hidden stairs still opens the far floor to players.
- **Moving and resizing a pair.** In **Between floors**, a press on an end and a drag moves that floor's end, and an opening moves both ends together. A 44 px handle just outside the open pane's end, at its bottom right corner, resizes: stairs and ladders on squares resize both ends to one size, an opening resizes both.
  - Stairs and ladders on squares may have each end on its own squares, of one size and on ground that fits. A climb lands shifted by the far end's offset, riders and carried creatures alike. On hexes both ends stay on the same hexes ("On hexes both ends of the stairs lie on the same hexes."), and an opening keeps one place ("An opening lies on the same squares of both floors.").
  - The pane reads "On Upper floor at other squares." where the ends differ, with **Line up with Upper floor**, which moves this floor's end onto the far end's squares and is off, with the rules' reason, where it is refused. A draft shows until the server answers, and a refusal reads in the builder's words.
  - Creatures on the old squares stay where they are, except those an opening drops when it moves. A player gets `shift` with an end only while its far end is also sent them. Before that a carried ruler prices the climb as on the same squares.
  - Undo reads "Undo moving stairs to Upper floor", "Undo resizing stairs to Upper floor", and "Undo hiding the stairs" or "Undo showing the stairs".
    - Layout: the handle's hit square is 44 px with a 24 px dot.
- **Export every floor.** On a scene with floors, Export as image gains **Floors**, **This floor** or **Every floor**, This floor first. Every floor makes one PNG a floor and saves them in one `.zip` (a stored archive, no compression), named like `tower-30x20-70px.zip` (`-dm` for the DM view, `hex` on a hex scene, and the size only where every floor has the same).
  - Entries are `01-ground-floor.png`, `02-upper-floor.png` and on, numbered among the floors exported, lowest first, from the floor's name (`01-floor.png` where it has no usable letters). No two names collide, and a player view shows no gap where a floor not reached sits.
  - The button reads **Make the file** and "Making Upper floor (2 of 3)…" while it works, and when done "Made tower-30x20-70px-dm.zip: 3 floors at 70 px per square, 183 KB."
  - A floor is limited to 16.7 million pixels at the chosen size and the whole file to 67 million, else "Every floor at this size is too much for one file. Pick fewer pixels a square." The size is not lowered for you.
  - The player view holds only floors players have reached or stand on, "Players have reached 2 of Tower's 3 floors, so the file holds those." A reached floor players hold nothing of is drawn as its background, so every floor keeps its number.
  - A closed dialog stops the run.
- **Start a fight on every floor.** On a scene with floors, New fight gains **Floors**, **This floor** or **Every floor**, This floor first. Every floor changes the buttons to "Everyone on every floor (12)" and "Visible to players (7)". Each creature is judged on its own floor: Visible to players counts by that floor's fog, sight and light, whether or not players reached it. The choice is New fight's alone.
- **A scene from several files.** New scene's Universal VTT picker takes several files. The picker's help line ends with "Pick several files to make one scene with a floor for each." Two or more files open **New scene from 3 files**: one row a file, lowest floor first in file-name order with numbers compared as numbers, each with **Floor name** (the file's name cut to 40 characters, and numbered "2", "3" and on in the field where several files share their first 40) and a line under the field, "Will be Crypt 2.", where the floor will not get the name as the field reads it: a typed name another row has takes a number, and an emptied name takes its file's. The floors are made with those names, and each row's **Move up** and **Move down**, the steps and the uploaded picture use them too, so each reads differently. **Move up** and **Move down** are 44 px icon buttons named "Move Level 2 up". Move up moves toward the lowest floor, focus stays on the moved row, and a footer says "Each file becomes a floor, the first the lowest." Then **Scene name**, starting as the first file's and cut to 40 characters like a floor's name, and taking up to 80 as New scene does.
  - Files named `Tower - 01 - Ground floor.dd2vtt` and on with one scene part, as Export as VTT file's Every floor names them, start **Scene name** as that part and each **Floor name** as the part after the number, both as written. They still stack in file-name order.
  - Each floor starts as its file would alone, on the room's defaults for light and what players see, and the dialog has no per-file options.
  - 9 files or more are refused before any upload ("A scene holds at most 8 floors. Pick 8 files or fewer."), as is a room that would pass 50 scenes ("A room holds at most 50 scenes, and these 3 floors would make 52. Delete a scene first.").
  - The dialog reads each file once, uploads each in turn ("Reading Level 2 (2 of 3)…", "Adding walls 3 of 12 on Level 2"), then sends one Setup group. A damaged file ("<file>: …") or a failed upload ("Level 2 could not be uploaded, so no scene was made. <reason>") sends nothing, and leaves the rows to try again.
  - When it is done a single toast says "Crypt is made with 3 floors, with every wall, door and light. Undo in Setup history." in place of the usual setup toast, and one **Undo setup** takes the scene and every floor back. Floors made this way start unreached, as any floor from a file does.
- **The outliner's Other floors** are in the Outliner entry below.
- **Starter maps**: "From starter packs", under Map image, makes a scene from one of 45 openly licensed maps: 29 of Dyson Logos's hand-inked maps, the 5 Scarlet Heroes maps, 10 Index Card Dungeons and a painted cavern, by pack and then by setting, such as Taverns and inns or Crypts and tombs, with a search over names and tags.
  - The map is copied into the room with its credit.
  - The 22 maps whose drawn grid the build measured start lined up on it and skip grid alignment. The rest open on Line up grid, as an upload does, with the box already at the drawn squares' size on the 5 where only that was measured.
  - Ink-on-paper maps start with a dark grid that shows on white.
  - See Images and art for the starter packs.
- The server resizes and re-encodes uploaded maps and makes a smaller copy for phones.
  - A scene's map image is added, replaced or removed at the top of its Map and grid settings, with Cancel on a line of its own under the ways to bring an image.
  - Changing the map image of the scene the players are on asks first, since they see it at once: the sentence that says so comes first, then the first map's fog choice, then the ways to bring an image.
  - Layout: Use the still only stands last on the line of ways to bring an image, and Remove map image takes the last line, the full width, so its second tap's longer words never move another button.
- "Line up the grid" fits the grid to a map that has one drawn on it: drag a box over 3 by 3 squares and fine-tune it by its corners, or type how many squares the image has across and down. Snapping, rulers and areas then match the drawn squares.
  - On a hex scene the box is 3 hexes across and holds 7 hexes (3 by about 2.9 cells on hex rows), keeps that shape as it is dragged, resized by its corners or nudged, and the hexes it proposes draw over the map. Typing counts across and down is for squares only ("Counting works on squares. Use the box.").
  - A new map scene shows the app's own grid lines over the art, and "Grid lines" in the Line up grid tool or the Scenes panel turns them off for art that has its own.
  - While Line up grid is open, the DM's board hides the app's own grid lines, squares or hexes and their copy over built floors, so only the art's lines and the proposed grid show. They come back when the tool closes. Nothing is sent, the Grid lines setting stays as it was, and players' boards are unchanged.
- Switching Grid shape while Line up grid is open keeps the box size you measured. A find already offered for the new shape still brings its own measured box.
- A map image whose file name gives no size that fits the scene's grid, for a new scene or in place of a scene's image, is searched for a drawn grid while it uploads, on the DM's device.
  - Every search looks for squares, hex rows and hex columns at once, so the DM never has to say which the map has. Hexes drawn with lines too thick for the first look are looked for again at half and at a quarter of the size, so a large map with heavy lines is found too.
  - A found hex lattice goes on the scene only when measured clearly regular, which heavy lines on a small map can leave too coarse to tell, and hexes found at a quarter of the size only on a map 1,200 px tall or more (wide, for hex columns): otherwise they only offer the box.
  - When only the stretch margin holds back a find that would otherwise be sure, with its turn measured and no competing shape, the scene still switches to the found hex orientation if allowed. The grid and scene size stay as they were, and the box is placed for the DM to check and Apply. That switch is one step in Setup history, and Use default after an import puts the old shape back. Searches that protect an existing grid never switch its shape.
  - A grid found with confidence goes on the scene, and Line up grid opens on it saying "Found a grid of 70 px squares." (or hexes), with Use default to go back to the first guess and the scene's size before it. Hexes found on a new map in a square room start the scene on hexes with their grid, and squares in a hex room on squares, saying "Found hex rows of 70.4 px. The grid is hex rows now."
  - Use default restores the shape, grid alignment and scene size together, including maps with phases, as one Setup undo step labeled "lining up the grid". When the scene can no longer go back, as when heights now stand on its hexes, Use default changes nothing and says why. If an edit on another device prevents that return, the server refuses the whole reset.
  - A less certain find only places the box on the scene's grid, to check and Apply.
  - On a phone or an iPad, a map over 4,096 px on a side is searched on the server's smaller copy once it uploads, and a search that needs longer goes on in Line up grid after the scene opens, saying "Looking for a grid…".
  - "Find the grid", in Line up grid's options or the scene's Map and grid settings, looks again at any time on any map, and Undo setup, in Setup history, takes back a grid it applied. Apply or a move of the box stops a search still running, so a late answer never replaces your own grid. If the scene's image, grid, grid shape or size changes while it looks, on any device, a grid it then finds is not applied, and Line up grid says so. A grid found before a switch of Grid shape is dropped with the switch, unless it was found for the new shape.
  - Find the grid works on hex scenes too, and a sure find of the other shape switches the scene's shape with its grid in one Setup history step when the scene can change shape. When it cannot, as with painted ground on its squares, the line says why ("Found hex rows of 70.4 px, but this scene has painted ground…"). Any other less certain find of the other shape only says so ("These lines may be hex columns of 70.4 px. Change Grid shape to use them."), and changing Grid shape then brings its box. A map showing both shapes, such as squares drawn over hex floor tiles, is only offered on the scene's own shape, naming both ("The map shows squares of 70 px and hexes of 52 px.").
  - A new image of the old one's shape keeps the scene's grid, scaled to it, and is searched all the same: a grid found there that differs from the scene's, sure or not, only places the box ("These lines may be the map's grid…"), since the DM may have lined the old grid up by hand, and lines where the scene's grid already is say nothing, also when a phone's search runs on in Line up grid. The same file again keeps the grid and is not searched.
  - A size in the file name wins on every grid.
    - The counts are read as that grid's cells: `crypt_30x20.jpg` is 30 squares across and 20 down on squares, and on a hex scene 30 hexes across and 20 down, when the image is exactly as wide and tall as that many hexes (hex rows are 30 and a half hexes wide, and hex columns are tall by the same rule).
    - The scene is sized to hold the art, and on a hex scene every hex of it, so that art makes a scene 31 across and 18 down (20 rows, 30 hexes in each). Scenes made before that keep the size they have.
    - Art that replaces another and is named for a new scale resizes a scene whose size still followed the old art, and puts the size and the art in one Setup history step.
    - A name whose counts do not fit the scene's grid sets no scale, and the grid is looked for as usual.
  - A Universal VTT import keeps the grid its file states: on such a scene Find the grid, and the search of a new image for it, only place the box, saying the scene came with its own grid. Square floor tiles laid edge to edge can read as a grid, so the box is worth a look.
- Grid lines take a color, opacity and line width, or hide. A scene's size in squares and its background color can change.
- **Hex grids**: a scene's grid is Squares, Hex rows (pointed tops, rows run straight across) or Hex columns (flat tops). New scenes are squares unless the DM says otherwise.
  - **Grid on new scenes**, last in Room settings' Grid and distance, sets what a new Battle mat or Map image starts with, and the form's Grid row changes it for one scene. A Builder scene, a starter map and a Universal VTT import start as squares whatever the room says, though the form can pick hexes for a Builder scene or a starter map.
  - **Grid shape**, in a scene's Map and grid settings, changes it later, and a map scene that changes shape opens Line up the grid. Grid on new scenes, the form's Grid row and Grid shape are one choice drawn one way: three options sharing a row, a long name wrapping between its words, and one per row on a narrow phone at a large interface size. The form's Kind of scene does the same.
  - The choice is refused, with the reason under it, while the scene holds something that can't stand on the other grid (painted ground, walls and doors on grid lines, heights, stairs, difficult ground, traps, a squeezing creature, an attached creature, Builder room's shape in a fog draft), and for a scene that came with its own square grid from its file.
  - Each existing scene stays squares, and a room's squares play exactly as before.
  - A cell is the distance between two hex centers, the room's feet per square, so a hex is one cell across its flat sides.
  - Layout: Hex lines draw only while a hex is at least 6 px across.
- On a hex scene tokens snap to a hex. Tiny, Small and Medium creatures take 1 hex, Large 3, Huge 7 and Gargantuan 12 (the DMG's table), and a custom size reads as its size category. A resize keeps the creature's reference hex. Placing, duplicating and companions search rings of hexes for a free spot. The selected token shows the outline of its hexes. Words that name a square say hex on a hex scene, and Room settings say "square or hex" while the room holds a hex scene or starts new ones on hexes.
- Each scene can have a starting view ("Save current view").
- Switching scenes shows "Loading <scene>…" over the old scene until the new one and its map are in. Players moved by the DM see the same.
- Duplicate a scene from its menu, choosing what comes along: monsters, NPCs and objects, player characters, fog, and drawings and placed areas.
- Folders: "Move to folder…" files a scene under a header that folds with a tap. Each scene shows a thumbnail of its map, redrawn when the DM leaves a scene they changed, or with "Update thumbnail".
  - The menu's last row, "Delete", removes the scene with its tokens, drawings, build and fog. It asks for a second tap on the same row first, and a tap anywhere else cancels it.
  - The last scene in a room cannot be deleted. On the scene the players are on, Delete asks a question in place of the second tap, in a dialog titled "Delete Crypt" ("Delete Tower and its 3 floors" for a scene with floors): "The players are on this map. Delete it and leave them with no map?" Focus starts on Cancel, so Enter keeps the map.
  - A yes leaves the players with no map, reading "Waiting for the DM to pick a scene.", until the DM moves them, and Undo setup brings the scene back with them on it. An Undo setup or Redo setup that would take the players' scene away is refused and says to move the players to another scene first. That includes a Redo setup of the delete after Undo setup brought them back.
  - A DM device left with no scene, such as another device that showed the deleted scene or one opened while the players have none, reads "Pick a scene in the Scenes panel." It opens the players' scene once there is one again, as after Undo setup.
  - Where the DM's own move of the players onto that scene is still in their Play history, Undo setup names that step instead: "Undo the play step first: moving players to the scene Tavern." Otherwise it says to move the players.
  - Players never see folders or thumbnails.
- Map phases: up to 7 other images of the same map (8 in all), such as day and night or on fire, that keep tokens and fog in place. A chip, or the Phase menu on a wide screen, switches with one tap. A phase can bring its own light level, so Night can make the scene dark. Players get only the phase showing, never the others or their names.
- **Animated maps** ([design](docs/design/design-v1-animated-maps.md)), while the server's owner has turned them on: a WebM (VP8, VP9 or AV1), MP4 (H.264 or AV1) or MOV (H.264) of up to 64 MB, 1 second to 10 minutes, 60 frames a second and 3840 × 2160 (8.3 megapixels, no side over 4096), wherever a map image comes in: New scene's Map image, a scene's Map and grid, and Add a phase.
  - The DM's device reads the video's first frame as the map's still, then uploads the video and the still, each with its percent ("Uploading the video… 42%"), and the grid is looked for on the still.
  - A name like `crypt_30x20.webm` sets the scale as for an image.
  - Cancel stops any step. A refused video says why, such as "That video is HDR, which looks washed out on the map. Export it in SDR."
  - Phone videos show the way the phone showed them ([design](docs/design/design-v1-video-turns.md)).
    - A video recorded upright, turned, mirrored or with stretched pixels (up to twice as wide or tall) is accepted, and the server rewrites only the file's headers, so every browser plays the same plain picture and the app turns or stretches it on the map, in the Library and in its still.
    - An iPhone's MOV, recorded with Settings > Camera > Formats > Most Compatible, is stored as an MP4 without its location, face and device data. That is about 30 seconds of 1080p video under the 64 MB cap.
    - HEVC, the iPhone's High Efficiency default, is refused on the device before anything uploads when the first or last megabyte of the file shows it, and the server refuses it otherwise, with how to export it as H.264 either way, and a video whose file crops its picture is refused too.
  - When the DM's device can't read the first frame before the upload, or the video is turned or stretched, the still is read from the uploaded copy instead, and the button says "Reading the first frame…" again. A device that can't read that either (a WebM on an iPhone before iOS 17.4) asks for a still image of the video's shape as it shows, keeping the uploaded video, and after iOS Low Power Mode refused it, offers Try again.
  - The map moves for everyone on its scene, under the board, the tokens, darkness, fog and weather. Each device loops its own copy from its own start, with no sound. Players get only the video of the phase showing.
  - The Map image row says "A 1920 × 1080 px video, 0:42, looping. Its first frame is the still." (the size as it shows, so a portrait phone video is 1080 × 1920) and, under it, "Moving on this device." or why this device shows the still. **Use the still only** drops the video in one Setup step and keeps the still as a plain map. A video phase shows "Video" after its name.
  - A device shows the still when its Animated maps is Still, under Low power or reduced motion, in Isometric and while the Builder, Fog, Line up grid or Trap tool is in use, when it cannot play the file smoothly, on Phone size map detail past 1920 × 1080 or 30 frames a second, and after the video slowed it, until a reload. If the browser refuses to start it, a tap on the map tries again.
- "Export as image" saves a scene's map as a PNG: the map image and the build, without tokens, drawings or fog. Pick 50, 70 or 100 pixels per square, the grid on or off, and the player view or the DM view.
  - The file name carries the grid size, such as `crypt-30x20-70px.png` (with `-dm` added for the DM view), so other VTTs set the scale on import.
  - A hex scene exports pixels per hex with its hex lines ("Hex lines") and is named like `crypt-hex-70px.png`, since a WxH name would read as squares.
  - A very large scene exports at fewer pixels per square, to stay within what an iPhone can draw, and says so.
  - On a phone or tablet that can share files, the made image offers **Save or share**, which opens the share sheet, beside **Download**. An animated map exports its still image.
  - On a scene with floors it also saves every floor in one file (see Export every floor).
- **Export as VTT file**, beside Export as image under Export, saves a scene as a Universal VTT file (`.dd2vtt`) with its map image, walls, doors, windows and lights, which Foundry's importers, Fantasy Grounds, Arkenforge and this app's own import read. Only the DM has it, and the file is made on the DM's device.
  - Pick 50, 70 or 100 pixels per square, and the **Player view** or the **DM view**, Player view first. The image never has the grid, since every reader draws its own.
  - The player view holds the walls players have seen, a secret door not yet found as a wall, and no lights ("What players can see: walls they have seen, secret doors not yet found as walls, and no lights, since only you have those."). With fog on it holds only what players' maps hold, asked from the server.
  - The DM view holds every wall and door, each secret door as a plain door, and every light that is on: its reach is bright plus dim, its color is kept without a stored alpha, and its Walls switch casts shadows. A light switched off is left out.
  - Both views draw the map image as players see it, so no lock marks, secret doors or DM-only stamps are in the art.
  - Every door is written closed, an open or locked one too, since other VTTs read an open portal as a window. Pillars are written as their squares. A line under the options says what stays in the room: "Heights, traps, tokens, fog, locks, open doors and secret doors stay here."
  - Walls, doors and lights past the scene's edge are cut at it or left out, and a wall or door shorter than a tenth of a square is lengthened, so it comes back. One under a fifth of a square may still not come back, and the line says so.
  - The image stays within 8,192 px a side, the most this app's import takes. A scene that would pass it exports at fewer pixels per square, and a line says so. On Every floor, when the chosen scale does not fit every floor, all of them go down to one shared scale, so they still line up ("Lowered to 45 px per square on every floor, so each image stays within 8,192 px a side, the most this app's import takes.").
  - The file is named for the scene as written, `Crypt of Doom.dd2vtt`, with ` (DM)` for the DM view and the floor after the scene, `Tower - Upper floor.dd2vtt`. Only characters a path forbids become `_`, and a name stays under 200 bytes.
  - Before it is saved, the file goes through this app's own import check. Notes say when some walls would change ("Some walls change when this file is imported here.", naming a door very close to a wall where one cut a wall) or the import would refuse it, and when a file over 40 MB imports only on a computer. The file is made either way.
  - On a scene with floors, Every floor makes one file a floor in one `.zip`, `Tower.zip` or `Tower (DM).zip`, with files `Tower - 01 - Ground floor.dd2vtt` and on, lowest first (see A scene from several files).
  - A hex scene leaves as squares, with its walls as lines off the grid, and a line says so.
- Universal VTT import (always squares, and a room whose default is hexes says so in the summary): a `.dd2vtt`, `.uvtt` or `.df2vtt` file from Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog brings the map image, grid, walls, doors, windows and lights at once, and a door Arkenforge draws as an outline comes in as one door.
  - It shows what it found before it makes the scene, asks what players see there, and suggests the scene's light level.
  - A map that brings lights of its own starts dark with party vision on (Explore), so its lights light it for the party, and the summary opens by saying so with the count and Keep it lit beside it (Bright, and what players see goes back to the room's choice).
  - A conversion retried with different options updates that line and its proposed light, keeping any light or Players see choice the DM already made.
  - A map whose ambient light is 70% or brighter keeps its daylight, and one whose image is already lit with no lights stays Bright.
  - One Undo setup in Setup history takes it all back. A phone takes files up to 40 MB, so large maps import on a computer.
  - A file can also make a floor of an existing scene (see Several floors).
  - Several files in the picker make one scene with a floor for each (see A scene from several files).
  - A file this app exports comes back with its walls, doors and lights, and the export says when some walls would change (see Export as VTT file).
- **Generate a dungeon**, under New scene's Builder form ("Or start from a generated dungeon"), makes a whole Builder scene on the form's Grid, squares or hexes: rooms joined by corridors, walls, a closed or locked door at every doorway, and a way in at the room nearest the map's edge, a closed door and then a corridor to stairs at the edge. The dialog's choices are Theme, Size, Rooms, Density, Corridors, Corridor width, Extra ways around, Dead ends, Heights, Traps, Secret doors, Lit rooms, Dressing, Monsters (with Difficulty and Party) and DM key.
  - A dungeon can also make a floor of an existing scene (see Several floors).
  - **Theme** has five choices, and each changes more than the floor. Any room 6 by 6 or larger may have a dais 5 ft up with a stair.
    - **Dungeon**: stone and wood rooms, rubble and pits, about 1 door in 7 locked.
    - **Crypt**: stone halls whose rooms 5 by 5 or larger have a ring of pillars, about 1 door in 4 locked.
    - **Cave**: rough caverns joined by bulging tunnels, with rock columns in caverns 7 by 7 or larger, rubble in about 1 tunnel in 3 and no doors at all. The Fog tool's Builder room then reveals every cave the tunnels join.
    - **Mine**: dirt chambers and tunnels, wooden doors (about 1 in 10 locked), rubble in about half the tunnels and open shafts one square across in about 1 chamber in 6.
    - **Sewer**: stone halls with about 1 door in 5 locked, whose corridors run with water. On Wide corridors a dry walkway runs beside the channel, and about half the rooms 5 by 5 or larger hold a cistern crossed by dry walkways to its doors. Water costs double to cross and never closes a way.
  - **Size**: Small, Medium or Large (30, 50 or 80 squares a side) or Custom (20 to 100 across and down), shown in the room's feet. **Rooms** run from 2 up to one per 90 squares and at most 40, and start at 6, 12 or 20 by size, with a hint under the field such as "2 to 10 on this size. Fewer fit when the layout is tight." **Density** is Sparse, Normal or Dense.
  - **Corridors**: Straight ones take the shortest way between doorways that face each other, turning only where they must.
    - Bending ones take a few deliberate turns, their doorways set off the line between the rooms.
    - Winding ones snake from side to side and wind round a room where the rock between two rooms is narrow, so they run longest.
    - The three look different at every size.
    - The rooms stay where they are when Corridors changes, though which rooms are raised and the dressing can change with the doorways.
  - **Corridor width** is Narrow, or Wide with double doors, so Large creatures walk through without squeezing once the doors are open.
  - **Extra ways around** adds loops, so the way back is not always the way in.
  - **Dead ends** (on) adds straight corridors 3 to 8 squares long that end in rock, about one for every four rooms and at most 10, so not every dead end hides a secret door.
  - **Heights**: a slider from Flat to 75% of the rooms raised or sunk by 5 or 10 ft, in steps of 5%, never the entrance room, with the marks Flat, Few (10%), Some (25%), Many (50%) and Most (75%) under it and its value read beside it, such as "About 3 rooms of 12 off flat ground". Each raised or sunk room is reached by a straight flight of stairs from each of its doors. A map with little rock between its rooms may raise fewer.
  - **Traps**: a slider with the marks None, Few (one per six rooms), Some (one per three) and Many (one per two), and a step between each, read as a count such as "About 4 traps", at most 20. While it is above None, **Party level** (1 to 4, 5 to 10, 11 to 16 or 17 to 20) sets how strong they are: their save DCs, damage and pit depths follow the SRD for that level. They are the SRD's example traps. None is in the entrance room, and players see one only once it is found.
    - Every dungeon can hold a Hidden Pit, a Spiked Pit, a Falling Net, a Poisoned Needle, a Collapsing Roof across a straight corridor, and Poisoned Darts along a Narrow corridor at least 5 squares long.
    - A Fire-Casting Statue stands against the wall of a Dungeon or Crypt room 5 by 5 or larger. It is placed only where its fire reaches its plate under every area rule, so changing the room's area rules later never leaves it harmless.
    - A Rolling Stone comes only at Party level 11 to 16 or 17 to 20, on Wide corridors, at most 2. Its stone is a hidden Large object token (Initiative +8, Speed 60 ft, AC 17, HP 100) that the trap shows when it goes off.
  - **Secret doors** (a slider with the marks None, Few, Some and Many, read as a count such as "About 2 secret doors") puts secret doors on extra ways around and on the only door of some rooms, which become secret rooms.
    - Every room but a secret room can still be reached without finding one, and a secret door is never locked or at the top of stairs.
    - Players see plain wall there until the DM marks it found (see Walls and doors).
    - Cave holds it at None, "Caves have no doors, so none are secret.", and the DM's pick comes back with the next theme.
  - **Lit rooms** (a slider with the marks None, Few, Half and All, read as "About 3 of 12 rooms lit") lights a share of the rooms with the theme's light: a fire pit (Dungeon), a candelabra (Crypt), a campfire (Cave) or a lantern (Mine and Sewer), each with its SRD light.
    - While it is above None, a line under it says "The scene starts dark with party vision on, so its lights light it for the party." with **Keep it lit**, which leaves the form's Players see and Bright light as they are.
    - Once tapped, the line says "Start the scene dark with party vision on, so its lights light it for the party." with **Start it dark**. The dialog keeps the tap until it closes.
  - **Dressing** (None, Some or Full, Some by default) places furniture, bones and clutter from the shipped stamps, kept off the ways through each room. Some puts 1 or 2 props in about 2 rooms of 3, and Full puts 2 to 4 in every room.
  - **Monsters** (a slider with the marks None, Few, Half and All, in steps of 5%, read as "About 3 rooms of 12 get monsters") stocks a share of the rooms other than the entrance, one fight a room for the party, from the SRD monsters that suit the theme. It starts at None, where nothing about the dungeon changes.
    - Each stocked room is one encounter at the chosen **Difficulty** (Low, Moderate or High), spending as much of the SRD's XP budget as it can without going over. A room holds at most 6 creatures, and fewer as rooms grow many: 3 a room on Medium and 2 on Large, so every room can hold a fight at once. Difficulty's help gives the budget, such as "Moderate: 900 XP a room for 4 characters at level 3."
    - **Party** is the Encounters panel's party editor: the room's characters by level, followed live, or a party edited for the dialog until it closes. Without a character with a level, Monsters is held at None with "Give the party a level to stock rooms: set one on a character's card, or edit the party below."
    - The themes draw from their own creature types: a Dungeon goblins, bandits, cultists, beasts of the deep, oozes and constructs, a Crypt the undead and their constructs, a Cave beasts, swarms, oozes, fungi and things that lair in the dark, a Mine elementals, constructs, burrowers, goblins and kobolds, and a Sewer rats, snakes, crocodiles, swarms, oozes, otyughs and wererats. A theme's line under Monsters says which.
    - Each creature is a hidden SRD monster token, out of its lair, standing on free floor of its room, never on a trap, a light, a prop, a doorway or the key's pin, and on a dais when it stands on one.
    - While Monsters and Traps are both above None, Party level is set from the party's levels, with "Set from the party: levels 1 to 4.", so the traps and the fights are for one party. A level-up while the dialog is open moves the fights' budget, and the band moves only at the DM's next change of the party or Monsters ("The party is now level 5. The band moves when you next change the party or Monsters.").
    - Changing Monsters, Difficulty or the party keeps room edits, unless it moves Party level, which drops them with Bring them back as any choice does.
    - While the SRD monster list loads, Make the scene is off with "Loading monsters…". A load that fails says so, and None makes Make the scene work again.
    - A dungeon or wing stocks at most 40 creatures, and its scene's floors keep their 500 tokens: past that, "Over the creature limit by 3. Turn a room's monsters off, or lower Monsters." stands under Monsters and Make the scene is off until the rooms fit. A wing whose creatures find no room within that count says "This scene has no room for these monsters. Turn a room's monsters off, or lower Monsters." with Add the wing off, and deleting a token lets them land.
  - **DM key** (on) adds a DM-only Journal page and a DM-only numbered pin in each room.
    - The page "<name> key" is filed in the folder "Dungeon keys". It tells how the dungeon was made, then gives each room's number, size, height, doors, dais, light, traps, monsters and one trinket from the SRD's Trinkets table.
    - A stocked room's monsters read "Monsters (Moderate, 350 of 900 XP): Goblin Boss, Goblin Warrior × 3.", and the page says how to show them: select them with the Select tool (a box drag takes a room's at once), turn off Hidden, and start a fight from the same selection. Made with names Monsters, Difficulty and the party, such as "Monsters Half at Moderate for 4 at level 3".
    - Rooms are numbered from the entrance, room 1, outward. A secret room says so, and a Cave's "Openings" stand for doors.
    - A trap in a corridor belongs to no room, so a closing part, "In the corridors", names each one by the two rooms its corridor joins ("Collapsing Roof between 5 and 6"), the way in's corridor by the stairs at the map's edge, and a dead end's by that.
    - When the Journal has no room for the page, the switch is off with "The journal is full, so there is no room for a key."
  - A seed makes the same dungeon again on the same version of the app at the same feet per square, and with Monsters on, for the same party.
  - The sliders' words count the rooms of the dungeon on screen, as the foot does, so where fewer rooms fit than **Rooms** asks for, Monsters reads "About 9 rooms of 19 get monsters" beside a foot of 19 rooms. Until a dungeon drawn for that many Rooms stands, as while a new size draws, they count the Rooms asked.
  - A slider steps with the arrow keys, goes to its ends with Home and End, and jumps to its next or previous mark with Page Up and Page Down. A tap on a mark's name sets it.
- **A dungeon on hexes**, on Hex rows or Hex columns, draws its rooms with wall lines: one wall or door on each hex side between a room, a corridor, a flight of stairs and the rock, and toward the scene's edge, with no painted floor. Under Theme the dialog says "On hexes rooms are drawn with wall lines: no painted floors, and rubble and water are difficult ground."
  - Rubble and water are difficult ground, pits and a Mine's shafts are hexes 10 ft below the room's floor, and a Crypt's pillars and a Cave's rock columns are walled hexes. Heights, daises and their stairs work as on squares.
  - Size counts hexes as a hex scene's size does: Small, Medium and Large are 30, 50 and 80 cells a side, which on Hex rows hold 34, 57 and 92 rows, and the line under Size reads "250 by 250 ft: 50 hexes across and 57 rows down" (on Hex columns "57 columns across and 50 hexes down"). Custom goes up to 87 cells down on Hex rows, or 87 across on Hex columns, which is 100 rows or columns.
  - Rooms stop at 24 on hexes.
  - A scene holds 4,000 wall pieces, so a hex dungeon keeps at most 3,200 walls and doors. When the rooms asked for need more, it tries one room fewer at a time, up to 12 tries, and the line above the choices says "Fit 18 of 24 rooms. On hexes every wall is a wall line, so fewer fit: Sparse or Narrow fits more."
  - When none of the 12 tries fits, Make the scene is off with "Too many rooms for the walls a hex scene holds. Try fewer rooms or Sparse.", and when not even two rooms fit, with "Could not fit two rooms with walls to spare on hexes. Try fewer rooms or Sparse."
  - A Wide doorway is three hex sides, each a door in the same state, and Corridor width's help says so: "Wide corridors and their doorways are 2 hexes across, with a door on each of a doorway's three sides, so Large creatures walk them without squeezing once the doors are open."
  - The way in leaves by the west or east edge of Hex rows (north or south of Hex columns), on Wide always by the west (north) edge.
  - Traps on hexes are Hidden and Spiked Pits, a Poisoned Needle on a locked door, and Falling Nets, Collapsing Roofs and Poisoned Darts in Narrow corridors. A hex dungeon holds no Fire-Casting Statue or Rolling Stone.
  - Furniture and light stamps stay inside their own room, at least 2 hexes from any doorway. A lit room whose light stamp fits nowhere keeps its light alone.
- **The generator's preview** is the map drawn from exactly what Make the scene sends, with each trap's zone hatched, the entrance ringed, a small ring for each light, a red ring on each creature, the stamps drawn, and each room's number when DM key is on.
  - **Look closer**, over the preview's bottom left corner, shows "Drawing the dungeon…" and then opens the DM view at 40 px a square in the handout viewer, where secret doors show as "S" and traps, secret rooms and room numbers show too. The viewer's zoom works there, and closing it returns focus to Look closer. It is off while the preview is not ready.
  - **Reroll** draws another dungeon from the same choices.
  - Errors that turn Make the scene off (no fit, not made, picture failed, or a Make that failed) stay pinned above the foot while the choices scroll.
  - A seed that stops reading stops any picture still drawing, and the last good picture stays.
  - The **Seed** (16 letters and digits such as `5K7Q-H2MX-A9F3-TWQ5`, read without regard to case, spaces or dashes) makes the same dungeon again on this version of the app, and **Copy seed** copies it in that form, however it was typed. A seed from another version says it makes a different dungeon now. The seed is never stored or sent: the dialog remembers this device's last choices for the room, never the seed.
  - The foot counts rooms (secret ones in brackets), doors (locked and secret ones in brackets) and traps, such as "12 rooms (1 secret), 18 doors (3 locked, 2 secret), 4 traps.", and a Cave says "no doors". With Monsters on it counts the creatures and the rooms that hold them: "…, 4 traps, 14 monsters in 3 rooms." While the next dungeon draws, the foot keeps the counts of the one on screen and changes with its picture, so Reroll stays put on a phone. A line above the choices says when fewer rooms fit than asked or when fewer than two fit, which turns Make the scene off. Make the scene stays off, with "Drawing the dungeon…", until the new dungeon's picture is on screen, so it always makes the dungeon shown. A picture this device cannot draw says so and keeps Make the scene off until a Reroll or another choice draws one.
  - Layout: On a computer the dialog is wide and the preview fills its column, as tall as the dialog's body allows, while the choices keep at least 360 px beside it once the window is wide enough. On a phone the preview stays over the choices as they scroll, and nothing scrolling under it shows above it.
- **Room edits**: **Edit rooms**, over the preview's top right corner, opens room 1's panel in place of the choices and numbers every room on the preview as the key numbers them. A tap or click on a room in the preview, the nearest room within 22 px, opens that room's panel with the room ringed.
  - The panel, titled for its room ("Room 3"), steps through the rooms with **‹** and **›**, and **Done** goes back to the choices.
  - **Height** is Sunk 10 ft, Sunk 5 ft, Flat, Raised 5 ft or Raised 10 ft, with "Each door gets a straight flight of stairs. Where they do not fit, the room stays flat." The entrance room's is off: "The entrance room stays flat."
  - Each door has a row named for its side and where it leads, such as "West, to room 1" or "South, to the way in", with **Closed**, **Locked** and **Secret**. Secret is off with "Only a door on an extra way around, or a room's only door, can be secret." or "A door at the top of stairs is never secret.", and a Cave's panel says "Caves have no doors."
  - **Trap** offers None and each trap with a spot in the room, or says "No trap fits in this room." **Dressing** is None, Some or Full, and **Other props** draws another set for the room. **Lit** is Off or On. **Reset room** drops the room's edits.
  - While Monsters is above None, **Monsters** is Off or On, with the room's fight as its help ("Goblin Boss, Goblin Warrior × 3 · 350 XP"), and **Other monsters** draws another fight for the room. The entrance starts Off and may be turned On. A room with no free floor for one says "No spot for monsters here, so it has none."
  - Each edit draws the dungeon again with that room as set. A height or door edit can move corridors, and with them other rooms' traps, lights and props, while a Trap, Dressing, Lit or Monsters edit changes nothing outside its room.
  - An edit that cannot hold says why under its row, such as "No room for its stairs, so it stays flat.", "No spot for that trap here, so it has none." or "That door cannot be secret here: every room must still be reached without it." On hexes an edit that needs more walls than the scene holds is undone: "That change needs more walls than a hex scene holds, so it was undone."
  - Edits keep the dungeon's layout, so the rooms stay where they are while edits stand. Under the seed, "Edited: 3 rooms. The seed alone makes this dungeon without your edits." comes with **Drop edits**, which goes back to the seed alone.
  - A changed choice, Reroll or a new seed drops the edits, and "Room edits dropped." above the choices comes with **Bring them back**, which restores the choices, seed and edits from before that change, for one step.
  - Edits stay on the DM's device, and Make the scene makes the dungeon as edited.
  - A screen reader hears the picked room in the preview's name ("Room 3 selected.") and each report once.
  - Layout: On a computer the panel takes the choices' column, and on a phone it stands under the preview.
- **Make the scene** sends the dungeon as ordinary builder changes in one Setup step, so Undo setup in Setup history usually takes the whole dungeon back, and the scene's Delete always does.
  - A dungeon sends up to 100 changes, and one more for each creature, 140 at most. Past 60 at once the rest go out paced, and the foot counts every answer.
  - Undo setup takes the creatures back with the dungeon, and the scene's Delete removes them.
  - Each lit room's light stands with its stamp as a DM-only light with its SRD preset, shown in the Lights pane.
  - Undo setup takes the key page and the pins back with the dungeon, and Delete removes the scene and its pins but leaves the key page in the Journal, to be deleted there.
  - Undo setup is refused for the players' scene, saying to move the players to another scene first, or to undo the play step that moved them there (see Scenes and maps). The scene's Delete asks first there instead.
  - Make the scene opens the scene with the Map builder picked, framed on the entrance room, on this device only, so every other device opens it as any Builder scene, and no starting view is stored.
  - The foot counts the answers ("Making the dungeon… 18 of 30") while Cancel becomes Hide, and says "Waiting for the server…" offline. The choices, Reroll and the seed wait while it sends, and after a refusal partway, so nothing changes the dungeon on its way (Copy seed still works).
  - Once the dialog closes on a dungeon sent, New scene's form starts over, so its Create makes no second scene.
  - If the connection drops while a dungeon is made, the app opens the new scene and checks it against the preview before it calls the dungeon complete. A refusal partway, or a check that cannot be confirmed, says so and how to take the scene back.
- **Players and a generated dungeon**: players see only what map discovery shows them, with locked doors as closed and traps hidden until found.
  - A secret door not yet found reads to them as the wall beside it (on hexes, a plain wall piece like every other side), and a secret room stays dark until found.
  - On Explore or Reveal by hand they get a stamp only on ground they have seen, and a light only as what their creatures see lit. They never get the key page, the pins, a light's source, the Rolling Stone's hidden stone, a trap not yet found or a hidden creature, whatever their characters see, until the DM shows it.
  - Where the form's Players see leaves fog off, the dialog warns that every room shows at once, "secret rooms too" when the dungeon has one.
  - With Lit rooms above None, the scene starts on Explore with the light on Dark so its lights light it, whatever the form's Players see, unless Keep it lit is tapped.

### Isometric view

Everyone, the DM and every player, picks how their own device shows the map.

- The **View** button in the top bar, before Fit, shows a square grid in Top-down and a diamond in Isometric, turned with the view. It opens the View menu, a pop-up on a wide screen and a sheet on a phone: "Follow the scene", "Top-down" or "Isometric", then "Turn left" and "Turn right".
  - On a wide screen the pop-up keeps the turn buttons in Top-down too, disabled, with "Turning works in Isometric." under them. The phone's sheet shows them only in Isometric.
  - On the narrowest phones at a large Interface size, or on a crowded wide bar, the button folds into Menu as a **View** row that opens the same sheet, so Undo and Redo keep their place in the bar.
- **Isometric** tilts the map and stands what is on it up: creatures as standees with a ring and a shadow on the ground under them, walls in stone, doors in wood stained darker than a wood floor, windows as panes, pillars topped in lighter stone, map labels, pins and the names of areas and traps.
  - Raised ground stands up with the builder's textures, lighter on the left and darker on the right, and pits sink.
  - On squares a raised floor reads as one surface rather than a stack of squares: its side shows a line only at its ends and where its height or floor changes, and a faint line on top marks each square, grid or no grid.
  - On hex rows and hex columns a raised hex stands as a six-sided block with three sides showing, each side outlined, and a hex pit sinks the same way.
  - A map image's raised ground takes its sides' tone from the art on top, on a hex scene from the art wholly inside a hex the viewer sees whole.
  - **Turn left** and **Turn right** turn the map a quarter at a time, so a wall never hides the creature behind it for good.
  - Switching a map that is still at its fit to Isometric fits it again where holding the zoom would cut its corners, as on a phone with a 14 by 9 map, and switching back to Top-down fits it again too. A map the viewer has moved keeps its zoom both ways.
- **Depth up close**: from 24 px a square, or 48 px with Low power on, walls stand as stone slabs, every side and end in the stone and the top in lighter stone, and walls that meet at a corner, a junction or a crossing read as one mass of stone with no seam between them.
  - Doors and windows stand in a frame of the walls' stone with the same lighter top. An open door stands upright on its hinge, swung back into the room as Top-down's swing shows, and tapping it opens the door's buttons, as tapping its doorway does.
  - Stairs with a direction climb in steps from the ground below them to the ground above, and their sides show the floor they are on. Creatures stand on the steps. Stairs that turn a corner keep a flat top with their marks.
  - Below that zoom a closed door or a window stands as one panel, an open door lies flat with its swing, and every stair keeps a flat top.
  - On a hex scene doors and windows stand in frames as well, while stairs keep a flat top and walls stand without thickness at every zoom.
- The pick is this device's, for the whole room and every scene, until Follow the scene is picked again. Each scene keeps its own turn. A table display picks its own, apart from a member's pick in the same browser.
- **Suggested view**, in the Size and view group of a scene's settings after Starting view, is the DM's: "Top-down" or "Isometric", with the help "Devices that follow the scene show this view." A device that follows the scene switches once a drag, a pinch or a held ruler in progress ends, so the map never moves under a finger.
- Everything works in Isometric as in Top-down: select, drag (a creature climbs a platform and steps down into a pit under the finger), measure, ping, aim areas, open doors, read heights. A tap again on the selected standee picks the one behind it, and the arrow keys move tokens by the screen: Up goes toward the map's edge that faces up and to the right.
- An animated map shows its still in Isometric.
- A creature whose picture carries a 3D model stands as that model (see 3D models, under Images and art).
- Four tools show Top-down while in use, and say so: the map builder, Fog, Line up grid and Trap ("The map builder works top-down. Isometric comes back when you switch tools."). Isometric comes back when another tool is picked.
- Areas stand as their real shapes: a sphere as a sphere, a cone aimed up or down as stored, a cylinder, a cube, a line, an emanation round its creature, each see-through with an outline, down into a pit, so a flier inside one shows inside it, its caught ring round its feet.
  - On a player's device an area stands only where every bit of the ground under it is revealed and in their sight right now (or, without party vision, revealed to them), and lies flat as in Top-down anywhere else.
  - Areas stand nearest the middle of the screen first, and "Building area shapes…" shows while any still lies flat waiting. A DM-only area stands dimmed with a dashed outline on the DM's device.
- Isometric keeps every secret Top-down keeps. On a player's device something stands up only where all the fog under it is revealed to them, and anything else lies flat under the same fog. An open door stands only where all the floor under its leaf is revealed, and stairs climb in steps only where the player has seen every stair of the run and the ground at both its ends. On the DM's device a standee on ground the DM's map shows fogged draws dimmed.
- A screen reader hears each change: "Isometric view.", "Top-down view.", "Following the scene: isometric." and which way the map's top edge faces after a turn.

### What stays square

Hex grids are complete: everything else in this list works on a hex scene, by hexes. Only what follows stays square, and each says so on a hex scene, in plain words, where the DM would reach for it.

- The builder's line on a hex scene, for the modes hexes leave out, reads "On hexes the builder draws wall lines, paints heights and stairs, marks difficult ground, and places lights, stamps and labels. Painted ground needs squares."
- Painted ground and rooms, pillars, automatic walls, the **Square count** row in Map and grid, the Universal VTT import (it makes a square scene) and the export's WxH file name stay square for good.

## Building maps

The Builder tool is the DM's. Its mode picker shows every mode as an even tile with its icon, and the mode chip in the options row shows the picked mode's icon beside its name where the row has room, or the icon alone where the row needs the room for the mode's own controls. A screen reader says Walls and doors and Heights and stairs for Walls/doors and Heights/stairs, on their tiles, the chip and a key's press. Its modes:

- **Brush**, **Rectangle room** and **Shape room** paint floor, and rooms that touch merge into one floor. Brush size goes from 1 to 10 squares across with − and +, for the Brush and Erase. Floors come in stone, wood, grass, dirt and cave. Terrain comes in water, difficult ground, rubble, pits, pillars and stairs.
- Walls go up around rooms on their own. The scene's "Automatic walls" setting picks around every painted cell, around floor only (for terrain painted over a map image), or off (for an imported map that brings its own walls).
- **Walls/doors** draws a Wall, Door, Secret door or Window on a square's edge, marks an edge No wall, or removes it. Doors are open, closed, locked or secret. Players see a locked door as closed, and a hidden secret door as the wall it stands in (see Walls and doors). Drag along a grid line to draw a run. With Door chosen, a tap on a door steps it through closed, open and locked.
- **Erase** and **Erase area** clear everything in the squares: floor, walls, doors, windows, labels, stamps, lights and heights.
- **Difficult ground** marks squares as difficult terrain over whatever is under them, floor or map art, without changing their terrain: Mark or Clear, with the brush or a dragged Area. The marks draw as a thin ochre hatch that leaves the map showing, players see them with the map, and Erase takes them with the rest. Difficult and Rubble terrain cost double to walk through too, and Water costs double for a creature without a swim speed.
- **Heights/stairs** paints ground from 20 ft down to 100 ft up in 5 ft steps. Hold + or − to step quickly. It also marks stairs, which point up toward the higher side. Raised ground looks raised, lighter and casting a soft shadow, and stairs draw their treads. Past 30 ft the look stays the same, so tap the ground to read its height. Heights go over a map image too, so a cliff in a drawn map can be raised. A token placed, dropped or duplicated on raised ground stands on it.
- While Heights/stairs is open, each raised or lowered area shows its height in a pill, such as "↑10 ft". The pills grow and shrink with the map like token names. They draw under token names, condition chips, elevation badges and HP bars, and keep off them. A pill with no free spot at the current zoom shows again once zooming in gives it room.
- **Label**: type, then tap the map. Tap a label, here or with the Select tool, to change its text and size or delete it. Drag it here to move it.
- **Lights**: a tap places a light (Candle, Torch, Lamp, Hooded Lantern, Light or Daylight), up to 100 a scene. Tap one to change its reach, turn it on or off, choose whether walls cast shadows from it, or delete it. Drag one to move it. Players see only the light it gives, never the light itself.
- **Stamp** places pictures: 46 shipped top-down stamps (trees, stones, foliage, village pieces, furniture and rocks) or any token image in the room's library under the picker's Stamps tab, or the 131 props of its Starter tab: Warlock's Gauntlet ruins, wrecks, bones and trees, Poly Haven furniture and gear rendered from above, and Mark Gosbell's flat greyscale props.
  - A starter prop is placed as a shipped stamp is, with nothing copied into the room.
  - A stamp moves by dragging, turns and resizes by its handles, takes one of 8 tints, flips, comes to the front, duplicates, hides from players, or is deleted.
  - Its tint, flip, front, duplicate, DM only, delete and Done sit in the builder's row, or behind ⋯ where the row has no room, on every screen.
- **Add a wing** (chip **Wing**) generates a dungeon in an empty part of the scene, joined to a room already there by a wall or door the DM taps. Drag the wing's area, from 12 by 12 up to 100 by 100 squares inside the scene (on hexes up to 100 hexes across and 100 rows down), tap the wall it joins, and **Generate a wing** opens the wing pane.
  - The row's line moves on as the DM picks: "Drag the wing's area over empty ground, up to 100 by 100.", then "Tap the wall the wing joins." ("Click" on a computer), then "Area 30 by 44 squares, joined at the ringed wall." A new drag or tap replaces its own, and another mode, scene or floor clears both.
  - A tap near no wall, at any zoom, clears the join while the wing pane is closed, so the line asks for a wall again. With the pane open it keeps the join and clears the row's note.
  - Generate a wing is off until both are set. The mode is off on a scene whose Automatic walls are Off: "Automatic walls are off on this scene, so a wing would stand without walls. Turn them on in Walls and movement to add one."
  - On squares the wing joins a wall or door on the grid lines between floor and empty ground, an automatic wall included, and the area may lie over build, which the wing keeps clear of. A door keeps its state, and a wall becomes a closed door.
  - On hexes it joins a wall or door exactly one hex side long on a closed room, and the area may not cover walls or other build ("On hexes the wing's area must not cover walls or other build.").
  - The wing keeps to its area. Its rooms and corridors stay inside it, and its way to the joined wall runs only over the ground between the area and that wall, never round the joined room.
  - On Wide it joins a wall two squares long, or three hex sides that open two hexes onto two. A wall that cannot be joined says why on the row, such as "Tap a wall or door between floor and empty ground." ("Click" on a computer) or "That room is open somewhere else, so the wing cannot tell its inside. Tap a wall of a closed room."
  - Where the party can see part of the area or the joined wall, or the DM revealed part of it to players, the row warns: "The party can see part of the area or the wall it joins, so they see the wing appear there." or "Part of the area or the wall it joins is revealed to players, so they see the wing there at once."
  - Ground the party only explored brings no warning, since their remembered map keeps the old ground there until they see it again.
  - **The wing pane**, titled **Add a wing**, holds **Reroll**, **Edit rooms**, the area line ("Area 30 by 44 squares (150 by 220 ft)"), then the dialog's choices from Theme to DM key, Monsters included and starting at None each time it opens, with Rooms' hint for the area ("2 to 14 in this area. Fewer fit when the layout is tight."). Its foot counts the planned rooms, doors, traps and creatures beside **Add the wing**. Escape or its close closes it, and the area and join stay.
  - The planned wing shows on the DM's map as a ghost: floor and walls faded, doors, stairs, trap zones hatched, light rings, a red ring on each creature and the area's dashed outline. No other device sees it.
  - With **Edit rooms** on, the ghost's rooms carry their numbers, W1 and on, and a tap on a ghost room opens its room panel in the pane, as in Generate a dungeon (see Room edits). The panel names rooms as the ghost does ("Room W3", "East, to room W2"), and its **Done** gives focus back to Edit rooms.
  - Where the planner cannot place a wing, the foot says why, such as "Something stands too near that wall for a doorway. Tap another wall.", "No way from the area to that wall. Reroll, tap a nearer wall or drag the area closer." or "Could not fit two rooms. Drag a larger area over empty ground, or pick fewer rooms or Sparse."
  - On a scene whose Automatic walls go Around floor only, as on a map image, a wing is flat: Heights is off with "Stairs make no walls on this scene, so the wing stays flat.", and a wall whose floor inside is raised or sunk cannot be joined.
  - On a scene without fog the pane says "Players see this scene without fog, so the wing shows at once."
  - **Add the wing** first checks the wing against players' remembered map ("Checking players' remembered map…"), and asks the builder's Remembered map question before any of that map is forgotten. Then the foot counts the changes as the server takes them ("Adding the wing… 12 of 30").
  - If the joined wall changed meanwhile, nothing lands, and the pane closes with "The wall the wing joins has changed. Tap it again." ("Click it again" on a computer). If something moved into the area, nothing lands, and the pane plans the wing again with "Something moved into the area. Generate again."
  - The wing lands as one Setup step, "adding a wing to the scene Keep", so Undo setup in Setup history takes it back, on the players' scene too, until everyone has left the room, which empties Setup history.
  - With DM key on, its key is a page of its own, "Keep wing key", named for the scene (numbered while taken), in "Dungeon keys", and its pins number on from the scene's highest W pin, so a second wing starts after the first.
  - A refusal partway or a dropped connection says what landed, such as "The server refused part of the wing, so it may be missing rooms, doors or traps. Undo setup in Setup history usually takes back what landed.", and a wing that did not land whole sends no key page or pins.
  - Players get the wing as map discovery shows them any build, never its key, pins, traps not yet found or lights' sources.
  - Layout: From 600 px wide the pane is a 296 px card docked at the map's left or right edge, the one farther from the area, as tall as the map between the bars, and as it opens the map pans once to show the area beside it. Below 600 px it is a bottom sheet of at most 60% of the screen's height, its foot in sight and its rows scrolling above it. A sheet too short for its header, two rows and the foot scrolls the header away with the rows.
- **Between floors**, the last mode and present only on a scene of several floors, places stairs and ladders between floors (see Several floors).
- **On a hex scene** Walls/doors draws **Wall lines**: tap points and tap Done, or drag for one straight run.
  - Each run between two points is a wall, door, secret door or window as the Walls/doors choice says, cut into pieces of at most 8 cells. A tap on the first point closes the line, a tap on the last point again ends it, and Undo point and Cancel sit beside Done.
  - Points snap to hex corners while **Snap** (Snap to hex corners) is pressed, the default, and land anywhere on the 1/64 cell lattice while it is not, for walls on the art that do not follow the hexes.
  - With no line begun, a Door tap on a door steps it through closed, open and locked, and Remove takes a wall, door or window off with a tap.
  - **Difficult ground** marks hexes, with a brush of 1, 7 or 19 hexes or a dragged Area taking the hexes whose middles it holds.
  - **Erase** takes everything in its hexes (the brush of 1 to 10 takes the hexes within that many steps less one), **Erase area** the hexes whose middles lie in the box: difficult ground, the walls, doors and windows whose middle lies in an erased hex, and the labels, stamps and lights there.
  - A hex scene's difficult ground can't move to another grid shape, hex rows to hex columns included, and its walls can.
- **On a hex scene** Heights/stairs paints by hexes: the brush takes 1 hex, a hex and the six around it, or two hexes out, and Area the hexes a dragged box holds.
  - A stair points up toward one of its hex's six sides: Auto points it at its one higher neighbor, and six arrows set a side by hand ("Up to the east" and round, from the south on hex columns).
  - Raised hexes look raised as squares do, each hex's sides rimmed or shaded, and the readout names a hex stair's side ("Stairs, 5 ft up, up to the south-east.").
  - Erase and Erase area take a hex's height and stair with the rest.
- **A generated dungeon is a Builder scene** like any other: every builder mode edits it, Fog reveals it, the Fog tool's Builder room reveals exactly one of its rooms (every cave the tunnels join, in a Cave), and Duplicate and Export as image work. On squares its walls are all automatic, so no drawn wall marks the side of a room players have not found, and on hexes each side carries one wall or door piece, so a secret door not yet found is a wall like any other. A secret door is closed and hidden until the DM taps it with Select and chooses Mark found.
- The builder's bar has Undo and Redo buttons, the same undo as everywhere else. "Clear the build" in the scene's settings removes all of the build.
- The builder works top-down: on a device showing Isometric it shows Top-down while open, centered where the selected token is, and Isometric comes back with the next tool.

## Tokens

- Token kinds: player character, NPC, monster, and object or marker.
- Objects and markers draw under creatures, and a larger token under a smaller one, so a Medium creature standing on a Huge one stays in sight.
- Each token has a name (which the DM can hide from players), an image, a size from Tiny to Gargantuan or a custom one, HP, maximum and Temporary HP, AC, Speeds, elevation, facing and conditions.
- The DM and a creature's owners change its size on the fly, for Enlarge or Reduce, a Wild Shape or a polymorph: Size in its action bar, below Conditions and Multi-select, steps it one size larger or smaller, and Size in its Stats picks any, with "Back to Medium" where its character or stat block gives its own size.
  - The creature keeps its middle and its elevation, and its height, reach rings and attached areas follow.
  - Shrunk back on the same device before it moves, it returns to the square it grew from.
  - On a scene where walls stop moves, a player's resize is checked like a move: the creature never crosses a wall, and grows over the squares it filled into the room around them, away from walls the least it must, or keeps its size with "No room to grow here".
  - The DM's changes are never stopped.
  - A size change undoes as one step, keeping damage dealt since, and counts no movement.
  - The DM alone sets and changes a custom size, and a locked token keeps its size for its players.
- On hex scenes, the Size controls name the footprint too: Tiny, Small and Medium take 1 hex, Large 3, Huge 7 and Gargantuan 12. The action bar puts the count below the size name so its buttons stay in place.
- The DM edits every token. Players move and edit the tokens they own. The room setting "Who can move any token" also lets no one (the default), every player, or chosen players move any visible, unlocked token. A drag that is not allowed says why.
- A player's top bar shows their own chip, their name in their color. On a phone the room name gives way to it, down to its first few letters, and before the name itself is cut short, Search moves to the Panels list and the bar's gaps tighten. Where the name would still be cut to less than a letter and its ellipsis, the chip is its dot and caret alone. It opens the You menu, named "Pat, your options": "Thorn's sheet" for each character they own, and "X-card…", which opens the X-card's card in a sheet.
- "Find my token" in a player's top bar jumps to their token. The next press goes to their next one. It also selects the token and opens its action bar, so the next thing to do with it is one tap nearer. In Multi-select it adds the token to the group, never takes one out, and opens the bar.
- HP takes math: `-7`, `+5`, `=20`. Temporary HP is spent first.
- **Typing a number starts an HP change.** With tokens selected, nothing focused and the bar's HP entry showing, the keys 1 to 9 (the numpad too) open the entry with that digit, in the bar's mode, with the cursor after it. Enter applies, and focus goes back to the page so N, H and the next digit work again. A refused entry keeps focus. 0, + and - keep their own jobs.
  - It does not start in a field or a dialog, or in View as a player.
  - A key a device moved to a digit keeps it, and that digit leaves the range here. The shortcut sheet then reads "2 to 9" with "1 is Ruler on this device."
- HP previews use a raised slip with a thin outline and a left stripe: red for damage, green for healing, muted for Temporary HP and set HP.
  - Damage has shared columns for the plus, a text-sized icon, the struck original when needed, the result, and the type in words. Originals and results each line up by their last digit. Untyped damage has a placeholder icon.
  - Changed amounts show the original struck through beside the result, later parts start with an aligned plus, and multiple parts end with a bold total under a rule.
  - Only defenses that affected the hit appear below a separate rule, with small type icons and qualifiers. Defense labels and values share a text baseline. Group saves also name a successful save or Evasion.
  - A multi-selection keeps the incoming parts and adds a short line for each creature whose visible defenses change the hit. Hidden defenses never change a player's preview.
  - The same summary appears in HP entries, typed or multipart rolled damage chips, and group save damage and row overrides. A single untyped damage chip keeps one line. Negative rolled parts count as zero throughout the preview and apply plan.
  - Unrolled formulas wrap inside the slip, between their terms after a + or −, and inside a single term only when it is longer than the line.
  - Override comparisons appear only when the original damage is known.
- **Typed damage** works in the token action bar, the Token panel, character pages, map and tracker multi-selections, rolled damage chips, and the group save and its per-creature overrides.
  - Enter `10 fire` or `10 fire + 4 cold`. An HP field asks for a total per type when a typed expression such as `5 + 3 fire` needs adding first.
  - Each creature takes damage after its own resistances, immunities and vulnerabilities.
  - Players see defense explanations only where they may already read those defenses. Hidden defenses still apply, with HP and log visibility unchanged.
  - Plain numbers, healing and Temporary HP keep their usual behavior.
- What players see of a monster's HP, set per token: nothing, a label (Healthy, Bloodied, Dying, Dead), a bar, or the exact number.
- A colored ring shows ally, neutral or hostile.
- Creatures that share a name are numbered by what the party has seen (Goblin 1, Goblin 2). A token without a picture shows its initials, G1, G2 or "AR" for Ash Rider, the same on the board, in the tracker and in the Characters and Monsters panels.
  - A creature takes its number when the party first sees it. The first of a name the party sees on a scene reads "Goblin". When they see a second, then or later, it reads Goblin 2, and the first reads Goblin 1 if it is still there.
  - Creatures the party first sees at the same moment are numbered top to bottom, then left to right, the lowest floor first, so three Goblins in a row read Goblin 1, 2 and 3 across it. On a scene where players see for themselves, they are numbered in a fixed order that does not follow the board, since an order by place would tell one player where creatures only another player sees stand, and they come after any seen at that moment on a floor where the party shares its sight.
  - Numbers follow the name players read: creatures whose names are hidden read "Unknown creature 1" and "Unknown creature 2", and an Orc shown to players as a Goblin is numbered among the Goblins.
  - A scene and its floors keep one set of numbers, and a number is never given twice there: after Goblin 3 is deleted, the next Goblin seen is Goblin 4.
  - On the DM's board, a creature the party has not yet seen shows in brackets, with outlined initials, the number it would take if the party saw it now, "Goblin (3)", and its Token panel says "Not yet seen by the party. It takes this number when they see it, if they have seen no other first." A lone creature of a name the party has not seen shows none.
  - A creature shown to players under another name reads "Orc (as Goblin 2)" for the DM and its owners, with the initials players see, and its Token panel says "Players read Goblin 2."
  - Renamed and named back while the party watches, a creature takes the next number: "Goblin 2", "Orc 3", then "Goblin 4". Undo and Redo give the numbers back exactly.
  - A creature attached to a character keeps showing its number while no player plays that character, and a duplicate takes its own number when the party sees it. A companion of a character a player plays is never numbered.
  - A scene keeps numbers for 100 creature names the party has seen there. Past that, new names get no number, and the Token panel says "The party has met 100 creature names on this scene, the most it keeps numbers for. New names get no number here."
- Each creature shows its AC on a small shield in the bottom left corner of its token. The DM sees every creature's, a player sees the AC of the creatures whose stats they have: their own character and creatures they own. A dead creature's shield hides, and on a token too small for it the action bar still says its AC.
- Names, condition chips and badges draw above every token and the fog. They scale with the map and make way when crowded. On a top-down board a name also stays between the screen's sides, so beside an edge it is cut with an ellipsis or moves to another side of its token.
- Hidden tokens are translucent to the DM and never reach players. A locked token shows a padlock and cannot be dragged.
- A token sits on the creatures layer or the objects layer, under creatures.
- A token at 0 HP shows as dead or dying.
- Each token has three notes: "For everyone", which everyone who can see it reads, written by the DM and its owners, "On the card", the character's or monster's notes for the DM and the card's owners, and "For DMs only".
- Up to 6 other images per token, swapped with one tap for Wild Shape or a disguise. Only the DM and the token's owners get the list. In the token's panel, "Add another image" sits beside "Change image", and its tooltip and the picker it opens say what other images are for.
- A token's panel starts with its picture and name, then a line that says what it is and its size, such as "Level 5 character · Medium (5 ft)", "Monster, CR 1/4 · Small (5 ft)" or "Companion of Bree · Small (5 ft)", and under it its quick numbers: AC on its shield, Speed after its footprints, "PP" for Passive Perception, "Init" for Initiative, its elevation off the ground and a link to its sheet, each only where your copy of the room holds it.
  - Where they do not fit on one line, AC and Speed stay on the first and the rest go together onto a line of their own, so no number stands alone. A Speed with several modes stays whole beside AC, wrapping between its modes where it must.
  - Then for a monster or NPC its stat block, whose row says while folded which block it is, such as "Wolf, CR 1/4", then what is grouped by use, each group one fold with a one-line summary while folded: Combat (Hit Points, conditions, Uses, Reaction, range rings and rest), Notes, Position (elevation, facing, attaching and sight) and Image (change, crop or remove the picture, and other images). Stats, token settings, a companion's settings and owners fold away at the foot, then Remove.
  - What the token's action bar and its tracker row offer is in the panel too, in the group of the same name: Uses and Reaction used in Combat, Attach, Get off, Let go and Put down in Position, with the bar's line of what it rides, carries or drags, Duplicate at the end of the DM's token settings, Dismiss in Remove for a companion's player, and for a player lent a character's token, its Size alone in Stats while the token is unlocked.
  - Position shows its attach controls alone to a player who may use them on a creature that is not theirs, such as Let go of their character beside the name of the goblin dragging it.
  - Combat's summary says "Reaction used" while the creature's Reaction is spent, to everyone who sees its row's tag.
  - Combat starts open everywhere, and another creature's Notes starts open, since it shows only with the DM's note for everyone. This device remembers which you opened, your own creatures' apart from others', so folding another creature's Notes never folds your own.
  - Max HP and Temporary HP always sit side by side, with their labels above them on a narrow panel.
- Range rings around a token, such as 30, 60 and 120 ft: preset circles to tap on and off, and a "Custom ft" field for any other distance, up to 4 rings. With 4 on, a line says so, and the other presets and the field stay reachable by keyboard and screen reader, which hear why they do nothing.
- A token can carry a light (Candle, Torch, Lamp, Hooded Lantern, Light, or a custom one), set by the DM and its owners. A scene lights up to 20 token lights. Past that the DM cannot light another, while a player's torch is never refused: the party's own lights light first, and the scene's Light and weather settings tell the DM how many light nothing.
- A character's token can link to its owner's D&D Beyond sheet.
  - The Sheet link field takes every form the D&D Beyond step takes: a link without https:// such as `www.dndbeyond.com/characters/12345678`, or the character's number alone, and saves it as that character's page. Any other link must start with https://.

### Several tokens at once

- Select several tokens with Shift or Ctrl and a click (Cmd on a Mac), with "Multi-select" in a token's action bar or the Initiative panel, or with a box drag: Shift or Ctrl and a drag on empty map with a mouse, or any drag on empty map while Multi-select is on. Drag any of them to move them all.
- One drag moves at most 100 tokens, counting the selected tokens and everything they carry. A drag of more says "Drag at most 100 tokens at once." and moves nothing, and the selection stays. The arrow keys move a group of any size.
- With Multi-select on, a tap on empty map hides the group's action bar and keeps the group, and "Actions" in the Multi-select bar brings it back. A tap on a token in the group takes it out. Done ends Multi-select and lets go of the group, and so do Escape and Android's Back while the bar is hidden.
- The group's action bar offers one HP entry for all of them, Conditions, and elevation up and down 5 ft. A mouse drag that starts on the bar selects none of its words, since the bar often stands over the tokens.
- The DM also gets Roll, which opens the Dice panel's group rolls, Request a roll, Hidden, Locked, Start a fight or Add to the fight (objects stay out of the fight), Delete, and More: ring color, size, layer, image, how players see HP, hiding names from players, "Always visible, even under fog", and owners.
- Each action shows only when you may use it on every selected token, except Request a roll and Start a fight or Add to the fight, which show when any of them can take part. A player who selected their own creatures gets conditions and elevation.
- **Save**, for the DM, on the group's bar opens the group save for the selected creatures at once, with its own ability picker. A page that already holds rolls asks to replace them first, in the bar.
- **All 4 Goblin Warriors**, for the DM, in a monster's action bar (on a phone, the expanded bar), selects every living token of that monster on its scene as a group, hidden ones too, in number order, and counts only those, so the dead are never in the group. It shows when two or more are alive, and not for a lone or renamed token. The group's HP entry, Conditions, Roll and Save then follow.
- A change to the whole group undoes as one step.

### Riding, carrying and dragging

- Attach, in a token's action bar after Light, lists what it can ride, carry or drag within 5 ft, nearest first, each as what it does: "Ride Warhorse", "Perch on Bree" for a Tiny creature, "Carry Torch", "Get on Cart", "Carry Kobold" for a creature the viewer sees Grappled, and "Drag Goblin 2".
  - The DM's list goes on to tokens up to 30 ft away under "Farther away", for setting up a scene.
  - The list takes the arrow keys and Enter.
  - An empty list says "Nothing within 5 ft to ride, carry or drag.", and tells a player that a grappled creature can be dragged once the DM marks it Grappled.
  - The list opens as a pop-up on a screen 900 px wide or more and as a sheet from the bottom on a phone.
- Ride asks Controlled (the default) or Independent, two words side by side, with a line under them saying what the chosen one does: "Warhorse moves on Bree's turn." or "Warhorse keeps its own turn." The rider's Token panel shows the same choice under its tags.
- A holder carries what it holds: drag a warhorse and its rider rides along, a cart takes its passengers, a creature the torch in its hand, each with what those carry in turn.
  - What rides takes its holder's change of height.
  - Where its holder stops squeezed in a narrow space, what sits on it sits on the squares or hexes the holder squeezes onto, the one nearest its place, so its light and sight are there with it (a Large mount's rider rides on the mount's one square or hex in a corridor).
    - On hexes it does so all along the walk.
    - On squares it keeps its own seat on the way, and where the holder's walk ends squeezed each passenger takes a square of its own while there are enough, the nearest one left to it, so four passengers on a Huge mount squeezed in a corridor two squares wide keep four squares as it walks on and out, from any seats. With more passengers than squares, the rest share their nearest.
    - Where the holder stands up again, what sits on it keeps its own seat when the walk only passed through the narrow space. After a stop squeezed, the walk that stands the holder up gives it the seat of the holder's full space nearest where it sat, carried by the move: a Large mount's Medium rider takes the mount's top-left square, or on hexes the hex the mount counts its steps from.
    - A rider on a mount half a square off the grid keeps its square of the mount when it moves, and the creature the rider leads stays in tow.
  - On squares, what a holder drags follows it in single file on a walk that ends squeezed: each walks the holder's own line and stops just behind the one ahead, the one nearest the holder first, so a goblin a warhorse drags goes with it into a corridor one square wide.
    - Only those that stay within reach of their own holder there go: a second goblin the warhorse drags would end 10 ft from it, so a player's drag stops before the corridor and names it, and one the players cannot see lets go there instead.
    - A rider every player sees who leads a prisoner can ride into a corridor in single file when the rider's seat there keeps the prisoner in reach.
    - When a trap stops a creature that drags others in single file, each one it drags stops a step back along its own way, clear of the creature ahead and still in tow. Where that is not possible, they stop where the trap caught them. Otherwise what it drags walks beside it, and the drag finds a way they all fit.
  - It holds on all the way, and the walking ruler from a rider runs where the rider sits.
  - A dragged creature ends on its own squares or hexes, inside the scene and off every creature that holds it. Where its walk would end elsewhere, it takes the nearest full-size spot in its holder's reach that a step reaches through no wall, or else it is let go where its walk last held.
  - A dragged creature follows beside its holder on its own ground, and comes loose once it is out of reach. A teleport leaves dragged creatures behind, and a move to another scene takes everything.
- Dragging the rider of a controlled mount, or a rider that covers its whole mount, moves the mount, which needs the right to move the mount: "Warhorse carries Bree. Tap Get off to step down." ("Click Get off" on a computer)
  - Another device that takes the rider off the mount in the middle of the drag, by moving her or by Get off, ends the drag as a cancel, so the mount stays where it stands and the drag sends nothing. One that moves the mount with her on it leaves the drag going, and the mount lands where she is let go.
  - Drop a rider on any hex or square of her mount's new space and she sits there, with what rides her, when the mount walks there at full size. A rider dragging a creature the player dropping her can see keeps her own seat. A creature she drags that players can't see is set down beside her, in her reach, where a clear spot is left, or let go.
  - The mount goes where it keeps the rider under the finger: full size where it fits there, else squeezed onto the squares or hexes under the rider, so from any seat a drag into a corridor one square or hex wide takes the mount in.
    - On hexes the mount takes a full stand that holds the hex she is dropped on wherever one fits, and she sits on that hex, so where the only one that fits holds it at its edge, as on hex rows at the mouth of a corridor one hex wide that runs east, she lands under the finger, the mount full size across the mouth. Dragging a creature the player can see, she keeps her own seat, so the creature stays beside her.
  - It reads the square or hex the rider is dropped on, not where in it the finger lifts, so a touch and a mouse drop there land the mount alike.
  - Out of a squeeze the mount has several stands equally near, and the rider takes the same seat on each: on a Large mount its top-left square, or on hexes the hex it counts its steps from. The mount takes the one that puts her on the square or hex she is dropped on, so a rider dragged out of a corridor onto open floor lands under the finger.
    - A player's drag prefers a stand where the mount is clear of a rise's or a pit's edge, and she sits on the square or hex she is dropped on where that stand holds it, so dropped beside a rise she lands under the finger, the mount beside it. The DM's drag lands her under the finger, the mount across the edge.
    - Where no stand among those equally near both fits and puts her there, as on a room's square beside a corridor's mouth, she lands on the nearest square or hex one of them gives her.
    - A player's drag never takes one that would leave a creature she drags on the rock beside her: dropped on the square below and right of a corridor's mouth, she lands on the square below the mouth, with the goblin she drags in the mouth behind her. The DM's drag, which never checks what the mount drags, lands her under the finger there.
    - Where a creature the walk can't pass, such as a hostile orc in the corridor's mouth, closes the way to that stand, a player's drag stops and the note names it ("Orc is in the way.").
  - Outside that tie a ledge never moves it from there: where the mount would stand across the edge of a rise, the DM's drag lands it there, as a drag of the mount itself does, and a player's walk stops at the ledge and says so.
  - Any other carried token drags alone: dropped on its holder, or within 5 ft of the creature dragging it, it stays attached, and anywhere else it comes loose.
  - One dragged off a holder that stands on the ground walks and lands on the ground, as a Get off does, crossing a step under the holder until it first clears it, but stepping off no cliff at the holder's side and climbing no ledge beyond it, and its line, label and stored cost read that walk.
  - A selection that holds a holder and what it carries moves each once.
- Get off, Put down and Let go show on a carried token's bar.
  - A carried creature keeps Attach beside Get off, offering only Carry and Drag, so a rider can pick up a torch or drag a grappled foe, and changes mounts by getting off first.
  - Get off puts the creature on the first free spot beside its holder, clear of the squares the holder stands on (the ones it squeezes onto while it squeezes, so a rider gets off into the corridor), and with none it is disabled, with "No room to get off." under it.
  - Put down and Let go leave it where it stands.
  - Players take back any of the three, or a Ride, with Undo move.
- A carried token draws right after its holder.
  - A rider that covers its whole mount draws inset so the mount shows around it.
  - A press in a holder's middle takes the holder, so a creature carrying a lamp, an owl and a chest drags by its middle and each of them nearer its edges.
  - A thin dashed line ties a dragged creature to its holder.
  - The bar's group line names the link in the Token panel's words: "Riding Warhorse", "On Bree" or "Dragged by Thorn" on a carried token, and "Carrying Bree, Torch" and "Dragging Goblin 2" on a holder, each name a button that selects that token, with Let go or Put down beside each one a holder carries.
  - The Token panel tags the link the same way: "Riding Warhorse", "On Bree", "Dragged by Thorn", "Carries Bree and Torch".
- Mounted combat, as the 2024 rules have it.
  - Getting on or off a mount on the rider's own turn costs half the rider's Speed, and a player gets on a mount only on their own turn.
  - A controlled mount takes its rider's Initiative and goes right after the rider: it moves and acts on the rider's turn, its moves count against its own Speed, the moved pill sits on the mount with the rider's own movement under it ("Bree: 15 ft"), and its Reaction comes back with the rider's.
    - Its own row that round only marks time, dimmed in the tracker, and a mount that already had its turn this round is passed over until the next.
    - When the mount's own row is acting as it is mounted, its options offer the DM "End turn and move after Bree". That finishes the turn in the original order before moving the mount, so no creature between it and its rider loses a turn.
    - Getting off ends the sharing at once.
    - A ride taken before the fight starts moves no row: the mount keeps its own Initiative and place and still moves on its rider's turn, so a mount that rolled higher acts on its own turn and on its rider's each round, until the DM's "End turn and move after Bree" on its row puts it right.
  - A rider the DM hides, or one whose initiative row the DM hid, never shares its mount's turn or moves its row, so the tracker gives nothing away. A ride on a scene the players are not on moves no row and shares no turn either, including a rider whose row belongs to its character rather than to a token.
  - A row the order setting keeps from players until its first turn stops only the row move, at a ride taken before that turn. When the turn comes the row shows and the mount shares it, so a mount whose row stayed ahead of its rider's can act on its own turn and on its rider's each round, until the DM's "End turn and move after Bree" on its row puts it right.
- The tracker tags a rider's row "Riding Warhorse", and a controlled mount's "Controlled by Bree: moves and acts on Bree's turn (Dash, Disengage or Dodge)".
- Dragging or carrying a creature every player sees costs 1 extra foot per foot, as difficult terrain does, unless it is Tiny or two sizes smaller than its holder.
- When Prone or Unconscious lands on a rider or on its mount, the DM's device says "Bree may fall off Warhorse: DC 10 Dexterity save.", with "Ask for the save" for a player's rider. Nothing falls off by itself.
- On a scene where walls stop moves, a holder's drag finds a way that fits every creature it drags beside it that every player sees, so a grappled goblin walking beside it comes through a 10 ft gap with it.
  - A drag that ends squeezed takes the holder's own way when each of them can follow it there in single file, on hexes when each of them every player sees is Medium or smaller.
  - With no such way the drag reads "No way through", the group stops where its holder, or one of those creatures, meets a wall, on a spot where no wall passes through the footprint of the holder or of a creature it drags, and the note names the one that cannot follow when the holder alone could go ("Goblin can't follow through there.").
- Hidden stays hidden: a hidden imp on a villain's shoulder never reaches players, and no stop, cost, refusal or undo depends on a token or link they cannot see. A visible torch held by an invisible creature floats along with it, as at the table.
- A token carries at most 8 others, a chain of carried tokens is at most 3 deep, and a whole carried group, the top holder and everything under it, is at most 20 tokens.
- On a hex scene a link reads hexes.
  - A rider or passenger sits on its holder's hexes, on the one nearest where it stood, and a move that leaves it beside them, off its holder's hexes, lets go.
  - 5 ft is one hex step from the holder's hexes, for the Attach list and a drag alike.
  - A carried creature's leg counts the hexes it was taken, and where walls stop moves a holder's drag finds a way through that fits every creature it drags beside it, as on squares, each at its own full size, so a Large creature is never dragged into a corridor one hex wide. On a player's move, a hidden dragged creature stops at the last reachable full-size stand before the wall, including the mouth of such a corridor.
  - What a holder drags follows it in single file on a walk that ends squeezed when each one every player sees is Medium or smaller: each walks from its own hex onto the hex the holder counts its steps from where it sets out, by way of the hex the nearest one ahead of it in the file started on where that is as near, then on hex by hex along the hexes the holder counts its steps from, and stops on the last hex of that way clear of the holder and of those ahead. So a goblin a warhorse drags goes into a corridor one hex wide on the hex right behind it, follows it on round a turn or along a row of hexes that zigzags, and when the warhorse backs up a hex, takes the hex the warhorse left.
    - A holder squeezed in a corridor one hex wide that is dragged out into the open stands up at the mouth, and what it drags beside it comes out with it.
    - A creature the players cannot see never changes that choice: a hidden one Medium or smaller follows behind the rest, and a larger one walks beside the holder by its place and stops where it last fits.
    - Only those that stay within reach of their own holder there go, as on squares, and whether a second goblin does turns on how the warhorse's full footprint lies along the corridor.
    - When a trap stops the holder, each one it drags steps back along its own way onto a hex none of the others stands on, as on squares.
  - Wherever a holder stands squeezed, each passenger takes hexes of its own while there are enough, the nearest first, so three riders on a Huge mount squeezed onto three hexes take a hex each. A fourth shares its nearest, a Large rider there takes all three hexes, and a passenger too big for those hexes keeps its own seat.
  - Get off puts the creature on the first free hex beside its holder's hex (the one it squeezes onto while it squeezes, so a rider gets off into the corridor), trying that ring from the east and clockwise on hex rows, or from the south and counterclockwise on hex columns, then out ring by ring.
  - A ride still needs a mount at least one size larger.
  - A switch to or from hexes keeps the scene's links, and one the new grid no longer holds lets go at its next move.

## Images and art

- The image picker gets an image six ways: Icons, Starter, Device (an upload, or the camera roll on a phone), Link (an image's web address), Search the web, and Library. Pasting a copied image works there too, and in New scene's Map image, a scene's Map image and phases, Show a handout and the stamp picker. On a computer, the DM can paste over the map and choose what it is for, and the choice opens New scene or Handouts even when its group is folded.
  - Layout: On a phone the sources stand in two rows of three, both as tall as the taller, which is the row where Search the web takes two lines.
- **Icons**: 4,180 game-icons.net icons, each on a colored disk, found by name or artist. Picking one needs no upload and no search, so it works when web search is used up, and once the icon list has loaded it works offline too. Each icon names its artist and license where you pick it.
- **Search the web**: type "goblin archer" and tap a result. It searches Google Images, with safe search on, while the server has a Google search key and searches left this month. Otherwise it searches Openverse's openly licensed images, and "Search Openverse instead" asks Openverse on purpose. An Openverse image keeps its credit (title, author, license and what was changed), shown in the library and the token panel.
- **Starter packs**: 501 openly licensed works in 14 packs, each from one artist or project, ready for a DM with no art of their own.
  - They have a selector of their own wherever art is picked, showing only the packs that fit: the image picker's Starter tab (tokens and portraits), "From starter packs" under New scene's Map image (maps) and in Show a handout (pictures to show), and the stamp picker's Starter tab (props).
  - Each lists its works by pack and then by category inside the pack, such as Dragons or Undead, with a search over names, categories and tags across the packs shown. A tap on a work shows its name, pack, author and license, and Use takes it.
  - On a short screen, such as a phone held sideways, that line and Use stay at the foot of the window, as the Icons tab's do.
  - Thumbnails show loading, and Use shows busy until the copy lands or says plainly why it failed.
- **Starter tokens and portraits** (302): the Illustrated Bestiary (60 monsters in color), Cute Heroes and Monsters, Dungeon Crawl Stone Soup monsters (pixel art, scaled up sharp), Lemurs Fantasy Portraits, Fantasy RPG Portraits, Flare Hero Portraits, and Historical art's people and creatures.
  - Use copies the picture into the room's library and opens the crop editor, as a Library pick does.
  - A player gets the Starter tab in the image picker of the creatures they own, such as their character, since a token image is the one kind of art a player may add.
  - A player's pick takes as long, and counts toward the hourly limit the same, whether or not the room already holds the work, so neither shows what the DM has picked.
- A starter pick of a map, token or handout becomes the room's own image, with its credit (title, author, license, the credit line its author asks for, such as "Cartography by Dyson Logos", and what was changed), shown in the library and the token panel.
  - It never counts toward the room's storage, and a backup carries it with its credit.
  - Moved to a server that ships the same work, it stays a starter pick there.
  - Picks have an hourly limit of their own, apart from uploads. The DM picking a work the room already holds costs nothing, and a player's pick always counts.
- Crop to a circle with zoom and pan. The ring takes the disposition color.
- A player's upload is refused for space only once the room is at its storage limit, and each player has 30 uploads and link imports an hour of their own.
- The server checks, resizes and re-encodes every image and strips its metadata. A video is never re-encoded: the server reads only its headers, keeps what playback needs and zeroes the rest in place, location and names included.
  - It decodes only what the picture needs: the first frame, its colours and its orientation. Text, comments and other metadata are left out before anything decodes the image, so they cost the server no memory. An image whose structure does not hold together is refused.
- Each image format the server reads has a pixel limit of its own, read from the image's header before anything decodes it: 100 megapixels for a JPEG, a PNG or a WebP, and less where the format's decoder needs more memory, for a progressive JPEG (45, or 32 in CMYK), an interlaced PNG (26 to 80, by its bit depth and channels) and a GIF (50).
  - Each also has a longest side, since a very wide image needs more memory than a square one of the same pixels: 65,500 pixels for a JPEG, 16,383 for a WebP, 14,336 for a GIF, 12,288 for a progressive JPEG in colour (10,240 in CMYK), and for a PNG from 131,072 down to 8,192 by its bit depth, channels and interlacing.
  - An image over its limit is refused with words that name the limit, such as "That image has more pixels than the server can read: GIF images can be up to 50 megapixels, such as 7,071 by 7,071. Save it smaller, or as a JPEG or PNG, and try again." or "That image is wider or taller than the server can read: PNG images like it can be up to 16,384 pixels on their longest side. Save it smaller, or as a JPEG, and try again."
- The server keeps a map at up to 8,192 pixels on its longest side, and one with transparency at up to 37.7 megapixels as well, such as 6,144 by 6,144, so a long one keeps its length.
  - A WebP map with transparency past 37.7 megapixels is drawn down to that on the device before it uploads, which leaves the server less to read and keeps its transparency at the size the server keeps. Where the browser can make neither a WebP nor a PNG of it within the upload limit, as Safari may for a detailed map, it goes up as it was instead, so its transparency is never lost to a JPEG. A phone or an iPad does this only within what its browser can draw.
  - A map whose alpha channel is opaque throughout counts as opaque, and so does one whose phone-sized copy and thumbnail come out opaque, which is then kept without its alpha channel.
  - A map the server cannot make within the memory it has is refused with words that say to save it smaller: "That image has more pixels than the server can read. Save it smaller and try again."
  - An upload that comes while the server itself is short of memory, or while the server's admin import reads an image, waits or is answered busy, and the app asks again on its own.
- The server reads no AVIF. An AVIF picked on the device, as a token, a handout or a map, is drawn again as a WebP before it uploads, whatever its size (a PNG or a JPEG in Safari, which encodes no WebP). One the browser cannot convert is refused with words that say to save it as a JPEG, PNG or WebP. An AVIF link, or a search result that turns out to be one, is refused with words that say to save the image and upload it from the device.
  - A map over its format's limit, of pixels or of its longest side, from a file or a Universal VTT file, is drawn again as a WebP before it uploads, at its own size up to the 8,192 pixels the server keeps, so it goes up whenever the browser can decode it. A phone or an iPad does this only within what its browser can draw.
  - Token, handout and model images are drawn down on the device before they upload, which keeps them far inside every limit.
- The server decodes each image in a process of its own, one at a time, and ends one that runs past two minutes. An image it could not read that way is refused, and the next starts fresh. Each decode keeps its temporary files in a folder of its own on the image volume, removed however the decode ends.
- The room's library keeps every image for reuse.
  - The DM's library marks images nothing uses as "Not in use" and deletes them one at a time or all at once ("Delete N not in use", under Cleanup at the foot), on a second tap. An image in use cannot be deleted. Undo cannot bring back a token or anything else whose image was deleted since.
  - Images picked from the starter packs sit after the room's own, in a "Starter packs" fold that starts closed, in the Library panel and the picker's Library tab, so they never crowd the DM's own maps and tokens. New scene's "Or use a map already in this room" and the handout form list them after the DM's own too, apart. A deleted pick can be picked again.
  - If the list of the room's images does not load, the Library and the stamp picker say so in one line with Try again, and still show what the room already uses, such as the images on its tokens and the DM's handouts.
- A tap on an image in the Library opens it large in the same viewer, so the DM can look at any handout, map or token image, and a player at any token image they can see. The viewer's header gives the image's size, its credit where it has one, and for the DM whether it is in use, with Delete for one not in use. The DM's library lists handouts first, and marks each image "In use" or "Not in use" in its corner.
- The DM's Library lists a video among the maps as a film strip with its length, such as "0:42", and In use or Not in use.
  - A tap opens it in the viewer, which plays it muted and looping while the board lets go of its own copy, turned and stretched the way it shows on the map, with its size as it shows, length and stored size, and Delete for one not in use.
  - Where this device shows the still, the viewer shows the still of the first scene or phase that names the video.
  - "Or use a map already in this room" lists stills only.
- The DM's library shows a PDF handout as one item with its page count. A tap opens it with every page, and Delete removes it with its pages.
- A monster's default image: set it once, and every token of that monster placed afterwards starts with it. "Apply to N tokens on this scene" puts it on the ones already there.
- Every SRD monster comes with a default token: a game-icons.net icon on a disk colored by its creature type (a wolf's head on brown for a beast, a skeleton on black for the undead), and dragons in their own color. It applies in existing rooms too, and nothing is stored until the DM changes it. A monster's page shows the default with its credit. "Change image" sets the room's own image for that monster, and "Use the default icon" goes back to it.
  - Layout: a monster's picture buttons, on its page and in the monster editor, stand beside the picture where the widest fits and under it at full width elsewhere, as on a 320 px phone at 130%, each label on one line.
- Every piece of art that ships with the app, the starter packs included, is openly licensed and credited on the About page and in CREDITS.md. Each starter pack was checked for signs of AI generation: its page and its dates, and every work in it by eye.

### 3D models ([design](docs/design/design-v1-token-models.md))

A picture can carry a 3D model, which its creature stands as in Isometric.

- **3D model**, after Crop beside a picture, opens the 3D model sheet: a sheet from the bottom on an upright phone, a dialog elsewhere. It sits beside every picture that can change: a token's Image group, a character's page and card, a companion's block, the group edit sheet, and a monster's page beside Change image.
  - The DM adds one to any of them, and a player to the tokens and characters they own.
- **Choose a file** reads an STL, OBJ or GLB on this device ("Stands in Isometric in place of the picture. STL, OBJ or GLB."), showing "Reading the file…" and then "Drawing its 8 views…" with **Cancel**, which stops at once.
  - The file stays on the device. The room keeps one image of the model's 8 views, which is all any other device downloads.
- The preview stands the model on its ring over four squares of floor, as Isometric draws it. **Turn left** and **Turn right** turn it 45 degrees a press, and Left and Right do the same with the preview focused. A screen reader hears the view, such as "The model, seen from the front left".
- Each option draws the views again: **Color** (Stone, Bronze, Bone, Iron, and "Picture's color" where every wearer has a picture), **Stand it up** ("Lying down or upside down? Tap until it stands."), **Turn its front** ("Which way it faces at Facing 0°: away up the map.") and **Size**, from 50% in 10% steps ("100% fills its square. Its base, if it has one, fills it exactly.").
  - Color shows for an STL, an OBJ and a GLB with a part that has no material. A GLB otherwise keeps its own colors, textures, vertex colors, cutouts and see-through parts, drawn matte.
  - Size stops where the model would draw soft, and says so, such as "This model stops at 160% to stay sharp."
- **Save** ("Saving…") puts the model on the picture and closes the sheet. A wearer with no picture also takes the model's front view as its picture, so Top-down shows the figure.
  - **Cancel** asks "Discard this model?" once a file was read.
- "Or use one from this room" lists the front view of each model on a picture the viewer can see, and a tap takes that model with no file. A wearer with no picture takes the picture the model came on.
- With a model, the sheet shows its stored views, "To change its color, size or which way is up, choose the file again.", **Choose another file** and **Remove model**.
  - Remove model takes a second tap ("Tap again to remove", "Click again to remove" with a mouse) for everyone, since a player has no Undo for it. The DM's Undo setup brings the model back.
- Every change of picture keeps the model: Change image, Crop, an icon, a pasted picture, a placed monster, Duplicate and "Apply to N tokens on this scene". Remove on a picture with a model asks "Remove both?", with "Removes the picture and its 3D model." under it.
- A model rides on its picture, so each of a token's other images keeps its own, and wearing one, as for Wild Shape, swaps the model with it. A disguise's true face and its model reach only the DM and the token's owners.
- In the group edit sheet, 3D model goes on each token's own picture, Change image keeps each token's own model, and Remove model takes each one off after the same two taps. Picture's color draws one set of views per different picture, each token in its own picture's color, up to 6 ("Picture's color works for up to 6 different pictures at once.").
- In Isometric a creature stands as its model where its standee would stand, with the same ring, shadow, facing tick, selection and fog. A view turn or a press of Facing shows the view that angle needs, and the model grows and shrinks with the creature's size, so Enlarge needs no new file. A tap on a clear corner of a model reaches the creature behind it.
- A dying, dead or stable creature stands as its picture with Top-down's marks, and so does one whose views have not arrived yet. Top-down, Initiative, the party bar and the panels keep the picture.
- A hidden creature's model never reaches a player, and neither may a player's device fetch its views.
- 3D models are Isometric view's part on a device (This device, Features). Hidden there, the 3D model button, its sheet and the Library's 3D models go from that device, and the preview's Left and Right leave its shortcut list. **Show Isometric view** stands where the button stood and under the Library's 3D models heading. A model already on a picture still stands for everyone else, and hiding sends nothing.
- The DM's Library lists the models' views under **3D models**, by their front view, with In use or Not in use and Delete for one not in use. Cleanup's "Delete N not in use" takes them too.
- STL reads up to 512 MB and OBJ up to 256 MB. A GLB reads up to 64 MB on a phone or tablet and 256 MB on a computer, and draws up to 500,000 triangles on a phone or tablet and 1,000,000 on a computer. A `.gltf` file reads "Save it as GLB (one file) and pick that."
- Adding a model needs Chrome, Edge, Firefox 105 or later, or Safari 17 or later. Any browser shows the models others added.
- Layout: The preview is 240 px square, and 200 px under 360 px wide or at a larger Interface size. It and its turn buttons stand at the sheet's left edge.

## Conditions and statuses

- The 15 conditions of the 2024 rules, each with its rules text from SRD 5.2.1 behind "Rules text" in the Token panel.
- Exhaustion levels 1 to 6, with a level badge.
- Common statuses: Concentrating (with the spell), Hidden, Flying, Dodging, Raging, Blessed, Baned, Hasted, Hunter's Mark, Hexed, Marked, Surprised, Heroic Inspiration and Readied action. Bloodied shows on its own from HP, Dying (with Death Save pips) and Dead come from HP and Mark dead, and Reaction used is a switch on the Initiative row and in the Reaction section of the creature's Token panel and of a character's page, for the DM and the row's owner while the creature is in the fight. A companion that shares its character's turn has a Reaction of its own there.
- Custom statuses take an emoji or a letter, a color and a label.
- A token's action bar has a quick Conditions grid, each condition named under its icon.
  - Layout: Each grid's rows are as tall as its tallest tile, so a name on two lines, such as Heroic Inspiration, leaves its row even.
- **C opens the Conditions** of the selected tokens, with the first condition focused. Escape closes the grid and puts focus back on the Conditions button, with the bar still open.
  - On a phone, C grows a resting bar with the grid open, and Escape rests the bar again with focus on its Conditions. Where the resting bar has no room for Conditions, as on the creature's own turn, Escape leaves the bar grown instead, focus on its Conditions.
- **Recent conditions**: the grid, and the Token panel's condition picker, start with a **Recent** row of the three conditions this device added last. The row is the same for every token on this device, and it holds still while the grid is open.
- A status can carry a counter, such as rounds or charges left, that a tap counts up or down. Where its row has no room for its − and + beside its name, they stand under the row.
- Durations: a number of rounds, until the start or end of a chosen creature's turn, or a length of time on the room's clock. A count of turns goes down with Initiative, and everyone is told when any duration ends.
  - **Length of time**: the Duration select lists 1 minute, 10 minutes, 1 hour, 8 hours, 24 hours and **Other length of time**, a number of minutes, hours or days from 1 minute to 365 days ("Pick a length from 1 minute to 365 days."). It counts the clock, so it has no "X is" field.
  - The choices show while the viewer's view holds a clock. A DM sees them while a clock runs, and a player only while the DM shares it and no blackout is on. With no clock the DM's Duration help says "Start the clock in Time to count minutes and hours."
  - A row reads "Lasts 1 hour, to 7:00 AM (48 minutes left)", with the short date when the end is on another day ("Lasts 8 hours, to Day 5, 2:00 AM (7 hours left)"), and in a started fight "Lasts 1 minute, to the start of round 11". During a fight the Duration help adds "A length of time ends at the start of the round it reaches. N rounds ends on a creature's turn."
  - A length of time ends on the change of the clock that reaches its end: a step, Set, a Calendar save that moves the time, the party's Long Rest, End the fight or an Undo. In a fight it ends at the Next that starts the round its end falls in, so a 1 minute spell cast in round 1 ends as round 11 starts.
    - Previous brings it back with the round, unless the clock has moved past its end since. An Undo brings back what its step ended, and one that moves the clock forward ends what the new time reaches.
    - Setting the clock back gives a running effect more time, and one that already ended stays ended.
    - Stopping the clock ends nothing. On the DM's copy an effect on a stopped or replaced clock reads "Lasts 1 hour, on a clock that stopped" and never ends by itself, and Undo setup of the Stop starts it counting again.
  - Each end writes the effect's usual expiry line, with its usual audience, and shows its notice on every device that gets the line. A "save ends" effect that time ends closes its waiting roll request, and a Long Rest that ends six effects writes six lines.
  - While the DM hides the clock, players see how long an effect lasts ("Lasts 1 hour") but not when it ends, and the DM's help says "Players don't see the date and time, but they see how long this lasts and when it ends." A player who sends a length of time with the clock hidden, stopped or behind a blackout is refused with "The DM isn't sharing the date and time."
  - An effect with a count of turns or an end opens its Duration on "Keep current duration" ("Leave as is to keep its end."), so Save leaves it, a new choice replaces it, and No duration takes it away at once. Group saves and trap rigs keep their rounds and turns choices.
  - Layout: In a narrow sheet, under 300 px of content, the unit of Other length of time goes under its number.
- A concentrating creature that takes damage gets a prompt with the DC (the higher of 10 and half the damage, at most 30). Its player reports pass or fail, or taps Roll. For a creature with no stat block, Roll d20 opens a bonus field on the card, beside Adv and Dis, and rolls with the bonus typed there.
- A condition can end on a save at the end of each of its turns. The DM's reminder rolls it, for a creature with no stat block by Roll d20 and a bonus typed on the card, or asks a player, whose passing answer ends it. A failed one stays open for a corrected total or an allowed reroll. Players see which save ends it, never its DC.
- The DM can hide a condition from players, the creature's owner included. The log hides it too.
  - Hiding a condition players could see reads to them as its removal and closes its open save request, which the DM may ask again. Showing it reads as its add. The DM's log reads "Poisoned on Goblin is hidden from players." or "Poisoned on Goblin is shown to players."
  - The save card on a hidden condition says "Poisoned is hidden from players. Asking shows Bree a save against it.", and its own roll starts secret.
- A creature holds up to 32 conditions players can see and 32 hidden ones, counted apart. One more is refused with "Not saved. At most 32 effects per creature.", or for a hidden one "Not saved. At most 32 hidden effects per creature." Damage is never refused.
- The Unconscious a creature gets as it falls to 0 HP and starts dying counts in neither, and healing takes it off. Hiding or editing it makes it an ordinary condition, which healing leaves, and at 0 HP the creature then gets the plain one again only while no Unconscious players can see is on it.

## Height and elevation

- Every token has an elevation in feet, negative for burrowing, with +5 and -5 buttons. A badge such as "↑30" shows whenever it is not 0.
- With Select, tap raised or lowered ground to see its height for a few seconds, such as "↑10 ft", or "Stairs" on a stair. Under the fog it shows nothing. Screen readers hear it too.
- Rulers, distances between tokens and areas of effect all count height.
- Creatures have a height from their size, so a fireball can miss one flying above it.
- A flying token's shadow shows from 5 ft up and drifts down and away as it rises, further for a larger creature. For a player, ground still under the fog counts as level, so a shadow never shows a height the fog hides.
- On raised ground from the builder, with "Walls and ledges block players' moves" on, a player's walking token crosses an edge only by a stair, while a flier above it passes. A creature sees over a ledge no higher than its eyes, and one in a pit cannot see out.
- **On a hex scene** heights and stairs work as on squares, by hex: a walking creature crosses a side between two heights only along a stair through it, a flier above the side passes, a walk and the walking ruler count the climb by the room's diagonal rule, and a light stands 5 ft over the ground of the hex under it.
  - A creature on more than one hex, a Large one or a Huge one squeezed onto three, walks a stair at least two hexes wide (stairs side by side facing the same way), standing across the stair's zigzag edge as a square creature stands across a stair's edge. Beside a lone stair a raised side stays a ledge.
  - A rider getting off a mount whose hexes stand at two heights crosses the step under the mount on her way off, as on squares, and still steps down no ledge at its side.
  - In Isometric raised hexes stand and hex pits sink: each hex is a six-sided block showing its three near sides, a stair keeps its marks on its top, a creature stands on the hexes it actually covers, and the same fog and Low power rules hold as on squares, so a hex stands once any part of it is revealed.
  - Taps, drags and placing read the hex whose top or side shows under the finger.
  - Layout: A hex lies flat below 12 px a hex, or below 24 px a hex in Low power.
- A token left inside the ground after a height change says so and offers "Stand on it".
- In Isometric (Scenes and maps) raised ground stands up and pits sink, and a creature stands at its elevation: a flier over its shadow on the ground under it, joined by a thin stem, dashed where a very high flier is drawn lower to stay on screen. Pits side by side show their floors as one hollow, on squares and hexes alike: a floor seen past a neighbor's rim shows its own ground, darkened once, and a creature, wall or area down in it shows wherever any of the hollow's openings shows it.

## Measuring and movement

- Ruler: drag to measure, and tap to add waypoints.
  - It shows the total and each segment's length.
  - Players' rulers show to everyone in their color. The DM's stays private until shared.
  - A double tap keeps a ruler on the map, and the Kept rulers chip lists the kept ones by where each starts, top to bottom, then left to right, each removed by its row with the eraser. On a narrow phone, the DM's Clear shows as its eraser alone, so "Kept rulers" stays in the row.
  - A player's kept ruler on a creature they can no longer see is removed, as their areas on creatures are (see Areas of effect).
  - A point on raised or lowered ground stands on it, so the distance counts the height. A player's ruler counts only ground they can see, and everyone reads the same numbers.
  - Its readings keep one size at every zoom, grow with the interface size, and stay clear of the top bar and the toolbar at the screen's edge.
- The ruler's Measure chip chooses Straight or Walking, shown as Line or Walk where the row is short of room, and the device remembers it.
  - Walking measures how far the creature the ruler starts on (or a Medium creature, from empty ground) would walk to each point, with difficult terrain and a dragged creature counted. While "Walls and ledges block players' moves" is on, it goes around walls, through doors and up stairs: "Walking 40 ft", with "+10 ft for difficult terrain" under it.
  - Each leg reads what dragging the creature there would, from where the legs before it left it. From a rider of a controlled mount it walks the mount, as a drag from her does, aimed so she stands on each stop, its legs drawn from her seat.
  - A leg that ends squeezed from a creature dragging others takes its own way there where they follow it in single file, as the drag does, on squares and hexes, and reads what squeezing and dragging cost ("+60 ft for squeezing and dragging"). Where one cannot follow so, the leg reads no way, as the drag does, and only where the creature alone finds no way does the leg search with them beside it.
  - A leg with no way through draws in red, held at the wall as a player's drag would be, while the DM's own ruler, before it is shared, walks as the DM's drag does and runs that leg on through the wall.
  - While a long leg is worked out the ruler keeps its last reading, and after a moment shows "Finding the way…".
  - Shared and kept walking rulers read the same on every device, and follow the tokens they start or stop on.
  - **Over stairs.** A walking ruler that ends on stairs or a ladder to a floor you hold offers **Up the stairs** in its row (**Down the stairs**, **Up the ladder**, **Down the ladder**), as the stairwell icon alone where the row is short. A press shows that floor and measures on from the landing, the climb counted: stairs cost their height and a ladder twice that, without crawling's extra foot. A ruler of one stop on a creature standing on stairs offers them too.
  - The carried ruler reads its whole walk, such as "Walking 45 ft", with "25 ft before this floor" under it. The legs on the far floor walk a creature of the same size, squeezed where it landed squeezed, and the 5-10-5 diagonal count goes on across the stairs.
  - The button waits until the walk is worked out. It is not offered for locked stairs, for stairs to a floor the device does not hold, or to a creature that would have to squeeze first, as Go up is not. A shared ruler offers only stairs players can see, and only the DM's private ruler offers stairs under fog and counts a Climb speed, which makes a ladder cost once.
  - A ruler over stairs always walks (Straight is off: "A ruler over stairs walks."), can't be kept ("A ruler over stairs can't be kept." on Keep or a double tap), crosses at most 8 stairs and sits on at most 50 creatures. Once it is too long for one message, about 4 KB, it keeps its last reading and says once "A ruler over stairs can't take more stops. Clear it to measure again."
  - A DM's ruler carried while private stays private, and its Shared is off ("Share it before it takes the stairs."). Only the stairs button keeps a ruler across floors. `[`, `]`, the Floors menu and a follow end it, and a ruler started again away from the landing begins afresh.
  - On a landing players have not seen, a shared ruler walks only revealed ground that joins the landing. A stop on unseen open ground reads the straight walk, as a shared ruler does anywhere the party has not explored, and "No way through" shows only where the public route has none, such as a wall whose way round is unseen. The DM's private ruler reads all the ground.
  - A carried ruler is sent only to devices that see every creature it started on or stood on and hold every stairs it crossed, so every device that receives it reads the same numbers. A ruler shown over a creature or stairs, carried or not, and a drag shown over one, end on a screen the moment that creature or those stairs leave it: a Hide, a light turned off, a door closed, fog, removed stairs, and the Undo or Redo of any of them. This holds for the measurer's own screen too: a ruler carried over stairs that a co-DM removes ends there with "The stairs this ruler took are gone."
  - On a hex scene Walking steps from hex to hex, round walls and closed doors while the movement setting is on, leaving out other creatures as on squares, every hex 5 ft and a hex walked squeezed 10 ft, and from empty ground it starts on the hex under its first point.
- Dragging a token walks it the cheapest way to where it is dropped.
  - While "Walls and ledges block players' moves" is on, it goes around walls and closed doors, up stairs and around creatures in its way. With that setting off, walks ignore those barriers. Either way, it goes around difficult terrain when that is cheaper.
  - The line bends at each corner, and its label reads what the walk costs, with what cost extra under it ("+10 ft for difficult terrain", "+25 ft for squeezing" through a narrow space, or "+30 ft for difficult terrain and squeezing" where the walk took both). A walk that would end in another creature's space says so, under the label, and the label and its warnings stay together at the screen's edge.
  - A long search shows "Finding the way…", and a drop made meanwhile waits for it and then lands. A walk stopped at a wall still pays for the rubble it crossed on the way.
  - Walking through difficult terrain costs double, as does swimming without a swim speed and crawling while Prone. Another creature's space is difficult terrain unless it is an ally or Tiny.
  - Group drags move in a straight line. An arrow key moves a token one square and never around a wall, and counts what it walks over as a drag would, so a square of difficult terrain costs it double and a climb costs what the walk up does.
- Dragging a token measures as it goes: green within its Speed, yellow within a Dash, red beyond. A creature above 0 ft with a Fly Speed is measured against that. In a fight only the creature whose turn it is gets the colors, and a drag with no colors to show is white. Inside Spirit Guardians or another Half Speed area that affects it, the creature's Speed is halved, rounded down, and the label says "Half Speed in Spirit Guardians".
- Tokens snap to the grid, to a hex on a hex scene.
- A player's token always lands on the map. A drop, an arrow key, a group drag or a rider's drag of its mount aimed past the scene's edge lands the token on the nearest spot with its whole space inside, so a Large creature stands against the edge and not over it.
  - On a hex scene it lands on the nearest hex whose whole footprint lies inside the scene.
  - A group dragged past an edge keeps its shape: the whole group stops where its first member meets the edge, and slides along it. A member that already stands past the edge is pulled in on its own.
  - It holds with the setting "Walls and ledges block players' moves" on or off. A squeeze past the edge is no opening, so the creature lands full size inside, except where a corridor one square wide ends at the edge: a drop past it lands where a drop on the corridor's last square does. A token held outside by a wall on the edge line stays where it is, with the note.
  - The server refuses a player's move, seat or Get off that ends past the edge ("a move ends inside the map"), as it refuses a teleport, so a changed page cannot place a token there either.
  - The DM's drops are not held to it, so the DM can still park a token off the map, and the server takes the DM's moves as they are sent.
  - A token that already stands past the edge, because the DM left it there or the scene was made smaller, can still change its height or facing and can be dragged back in, but a player can't move it to another spot past the edge.
- Hold Alt (Option on a Mac) while you drag a token, or tap Place freely in its bar first, to drop it between squares.
  - It is drawn within 3/8 of a square of its square (1/8 for a token that snaps to half squares, such as a Tiny one), and every rule still counts it in that square, which a dashed outline shows while it is selected, dragged, measured or in an area being aimed.
  - Snap to grid in its bar, or an ordinary drag to another square, puts it back on the grid.
  - The DM can do this for any token, and a player for any token they may drag, on square scenes only: hex scenes keep creatures on a hex.
  - A placed token stays where it was let go through a reload, an arrow key step, a group drag and Undo, and a screen reader hears "Placed between squares." and a bar named "Bree actions, placed between squares".
  - Players see a token placed this way where it was let go. Nothing about a hidden token reaches their devices.
  - Layout: Snap to grid and Place freely share one line when both show, each taking half, and each takes a line of its own where the bar is too narrow for both.
- Distance between two tokens counts from edge to edge, right for their sizes, and includes height. On a hex scene it is the fewest hex steps between any hex of one and any hex of the other.
- Diagonals follow the room's rule: every square 5 ft (the 2024 rule, and the default), alternating 5 ft and 10 ft, or true distance. Feet per square can change too.
  - On a hex scene every hex is one step, so the rule counts only height there (5-10-5 alternates the vertical feet, true distance reads true height), and the ruler's line says "every hex 5 ft".
  - The Straight ruler stops at a hex's center, a drag's label and speed colors count hex steps, range rings outline the hexes within reach, and the arrow keys move a token one hex, zigzagging Up and Down on hex rows and Left and Right on hex columns.
- On a creature's turn its path is tracked. The path ends with the turn: Next keeps it for Previous to bring back, and a mount that leaves its rider's turn loses its path, so getting back on starts a fresh one. Each drop or change of elevation adds a leg, and the trail draws on the map with a ring where the turn began, bending where the walk went around something. "Moved" totals the whole path walked, and the Opportunity Attack notices below say whose reach the walk leaves. When difficult terrain made the turn cost more, the DM and the creature's owners read both: "Moved 15 ft, used 20 ft".
- A player's "Undo move" takes back their newest drag, elevation change or turn of facing. "Doesn't count" leaves a shove, Misty Step or a teleport out of the total.
- Players undo their own moves, newest first. An undo is refused when someone else has moved that token since.
- **Opportunity Attack notices** ([design](docs/design/design-v1-opportunity-attacks.md)) tell the DM and the mover when a creature's move on its own turn in a fight leaves an enemy's reach. They never roll or stop a move. The DM decides, as before. A push or a move on another creature's turn is not checked.
  - While the mover is dragged, its label adds "Leaves Goblin 2's reach", "Leaves the reach of Goblin 2 and Goblin 3", all three names for three, or two names and a count for more, "Leaves the reach of Goblin 2, Goblin 3 and 2 more", and a dashed amber ring marks each of those creatures until the drop. In Isometric the rings lie on the ground under them. While an earlier leg of the turn is still being checked, or the data a creature's reach needs is still loading, the label says "Opportunity Attacks are checked after the drop." instead, and so does a walk among so many creatures that checking it during the drag would slow the frame.
  - A leave is a step from within a creature's reach to beyond it, counted as the ruler counts distance, by hexes on a hex scene and with height. The creature must be an enemy (an Ally against a Hostile one), alive and not Incapacitated, with its Reaction free unless a trait such as the Hydra's Reactive Heads grants more, able to see the mover, and with no wall or closed door between them at the spot the mover left. A player's device reads a Reaction as used only on a row their tracker shows, so where the DM keeps a monster's row from players, their card can still list that monster after the DM marks its Reaction used. Reach comes from the creature's melee attacks: an SRD monster's from its stat block, a room monster's or a companion's as written, and a character's 5 ft, or 10 ft with a Reach weapon.
  - The turn card's **Opportunity Attacks** lists each creature whose reach the turn's walk left, once each, a character shown by two tokens as one creature (the drag label and the DM's toast name it once too), with "Unless Bree took the Disengage action.", a trait of the mover's that may avoid them, such as Flyby, and a line when the mover is Invisible. The DM's rows have **Reaction used** where the tracker holds that creature's Reaction, on its Initiative row or as a companion's mark, and it marks that Reaction and stays busy until the server takes it. A creature with no Initiative row, such as an ally outside the fight, gets its row with no button, and a player's card has it only on a row for a creature they play, such as a monster the DM lent them. "Checking the walk…" shows while a long walk is checked, and past the check's cap the block says "Too many creatures here to check this walk." A new row brings back a turn card dismissed on this device.
  - Rows come from the room as each leg was when it reached the device: a goblin pushed or a door closed after the walk never adds or drops one. A row leaves when its creature's Reaction is used, it dies or becomes Incapacitated, it leaves the viewer's view, or the leg is marked "Doesn't count" or undone. A reload, a late join and Previous check the stored legs against the room as it is then, and announce no row already shown.
  - On the DM's devices a leave by a creature a player answers for comes as a toast, "Bree left Goblin 2's reach.", once for each creature it left, since the DM has no turn card for it. A monster's leaves are on the DM's turn card instead.
  - A player's device names only creatures their view holds, so a hidden goblin is never named to them while the DM's toast names it. Where the player's device holds no stat block for a creature, it counts a 5 ft reach and says so: "Leaves 5 ft of Goblin 2" on the drag and "Goblin 2 (5 ft counted)" on the card.
  - "Opportunity Attack notices" in Room settings, last under Combat and on by default, turns them off for the whole room. The **Opportunity Attacks** part in This device's Features hides them on one device.

## Walls and doors

- The scene setting "Walls and ledges block players' moves" decides whether walls, closed doors and ledges stop a player's drag.
  - With the setting on, a player's drag goes around walls, closed doors and ledges the party has seen, and stops only where there is no way around, holding at the last free spot with a note saying what stopped it ("There is no way around it that you have seen").
  - Where a ledge closes the only way, as onto the top of a rise no stairs reach, the walk goes to the ledge's foot and holds there, and the note names the ledge ("Ledge in the way. No stairs you have seen lead there."), though a straight line from the token meets a wall first. The DM's drag lands on the rise.
    - The walk holds at a height between the token's own and the spot's, so a token dropped across a wall on a raised platform, onto its other half, holds on the platform's edge rather than going down the platform's stairs to the ground below that half. Of the spots along the way over flat ground that the walk reaches at such a height, it holds at the one nearest the spot dropped on, not at the wall's end.
    - A drop that ends squeezed with creatures in tow, who follow in single file, names the creature that closes the way or else holds where its straight line stops, as before, not at the ledge's foot.
    - A Large or bigger creature that starts on whole squares can stop where its straight line meets a wall, under the wall's words, instead of at the ledge's foot, as one that reaches the rise through a corridor 5 ft wide does.
    - The walking ruler holds at the ledge's foot the same way. With creatures in tow it still measures to where the straight line stops, so there it can read another length than the drop walks.
  - Where a creature the walk can't pass in the rules closes the only way, such as a hostile goblin standing in a corridor one square wide, the note names it as that player's board does ("Goblin is in the way."), and the drag's mark reads "No way through".
    - The note names the creature that closes the way, not one the walk goes round on its way there, such as a goblin standing in the room before the corridor an orc closes.
    - The walk stops before the creature the note names, as it stops at a wall, so a player's token beside a goblin in a corridor one square wide stays where it is, and one walking past a goblin in the room to the corridor an orc closes holds before the orc.
  - A creature Large or bigger that holds half a square off the grid, as one that came out of a squeeze can, holds where no wall passes through its footprint, unless it stands in a narrow space it could squeeze through.
  - Outside such a space, the server refuses a player's move that would leave it standing there full size across a wall, and one dragged along that some player cannot see stops a step back instead, where no wall passes through it.
  - New scenes have it on. A secret door not yet found is a wall to everyone's route, the DM's included.
- "Teleport here" on that note lands the token where it was dropped, for Misty Step and the like. It doesn't count against Speed, and the DM's log notes it. The help under the button names what stopped the walk: the wall, the ledge, or a creature.
  - The note goes when it is closed, on an Escape no pop-up, pane or list step used (the Escape that lets go of the selection also closes it), when the tool or the side panel or sheet changes, and when the token moves again. A teleport on its way keeps it until it answers.
- On a scene with fog, a stop names what stopped the move only when the player can see it right now.
  - A wall or closed door beside a square they can see is named whatever lies unseen behind it, so a door in their light still reads "A door is in the way. Tap it to open." ("Click it" on a computer), and a ledge is named when they can see the ground on both sides of it.
  - Anything else, a wall in the dark, a ledge up to ground they cannot see, or a wall the party only remembers, names nothing: the token holds at its last free spot and the note reads "Something blocks the way." (without party vision, the same goes for ground not revealed to them).
  - Players' moves into ground they have not seen still go, and the server stops them at the last free spot. Teleport here gets past, and past something unnamed the DM's log reads "teleported past something they could not see".
  - A wall the party remembers keeps stopping their moves, a one-square step into it as much as a longer drag, until they see that spot again or teleport past it.
  - On square grids, an imported door just inside the next square can also be named from the visible square beside it when it matches the door the player holds. A hidden addition or change keeps the generic words.
- A player's device sends every move, door press, attach walk and companion placement the walls it holds allow, even one that ends a hair's breadth from a wall or starts overlapping one. A move a wall stops at its very first step sends nothing, so the token never leaves its square.
- A creature squeezes through an opening one size too small, as the rules allow. A Large creature fits a 5 ft door or corridor. Each foot it moves squeezed costs 1 extra foot, which the label and the walking ruler name as squeezing. On squares, a walk counts squeezing only while "Walls and ledges block players' moves" is on. Hexes still count a squeezed walk with the setting off.
  - On square scenes the map's edge counts as a wall for squeezing, so a Large creature squeezes into a corridor one square wide between a wall and the edge, and a Huge one into a corridor two squares wide, by a player's drag, the DM's drop or Teleport here. Open ground beside the edge, or in a corner, never squeezes, since only one side pinches.
  - The edge stops no move: the DM can still park a token past it, and a walk is stopped by walls as before. Hexes already counted the edge.
  - A squeezed Teleport here along the edge is taken where its squeezed space lies inside the map, while an unsqueezed one past the edge is refused "a teleport lands inside the map".
  - A squeeze made before change format 66 stands as it was made.
- **On a hex scene** walls, closed doors and windows stop players' moves as on squares, while "Walls and ledges block players' moves" is on.
  - A step from one hex to the next is stopped where the line between the two hexes' centers meets a wall, for every hex the creature takes, and a creature stands only where no wall runs between two of its hexes, so a Large creature walks a corridor two hexes wide. One a wall runs through may step off it to either side.
  - A drag walks the cheapest way from hex to hex, round walls, creatures in its way and difficult ground when that is cheaper.
  - Where the creature's full size cannot fit, a Large, Huge or Gargantuan creature squeezes onto the hexes of the size one smaller (a Large one onto 1 hex, a Huge one onto 3), paying 5 ft more for each hex it moves squeezed, and stands up again where it stops in room enough. It squeezes only in a real narrow space: beside one wall in open ground a squeeze is refused.
  - A resize reads the walls too: a creature that would grow across a wall takes another spot covering its hex, or has no room to grow.
- The DM's moves are never stopped.
- With the Select tool, a tap on a door offers the DM Open or Close and Lock or Unlock, and Mark found or Hide on a secret door.
- A secret door not yet found looks to players like the wall it stands in, in Top-down and Isometric, until it is found.
  - In a line of automatic walls, as around every room of a generated dungeon on squares, it looks like an automatic wall, and in a line of walls the DM drew it looks like a drawn wall. On a scene whose "Automatic walls" is Off it looks like a drawn wall.
  - Its line is the run of walls on either side of it, through doors and windows, up to the first gap, so a wall drawn farther along past open ground does not set its look.
  - Players who have seen the floor on its far side see a wall standing between two floors, which tells them something is there.
  - A secret door drawn with an older version of the app keeps the look it had then: an automatic wall where the floor beside it walls that edge anyway, and a drawn wall elsewhere, which can stand out in a line of automatic walls. Drawing it again with Walls/doors gives it the new look.
- Players open and close unlocked doors that their own token can reach, with a tap on the door or "Open door" in the token's action bar. A locked door answers "It's locked." On a hex scene a door is reached from the hexes beside it, 5 ft or one hex away, and a player sees it while either hex beside it holds ground out of the fog.
- The creature that opens a door, which sets off a trap on it: the token whose action bar opened it, else for a tap the token selected when the door was tapped (any on the scene for the DM, the player's own that reaches it for a player), else the player's nearest own token that reaches it. The DM with nothing selected opens it from afar and sets off nothing.
- Walls block areas of effect. Walls, closed doors and pillars block sight.
- Walls, doors and windows are drawn in Isometric.
  - In Isometric walls stand in stone, doors in stained wood and windows as panes, and zoomed in, doors and windows stand in stone frames and walls on squares as slabs (Depth up close, under Scenes and maps).
  - An automatic wall keeps the height of the room's other walls: beside raised ground only the part above it shows, and none stands beside ground as tall as a wall. A wall the DM draws stands on top of raised ground, and so does an automatic wall between two painted squares, as a secret door between a corridor and a raised room shows to players. On a hex scene it stands on the ground of each hex it runs through, and along a hex side on the higher of the two.
  - A tap on a door reaches it by its standing piece, by its line on the ground or, zoomed in, by its open door standing on its hinge. Zoomed out, an open door lies flat.

## Fog and vision

- **Players see**: each scene's Fog and vision settings start with one choice of what players get.
  - **Explore**: players see what their characters see, ground they have not seen stays dark, walls and all, and what they explored stays as they last saw it (party vision with fog).
  - **Reveal by hand**: players see what the DM reveals with the fog tool.
  - **Everything**: the whole scene.
  - The light and Sight keep their own settings. The Fog and Party vision switches sit in the Switches fold under them, and party vision with fog off reads Custom, with the fold open: players see the whole map, dimmed outside what their characters see.
- Leaving Explore on a scene players explored, from Players see or the fold's switches, asks first, since players then see the build as it is now on everything they explored, and undo does not bring back what they remembered. Per player back to Whole party asks too where players hold maps of their own, since those join the party's for good.
- Explore on a map image with nothing that blocks sight warns that party vision shows players all of it at once. Moving players to a map image scene with party vision says it may, since the DM's device cannot count another scene's walls.
- A scene with fog off and nothing built that gets its first map image turns fog on, so Everything moves to Reveal by hand. On the players' scene the DM can untick "Start it under fog" to keep Everything.
- **New scenes**: "Players see on new scenes" in Room settings sets what every new scene starts on: Explore in a new room.
  - A map image or a starter map starts on Reveal by hand under Explore, and the form says why.
  - A room from before it reads "As before" until the DM picks one: map images, imports and builder scenes under fog, battle mats without. A new room's first Battle mat starts on Everything, so joining players see the mat.
  - The new scene form and the Universal VTT import offer the choice for one scene, and "Like <scene>", which copies the scene on screen's fog, party vision with its light and Sight, and whether walls stop players' moves. The new scene keeps its own kind's automatic walls, and a per-player copy starts with nobody seeing for themselves yet.
  - Like copies the scene as it is once an upload or a starter copy is done, and if that scene was deleted meanwhile, the new scene takes the room's choice and a toast says so.
- **Copy to other scenes…**, at the end of Fog and vision, copies Players see, Light and Sight to the scenes the DM ticks, listed by folder, in one Setup history step.
  - Each scene's line says what players see there now, where the players are, where remembered maps reset and where each player's own map joins the party's. Movement and walls stay.
  - The sheet says how it went, naming any scene that refused and why, and clears its ticks once every scene took the copy. Undo setup, in Setup history, puts the settings back, not players' maps.
- The Fog tool clears or adds fog with a rectangle, a polygon, a brush, or a whole builder room in one tap (the "Builder room" shape). On a hex scene Builder room takes every hex a tap reaches without crossing a wall line, window, closed door or secret door not yet found, up to the map's edge where nothing walls it in. The DM sees the fog as translucent.
- The DM edits fog privately and publishes it when ready. A live mode shows each edit at once.
- Fog never flashes the map. A player's map stays hidden until the fog has loaded, and missing fog reads as all fogged. At the scene's edge no hairline of map shows through the fog at any zoom, in Top-down or Isometric, and the DM's fog stays one even tint there.
- On a hex scene fog keeps its map-wide shapes and a creature is read on the fog inside its hexes: it stays hidden while all of them are under fog and shows once any part of one is revealed.
  - Walls block sight there as on squares, and a creature with a wall through its hexes shows only by the part on its middle's side of the wall, for any wall the viewer's own map has, so ground revealed beyond the wall never shows it, and a wall a player has never seen never hides it.
  - Party vision and per-player sight work as on squares. A room revealed with Builder room shows its hexes by the fog inside them, so a creature standing in one of them shows.
- Monsters and labels standing fully under the fog never reach players. Player characters always stay visible to the party.
- A creature a player drags under the fog vanishes for them, with a note saying so.
- "View as a player" shows the DM the scene as a chosen player can see it, their own sight and map included, only what they may see, and no whispers between players. It is drawn on the DM's device, not a mirror of the player's screen.
- In Isometric nothing stands up over a player's fog: something stands only where all the fog under it is revealed to that player, and lies flat under the fog otherwise.
  - On a scene where each player sees for themselves, that is the player's own map. The DM's standees on ground the DM's map shows fogged, the party's explored ground counting as revealed, draw dimmed.
  - On a hex scene a hex's height stands once any part of it is revealed, its top keeping the fog and sight drawn on it, and a hex wholly under fog lies at 0. The Fog tool shows Top-down while in use.
- **Party vision.** Explore, or the "Party vision" switch in a scene's Fog and vision settings, makes players see only what their characters see. Light and weather sets the light to Bright, Dim or Dark. Every player then sees what any party creature sees.
  - Walls, closed doors, secret doors not yet found, pillars, and raised ground above a creature's eyes block sight. Windows do not.
  - Darkvision, Blindsight and Truesight come from the creature's senses. Darkvision shows darkness in gray.
  - Lights from the builder and on tokens light the scene.
  - Ground the party has seen stays drawn, dimmed and without creatures, as the party last saw it. A wall added, a door taken away or opened while the party is elsewhere shows on their map only once they see the place again. Ground never seen stays fogged.
  - Creatures appear when they come into sight and vanish when they leave it, Initiative rows included.
  - The DM can mark a creature, such as an allied NPC, to share its sight with the party.
  - The DM's own map stays fully lit. The "Party sight" switch shades what the party cannot see.
  - Moving players to a scene where no party creature can see warns first.
  - A creature a player drags out of the party's sight vanishes for them too, with a note saying so once the server answers the move, since a light it carries can keep it in sight.
- **Time of day light.** A scene's Light has a fourth choice after Bright, Dim and Dark, **Time of day**, listed while a clock runs or the scene already follows it. The scene is Bright by day, Dim in the hour from dawn and the hour from dusk, and Dark at night, with dawn and dusk as the DM set them in Time (see Date and time).
  - Its level changes with each change of the clock: a step, Set, a Long Rest, Start, saving Dawn and dusk, the end of a fight, or an Undo that moves the clock. It also reads the time when the DM picks Time of day, switches a map phase, changes Players see or copies settings onto the scene.
  - During a fight rounds alone never change it, so a dusk the rounds reach darkens the map when the fight ends. Opening a door, building and changing another scene never change it.
  - Picking Bright, Dim or Dark, or switching to a phase with its own light, turns Time of day off. A phase that leaves the light keeps it on, and Light per phase says "A phase with its own light turns Time of day off."
  - Light's help reads "Follows the time of day: Bright by day, Dim at dawn and dusk, Dark at night. It is Dim now." With the clock hidden it adds "Players don't see the date and time, but they see the light change." With the clock stopped it reads "The clock is stopped, so the light stays Dim until it starts again." Stopping the clock keeps the choice.
  - The folded group reads "Time of day, Dim", and Copy to other scenes… and "Like <scene>" copy the choice.
  - The change writes no Log line, and Undo takes it back with the step that made it. Players get the level, never whether the scene follows the clock.
- **Discovering the map.** On a scene with fog, players' devices hold the build only where the party has seen it or the DM revealed it. A room nobody has seen never reaches them, not its floor, walls, doors, heights, labels or stamps, and a corridor running on into the dark ends on their map with no wall across it. On a fog-only scene revealed ground always shows as it is now.
  - What the DM builds where the party can see shows to them as it is built, and the inside of a room built around them stays empty on their map until someone looks in. While a builder stroke touches ground the party sees, the builder's row says "The party can see where you are building, so they see it as you build. Build before players come here, or tap Fog all when done."
  - Each player's map keeps only so much that changed out of their sight.
    - A change that would run past it asks the DM first ("Players' remembered map here will be forgotten. Go ahead?"), and Go ahead puts that ground back under their fog, as if never seen.
    - A big rectangle or shape asks before any of it is built, with the builder saying it is checking players' remembered map while it waits and taking no other change until the answer (Undo drops the waiting change, and Redo does nothing meanwhile), so Cancel leaves it all unmade, and a stroke asked about partway builds nothing past that point.
    - If the connection drops before the server answers Go ahead, the DM is told to check the map.
    - Undo and Redo ask in their own message, with "Forget and undo" or "Forget and redo". Those messages keep their remaining time while they wait on the builder or show expanded, including when both happen at once.
  - While another builder change waits for its check, the forget question disables Go ahead and says "Checking players' remembered map…". Cancel stays available.
  - Fog all forgets what the players' maps remembered of the scene too. Deleting a library image that only players' remembered maps still show drops it from their maps.
  - The player view of Export as image on a scene with fog draws what players' maps hold, asked from the server, even after the DM clears the build, and says so when players have seen none of it.
- **Sight per player.** Under Party vision, a scene's "Sight" is "Whole party" (the default) or "Per player".
  - Per player, each player sees only what the creatures they own see, plus the creatures marked to share sight with the party, and keeps their own map of where they have been. Party members stay visible to everyone.
  - Rules every player shares read only what every player sees, so a stopping trap that a creature walks into on ground only its own player sees stops it as on unseen ground (see Traps, Going off).
  - On a hex scene a creature the whole party can see shows on every player's screen, and a player whose own map has a wall near it may also see a creature behind that wall which the others see anyway.
  - A creature only another player's character sees, its Initiative row, and labels, pins and stamps on ground only another player remembers never reach a player. They see "Another creature's turn" while it acts.
  - "Who sees for themselves" lists the room's players. Up to 6 a scene see for themselves: a player joins, ticked, the first time they own a creature that sees there, while fewer than 6 are.
    - The DM ticks and unticks them, and an untick asks first, since that player forgets their map of the scene. Places stay until the DM changes them.
    - A choice made from an older list asks the DM to try again, so it cannot remove a player who just joined the list.
    - Players not ticked, and the table display, see only what creatures that share sight see.
  - **Sight sources** says whose sight each creature adds to: "Lends its sight to Ana", or "to every player" for one that shares sight.
  - The DM's reveals, hides and Fog all apply to every player's map. Switching to Whole party pools every player's map into the party's, and it stays pooled when the scene goes back to Per player. A map phase or a light change keeps the choice.
  - A door is open or closed for everyone at once.
    - A door a party member opens or closes shows its new state on that player's map and on the party's shared map.
    - Another player who sees for themselves, where their own map remembers the door, keeps its old state until one of their creatures sees it.
    - A door the DM changes shows the change on a player's map only once one of their creatures sees the door. A player's map shows no door they never explored.

## Weather

A scene can have weather over its map: rain, snow, fog, falling leaves, ash or sand, each light or heavy, with a wind that blows toward one of eight directions. It is a look first. It never changes what anyone can see, because sight, fog and light work as they do without it.

- **The DM sets it** in the scene's settings, **Light and weather**, under Light. The folded group names the light and the weather ("Dim · Heavy rain · Strong wind", "Clear"). Weather is set only there and shows on the map itself: no other panel has a row for it.
  - **Weather** picks Clear, Rain, Snow, Fog, Falling leaves, Ash or Sand. **Strength** is Light and Heavy, Patchy and Heavy for fog, or Blowing and Sandstorm for sand. **Wind** is Calm, Moderate or Strong, and a wind can blow on a clear day.
  - **Direction** is a compass of eight buttons around a small square that stands for the map, turned as Top-down shows the map's edges. Its help says where it blows toward, by the map's edges as Top-down shows them, and the compass itself is named "Wind blows toward". A wind starts toward the bottom right.
  - Strong wind disperses fog, so Fog refuses a Strong wind (picking Fog in a Strong wind lowers it to Moderate and says so). A sandstorm is a strong wind, so Sandstorm needs it (picking Sandstorm raises the wind to Strong).
  - **Weather rules on rolls** is on at first.
    - Its help says what rolls here do in one sentence, such as "Perception checks here roll with Disadvantage.", and under it one line for each part of the weather says what the SRD says, such as "Heavy rain: Lightly Obscured, and Disadvantage on all Wisdom (Perception) checks. Puts out open flames." Heavy fog's line is in the warning color.
    - Turn it off where the party is indoors: the weather and its lines still show, and the help says "Rolls here ignore these rules."
  - Every change applies at once, is one step in Play history ("changing the weather of the scene Forest road") and can be undone. Co-DMs have the same rows, and players have no control. Duplicating a scene copies its weather. "Copy to other scenes…" and "Like" do not, and a new scene starts clear.
- **Players see it** on the scene they are on, drawn over the ground and under every token's name, chips and HP bar in Top-down, and in the air in front of the ground and standees in Isometric.
  - A screen reader hears "Weather here: Heavy rain, Strong wind." in the polite status when they arrive on a scene with weather or its weather changes, and "The weather here is clear now." when it clears.
  - The DM's device, View as a player and the table display draw it too, and the table display's polite status says it as well.
- **Weather moves with the map.** A pan or a zoom carries every drop, flake, leaf and bank of fog with the ground under it, at the same size on screen. Zoomed in, the drops spread out and more fill in between them.
- **Rolls follow the SRD's rules** where they need no judgment, for creatures whose token stands on the weathered scene (a character with no token there is not in it):
  - Heavy rain, heavy snow and a sandstorm give Disadvantage on Wisdom (Perception) checks, named for the weather on the roll's option and in its reading. The roller can change it as with a condition's.
  - Strong wind gives Disadvantage on an attack the app knows is made with a ranged weapon: a stat block's bow, crossbow or sling, or a character's, by its name (D&D Beyond's "Crossbow, Light" included) or, for a weapon imported from D&D Beyond, by D&D Beyond's own word, so a magic bow named for itself counts.
    - A re-sync brings that word to a weapon imported before the app read it, unless the roll was changed here.
    - Any other ranged or thrown attack gets a note, "Strong wind: Disadvantage on ranged attack rolls with weapons.", and no preset, and so does a character's weapon whose name is none of the SRD's ranged or thrown weapons, such as a Longsword, since the app cannot tell how it was used. A stat block's melee attacks, spell attacks and the bare d20 get nothing.
  - On the Dice panel a bow's Attack shows "Dis", the weapons' group line names it ("Longbow Dis: Strong wind") with each note once, and every other note shows under the name of the group it bears on, as a condition's reminder does: patchy fog's under Skills. A shared attack for several creatures says the same under it.
  - Patchy fog and heavy fog remind on Perception checks (heavy fog on attack rolls too) and never preset, since "that rely on sight" and "trying to see something" need a call only the table can make.
  - The rules and the notes are the SRD 5.2.1's words (Environmental Effects, Obscured Areas), and a request's card lists them with the creature's conditions.
- **Each device chooses how it looks** in This device, Weather (below), and the table display's menu has the same three choices. The drawing is made in code, with no image files, and stops whenever nobody can see it.
- While the DM uses the Builder, Fog, Line up grid or Trap tool, weather hides on the DM's device, and comes back with the next tool.

## Areas of effect

- Shapes: Sphere, Cylinder, Cone, Cube, Line and Emanation.
- Place an area freely, or cast it from a token: Cones, Lines and Cubes start at the caster's edge, and Emanations surround the caster. Aim by dragging or with a handle, in 15° or 45° steps or freely. Cones and Lines can aim up or down.
- A player's area tool always shows who the next area comes from, such as "From Thorn".
  - It starts on when Thorn is your only character on the scene, and a tap turns it off or on. With a companion or a second character it lists them, and No caster. With none of your creatures on the scene it stays, greyed out, and says why.
  - It stays as you left it until you reload, and selecting your creature before opening the tool still casts from it. While an area comes from your creature, a tap on another creature aims it there.
  - Set caster in More options casts from someone else. The DM's areas start with no caster, and once one is cast from a token the same button drops or restores it.
- Spell presets from SRD 5.2.1: search "fireball" and get a 20 ft Sphere.
- A private preview shades the squares and lists who is in it ("In area (3): Goblin 1, Goblin 2, Thorn (ally)") before you place it. A Cone, Cube, Line or Emanation leaves its caster out unless you include it. A Sphere or Cylinder catches a caster inside it.
- Auras stick to a token and move with it, such as Spirit Guardians or a Paladin's aura. The list of who is inside updates live.
- A player's area on a creature, and a player's kept ruler that follows one, is removed once that player can no longer see the creature: it went into fog or out of their sight, the DM hid it, or it went to a floor that player isn't on. A kept ruler also goes when its creature is deleted. One on the player's own creature stays.
  - Nothing ends during a blackout, and on a map the player has left it ends once they come back and still can't see the creature.
- Placed areas stay until removed. They move, turn and resize, and show to everyone or to the DM only. Only the DM and the area's owner change one.
- An area's name keeps clear of tokens and their names, and on a player's screen of fogged ground.
- On a hex scene an area keeps its true shape and is graded per hex by the same rule (at least half the hex by default, "Which squares or hexes an area covers"), and the board shades the hexes it catches.
  - An Emanation is counted in hex steps from its creature's hexes instead (a 15 ft one on a Medium creature covers 37 hexes), so it agrees with the ruler.
  - Free points snap to a hex corner or center, a placed area moves by whole hex steps, the rotation snap is 30°, and a Cone, Line or Cube cast from a token starts where the aim leaves the outline of its hexes.
  - An area that slows movement inside slows each hex it covers, for a drag and the walking ruler.
- Room settings choose which squares an area covers (at least half the square, which is the 2024 rule, any part of it, or its center) and which creatures it catches (any of their squares, their center, or most of their space). On squares, a creature whose center is off the scene is left out by the center rule, including after the scene shrinks.
- Height counts: every shape measures in 3D. An area put down on a platform starts at the platform's height, and one moved before it is placed keeps its height above the ground. In Isometric each area stands as the shape it measures, cut by the ground where it meets it, along the raised hexes' own sides on a hex scene.
- Walls block an area.
- On a player's screen an area being aimed, their own or one another member shares, shades only the ground their fog reveals, in Top-down and Isometric, as a placed area does.
  - Its outline still shows whole. On a scene with fog, every area on a player's screen, aimed or placed, moving with its creature or still, shades, rings and lists who is in it by only the walls beside ground the player's fog reveals, so where walls lie under the fog it can differ from what the area catches.
  - It rings and lists a creature only where every line it reads to it lies on ground the player sees right now (or, without party vision, ground revealed to them), as the area's reminders do. The DM's screen reads every wall.
- **Save and damage** (DM): from a placed area, the group save for everyone it catches, filled from the spell and its caster, or No save for damage everyone takes. Temporary HP and Concentration saves follow, and one undo takes it all back. A player's own area offers **Ask for saves** in its place, which asks the DM for that group save (Dice, Roll options). While the ask waits, the area reads "Saves asked" and its player can't move, resize or delete it until the DM resolves it or the player withdraws. The DM still can. Over an opening it reaches the creatures across it (see Openings between floors).
  - The group save belongs to the area's floor, so Apply works while another floor of the scene is on screen.
- **Movement inside**: an area can make walking through it cost more, as Difficult terrain, Plant Growth's 4 ft per foot, or Spirit Guardians' Half Speed, for everyone or, with a caster, only the caster's enemies. An area on a creature, or on a token that rides or is carried with it, such as a lamp it holds, moves with it and never slows that creature. Presets set it where the spell says, such as Web, Spike Growth, Grease and Spirit Guardians.
- **Reminders**: an area can remind when a creature enters it, or starts or ends its turn in it, as Spirit Guardians, Moonbeam and Web need. Presets turn them on where the spell says. During a fight's turns, each reminder goes in the log, and reaches players only for what they can see.
- A room setting decides whether players see each other's areas.

## Traps

- **The Trap tool** (DM), a setup tool after Pin, picked with X.
  - Its options start a new trap from Blank, from Alarm (a note for the DM only, nothing players can see), or from one of the SRD's example traps, credited in [shared/srd/NOTICE.md](shared/srd/NOTICE.md): Collapsing Roof, Falling Net, Fire-Casting Statue, Hidden Pit, Poisoned Darts, Poisoned Needle, Rolling Stone and Spiked Pit, each at a party level of 1–4, 5–10, 11–16 or 17–20 with the SRD's DCs and damage for it.
  - Its zone is Squares (drag a rectangle snapped to whole squares, or tap to place the preset's own size, such as a Hidden Pit's 2 by 2 squares, or one square), a Trip wire (drag from one end to the other, ends on square corners and edge midpoints, at most 20 squares long) or a Door (tap one). A preset picks its zone's kind.
- A tap on a trap with the tool opens its pane.
  - Its first line says where it started ("From Hidden Pit, levels 1–4").
  - Its sections fold to one line each:
    - **Name**
    - **Trigger**: a creature steps onto it, starts or ends its turn on it, or steps off it, crosses the wire or opens the door, with Add squares for up to 8 rectangles, and who: Party, Others or Any, with a line under it saying who that is, Small or larger only, and only creatures on the floor, which leaves out fliers, burrowers and riders.
    - **Aftermath**: a switch that arms it again at the start of the next turn, off for a trap that goes off once, its uses left, stops the creature where it goes off, marks itself found when players see it go off, and for squares opens a pit so many feet deep, or on a floor with one below drops creatures to it (Into), which reads Opened with its floor once it has opened.
    - **Targets**: the creature that set it off, everyone on the trap, everyone in squares drawn on the map, or everyone in an area placed with the Area tool's shapes and saved into the trap.
    - **Save and damage**: the group save's fields, a dice formula that does not read saying why under it once you stop typing, or on Enter, and going back to the last good dice when you leave it first.
    - **Message**: a line of up to 200 characters and a sound (click, rumble, crash, whoosh or hiss), with Play to hear it.
    - **Map effects**: up to 8 things, each added with Add an effect and a tap on the map: close, open or lock a door, put out or light a light, show a hidden creature or a hidden stamp.
    - **Finding and disarming**: up to two checks to find it, the Passive Perception hint, and how it is disarmed, with a check or not.
    - **DM note**
  - Each change saves as you make it. The sections are the panel's own switches, choices and removes, the last way a trap goes off keeps its tick and says why, and a cleared name goes back to the trap's name, saying why once you stop typing. No note comes as you leave a field, so a press below it always lands.
  - A trap that lies past the scene's edge because the scene was made smaller can still be renamed, marked found and edited. Only a new zone or new squares it hits must lie inside the scene.
  - The pane is a bottom sheet where the map is under 600 px wide, as on a phone held upright, and otherwise a card over the map beside the trap.
- The pane's foot holds **Armed** and **Found**, **Ask to search** and **Ask to disarm**, which open a roll request filled with the trap's checks for the selected creatures or the party, **Set it off**, which sets it off by the selected creatures or else those standing on it, and Delete on a second tap. Arming a trap with no uses left asks for its uses first.
- On the DM's map an armed trap is hatched in red with the wolf-trap icon and its name over it, a sprung one is grey, a disarmed one a grey dashed outline, and a found one shows an eye. A wire is a dashed line with a pin at each end, and a door trap a badge on its door. While its pane is open, what it hits draws faintly. A trap's name draws above the fog and the dark, so ground nobody sees never cuts it. In Top-down, where its name over the trap would cover the outline of stairs, a ladder or an opening beside it, the name leans away from that end, else hangs under the trap, centered or leaning, at the first spot that covers no end. In Isometric the name keeps off those ends as they show at the turn on screen, so at every turn it takes a spot along the trap's edges, centered or leaning to a side, that covers none of them where there is one, else hangs over its own squares from the trap's far or near edge where that covers none, and leaves the stairs or hole beside it clear. The names on a floor are placed together, each keeping off the names placed before it, the other traps' squares and icons, the names of the stairs and holes, and the creatures and their names. A name with no clear spot is cut short, such as "Corner Da…" for "Corner Dart Trap Of Long Name", and one with no clear spot even cut hides while its icon stays, as it does zoomed out, and zooming in shows a cut or hidden name whole again where a spot has room for it. A name's text grows with the zoom while the widest its text may be stays the same on screen, so a long name can show whole zoomed out and cut zoomed in: "Corner Dart Trap Of Long Name" shows whole until its text reaches its largest size, and from there it stays cut however far the map zooms in. Each spot is judged where the name draws, slid back from the screen's edge as the screen stood when the map last stopped moving. Zoomed out as far as a creature's name hides, a trap's name hides too and its icon stays, on players' maps as well.
  - Layout: a trap name's text is at most 240 px wide at 100% interface size and grows with the zoom from 11 px to 16 px, both scaled by the interface size, so "Corner Dart Trap Of Long Name", 244 px wide at 16 px, is cut once a square is about 53 px wide on screen.
- **Going off**: a trap goes off for the creatures it is set for as they walk onto it or across it, open its door, land on it from the height controls, or start or end a turn on it, in the order the SRD's rules give, each trap at most once a move.
  - Only traps on the players' scene go off by themselves, and never while their screens are blacked out, so a DM can build ahead safely.
  - A trap that stops creatures stops the creature, and the group it leads, where it set the trap off, or on the first spot after that where it may stand, which is never a spot where a move would refuse to leave it, such as a Large creature half a square off the grid with a wall through its space.
  - A stopping trap catches a creature as the table expects where every player can see the ground right now or the DM has revealed it, a creature squeezing through a narrow corridor included.
    - For a Medium or smaller creature, or a custom size of one square or less, that ground must hold the squares its space covers at the stop and at its route's last corner, and the line between them, so one walking at a slant along the last revealed column stops on a trap there, though its space touches the dark column beside it.
    - For a Large or larger creature that ground must hold its whole space at the stop and the line its walk took since its route's last corner: a space that so much as touches other ground counts as unseen, so a Large creature walking at a slant along the last revealed column walks on.
    - A creature dragged in single file half a square off its grid, as a Small goblin behind a Large warhorse is, can stop on the square of its own grid beside its way, back toward where it set out, so a trap stops the group there where that ground holds that square and the way to it.
    - On a scene where each player sees for themselves, ground that only some players see counts as unseen here.
    - Elsewhere, explored ground included, a trap stops a creature on squares only where its move passes exactly through a square's middle or at a turn of its route, and a Large or larger creature half a square off the grid nowhere before its move's end, since nothing there shows its space clear of the walls, so a large creature dragged into the dark walks on over an opened pit, and a creature squeezing through a narrow space may stand there only where its walk ends. On hexes most creatures still stop there, a hex or two past the trap.
  - A pit that opens stops a creature that fits in it at the first spot after that where it lies wholly over the opening, so a Large creature that steps half a square onto a 10 ft pit falls to the bottom, taking down what it carries. One too big for the opening, or whose walk never covers it whole, stops at the first spot where it may stand and stays at the rim. A trap that drops to the floor below stops a walker the same way. A walk that starts or ends squeezed counts only the squares the creature's space wholly covers between the walk's ends, so on its way it steps onto no pit it only half covers, open ground included.
  - Where the party cannot see the ground right now and the DM has not revealed it, a creature squeezing through a corridor narrower than it does not fall into a pit it only passes over, since it cannot stop partway along the corridor: it walks on over the open pit to where it stands at full size again. It does fall when its move ends with its squeezed shape wholly over the opening, and where the party can see the ground or the DM has revealed it, it falls in as any creature that fits would.
  - A Large or larger creature that squeezes into a corridor, or walks on along one from a squeeze, sets off only the traps on the squares its space wholly covers between its walk's ends: none past the corridor's walls, and no trapdoor beside it along the map's edge. On a hex scene a squeezing walk counts the hexes the creature takes up at each step.
  - A walk through a narrow space and out again, full size at both ends, still counts the creature's whole space in the narrow part, so a trap just past a corridor's south or east wall can go off.
- The DM gets a toast, "Hidden Pit went off: Thorn.", with **Save and damage** (or **Apply** for conditions with no save) and the trap's sound where sound is on, and a card in the alerts with who set it off, who it hits, what it did and could not do, and the DM note, with **Save and damage** and **Dismiss**.
  - Save and damage opens the group save on the creatures it hits, as they stood when it went off, filled from the trap, and its Apply settles it. When everyone passes and nothing would change, as against Falling Net, the button reads "Settle: it changes no one" and settles it all the same.
  - Apply settles the creatures the page reached, whether applied, passed or skipped, and the card keeps every other creature the trap hit that the room still holds. A creature moved to another scene before Apply stays on the card until it is back or the card is dismissed.
    - The card names it: "It hits Thorn. It also hits Bree, not on this scene now." With the creatures past the 50 a card can name too, "It hits Thorn and 2 more. It also hits Bree, not on this scene now.", and with only the away creature, "It hits Bree, not on this scene now." The name comes with the card from the server, so it holds after a reload and on every DM device, and the line of who set it off names an away creature the same way. A character with two tokens is named once on each line, here or away, as in "It hits Rook and Snik.", and once in the DM's toast and the trap's log line.
    - **Save and damage** hides while every creature the card names is away, since its page would have no rows, and Dismiss stays. It shows again once one is back on the trap's scene or one of its floors, and Apply then ends the card. Where the button held keyboard focus when it hid, focus moves to the card's toggle.
    - A page that names creatures, reached none of them and targets no one builds no plan, and Apply reads "Nothing would change."
    - A creature deleted meanwhile drops off the card at the next Apply that names someone, and the card goes once no creature it names is left, however many more it counted.
    - Until then the card names a deleted creature as away, by the name this device read while it was here, and "a creature" after a reload, since the room no longer holds it. A card with only deleted creatures left hides Save and damage, and Dismiss ends it.
    - A private springing's card that a partial Apply leaves behind drops "The trap is still armed for them." and its Do its effects and Mark sprung, as a whole Apply does, and the trap's later private springings write again.
    - A card waiting for a creature keeps one of its trap's 3 places and one of the room's 10 for waiting springings, so later springings push it out, oldest first, without a word.
    - A DM page left open across the update to change format 66 answers "It was settled meanwhile." to an Apply on a card that names creatures until it reloads, so nobody takes the damage twice.
  - A trap that went off before the update to room format 50 over more creatures than its card could name, waiting for the DM across the update or in a room imported from an older export, names none of them after: its card counts them, "It hits 52 creatures." and "13 creatures set it off.", and Save and damage takes the creatures the DM selects ("Select the creatures it hits, or place an area from it."). A fall card that named the most riders it can names its creature alone.
  - A group save started from an area or a player's ask by area belongs to that area's floor, and one started from a trap card, a fall card or picked creatures covers every floor of its scene, so Apply works while the DM shows another floor of the scene.
    - A group save across floors of one scene keeps every creature, and a creature a trap or a fall hit that climbed to another floor of the scene before Apply still takes it.
    - A fall card's creature whose token the group save listed has moved to another scene, while another token of the same creature stays on the page's scene, is still applied once through the token that stayed, and leaves the card.
    - A page started from an area whose creatures have moved off its floor refuses with "Its creatures have moved off this page's floor. Discard this page and start it again from its source." in place of Apply.
    - Any other page whose creatures have all moved to another scene refuses with "Its creatures have moved to another scene. Discard this page and start it again from its source." in place of Apply.
  - A trap set off out of the players' sight during a player's move stays armed for them: the toast adds "The players saw nothing.", and the card offers **Do its effects** and **Mark sprung**.
- A trap that goes off while the DM views another scene still toasts, with its sound: "Hidden Pit went off on Crypt." Its **Show** switches to that scene and toasts again with the creatures' names and **Save and damage**, and the card waits there. The Passive Perception hint does the same, with **Mark found** once there.
  - On a scene with floors the toast names the floor: "Hidden Pit went off on Upper floor." from another floor of the same scene, and "Hidden Pit went off on Crypt · Upper floor." from another scene.
- A fall card stands among the DM's alerts under the traps and above the asks, newest first, and **Dismiss** moves focus to the next card, else the one before, else the first alert, else the map.
- Players read the trap's line in the log, "Thorn: The floor gives way!", and the player whose creature set it off gets it as a toast, with its sound where sound is on. The DM's Log shows the DM's own trap lines among the rest.
- A request for a save against a trap names it "Trap" until it is found, and by its name after, while the DM's page keeps its real name.
- Undo move is refused for a move a trap cut short, or whose trap changed anything its player sees (a line, its outline, a door, a reveal, a pit, or a light within the party's sight): "Could not undo moving Thorn: something happened on the way. Ask the DM."
  - A silent trap nobody found that stops a token where it was going leaves Undo move as it is.
  - The token's bar stops offering it, for that move and the moves before it, once the server's answer says so. The DM's Undo takes a stopped move back, the trap's doors, lights and pit included.
- **Found traps**: players see a found trap's name and outline, hatched in a warning color, and "Disarmed" once the DM disarms it, never whether it is armed, its DC or what it does. Dragging a token across a found trap that is not disarmed says "Crosses Hidden Pit" on the drag label, on a hex scene by the hexes the creature occupies along its walk, starting at its actual full or squeezed size. The DM's drags say it for every armed trap.
- **The Passive Perception hint**: when a party creature ends a walk within 10 ft of a trap nobody found and its Passive Perception would notice it, the DM gets a toast, "Thorn's Passive Perception (16) would notice the pressure plate of Poisoned Darts (DC 15).", with **Mark found**. The app never marks the trap found by itself.
- Hidden stays hidden: no player's device holds a trap nobody found or what any trap does, and no stop, refusal or room limit depends on a trap players cannot see. A scene holds at most 50 traps, and the 51st is refused as it is added.
- **On a hex scene** a trap's zone is rectangles of hexes: the zone choice reads Hexes, a drag takes whole hexes and a tap places the trap at its own size, and the pane, the hints and Add hexes say hexes.
  - A Trip wire's ends snap to hex corners, and a door trap takes the hex on each side of its door.
  - A trap goes off by the hexes a creature stands on as it walks, and Targets and the Passive Perception hint count hexes too.
  - A found trap reaches a player only once part of one of its hexes is revealed to them, so revealing other ground never shows it.
  - A pit opens on hexes too, its hexes dropping to the pit's floor, and a Hidden Pit started on hexes has its pit.

## Combat and Initiative

- The DM starts a fight with the selected tokens, every token on the scene, or only the visible ones. Players add their own character under "Your creatures".
  - A creature takes one row. A character shown by two tokens is one creature, so "Everyone here (3)" counts creatures, and the token every player can see joins for it, else the first in the list. Once it has a row, from any token on any scene or floor, no DM button offers it again, and a player's own "Add Shade" goes once their tracker shows that row.
  - A second DM device or a page from before the update that still offers it is refused, "Shade is already in the fight.", or for a creature with no character "That creature is already in the fight." An add of several with it is refused whole, "Shade is already in the fight, so no one was added. Press again to add the rest.", and the next press adds the rest. A player's own add is refused the same way once their creature has a row on any scene or floor, even one their tracker does not show, but a row the DM hides never refuses it.
  - A fight from before the update keeps a creature's two rows, and the DM removes one with **Remove** in its row's options.
  - A fight shows once the server takes its start, and until then the pressed New fight button is busy.
  - A creature added while the start waits, from another New fight button, the selection's Add to the fight, a saved encounter placed with "Add them to the fight" or a new companion with a turn of its own, joins the fight behind the start.
- Players type in their own Initiative, or tap Roll in their row's Initiative box.
  - With "Players may type their roll totals" off, they roll it, and the server refuses a typed one, whether set on their row or given as the row joins the fight.
  - The DM types in the monsters', taps Roll in a row's box, or uses **Auto Initiative**: by creature (identical monsters share a roll), one each, or all at once.
  - **Type several values** opens a box for each row, the first one focused and in view, with identical monsters sharing a box until Split. Save values sends only the boxes the DM changed.
  - A row's Roll shows while it has no value and the row has room for it, and otherwise its options hold "Initiative, sets its row". The DM's Roll shows on rows no player plays. Once set, its options hold "Roll again, replaces 17", so a stray tap never reorders the fight.
  - Each roll is a d20 plus the creature's modifier, with Advantage or Disadvantage from its conditions. Its dice roll on the server and show in the DM's Recent rolls. Players see the totals, never the dice. It sits right after the order, with what it rolled.
  - A row's Roll has the one-roll options. Auto Initiative and a monster's Roll Initiative have them too, for Advantage, Disadvantage or Normal, their dice always the DM's alone, and Auto Initiative applies a pick before it groups the monsters.
- "Use Initiative scores for monsters" in Room settings, or "Monsters use Initiative scores" in the Initiative panel, gives them 10 + their Dexterity modifier instead of a roll.
- **Roll monsters' Initiative** (DM, Initiative panel): a switch under the New fight buttons, on by default and kept on this device for each room. Help: "Auto Initiative rolls for every monster as the fight starts."
  - With it on, Everyone here, Visible to players and Selected token start the fight and then roll for the monster rows that have no value, by the tracker's sharing mode. The pressed button reads "Rolling…" until the server takes the start. Then the fight shows, and Auto Initiative reads "Rolling…", with every roll button waiting, until the totals land.
  - Starting a fight of any size is one Undo step, and its rolls are another, so Undo takes back the totals first, then the start.
  - Another of these buttons pressed while the start waits adds its creatures behind the start, and they roll with the start's monsters.
  - Offline, the start waits with the rest, and the monsters roll once the server takes it.
  - With "Monsters use Initiative scores" on, the switch rolls only the monster rows still without a score, such as a custom monster, and with every row valued it rolls nothing.
- The order runs high to low.
  - Dragging rows settles ties.
  - A round counter, Start, Next and Previous run the fight.
  - The round counter and its buttons, or End turn, stay at the top while the order scrolls under them, and scroll away once the order has passed.
    - They stay put only while there is room for them and two rows under them, shrinking to one line where the full ones would not leave that much.
    - The one line never cuts the round or its timer short, and only the words after them end in "…": where it has no room for the round and its timer beside the buttons, they show in full and scroll away with the order, and the one line comes back once a shorter timer or round leaves it room, as when Next starts a turn whose time is not yet up.
    - Where a narrow panel has no room for the round or its timer beside its buttons, the buttons go under them.
    - So they stay put in a panel opened over the whole of a very short screen when its body has that room, and otherwise scroll with the order.
- Previous takes back the last Next: whose turn it is and the round, the durations it counted or ended, the save-ends saves it asked, a Reaction it gave back, the Legendary Action pips it refilled and a hidden creature it revealed.
  - A row the DM added or removed during the turn, a value set, In lair and the conditions and effects added, removed or changed stay as the DM left them, and a save made during the turn stays made.
  - A creature that a new value or a ride moves past the turn Previous goes back to waits for the next round.
  - When the turn it would go back to belongs to a creature that has left the fight, a companion that was dismissed included, Previous goes back past that turn too.
- The active token gets a turn marker. With "Camera follows the turn" on, the DM's map pans to whoever acts. Players' maps stay where they are, unless the DM uses Follow me or Look here.
- Players see the turn order, names and conditions.
  - Turning a token's Hidden off, by its action bar, a group's bar, the H key or its panel's switch, shows its row too, in one undo step, as far as "Initiative order players see" allows: in a new room a monster's row still waits for its first turn.
  - A row's own "Row hidden from players" still hides the row alone, though the creature's owners learn its turn once it moves on it, whoever moves it.
  - With "Reveal hidden combatants on their turn" on, a hidden creature appears when its first turn comes, but only where players could see it: on revealed ground, and with party vision only while the party can see it. While it acts out of their view, they see "Another creature's turn".
- "Initiative order players see" (Room settings, Combat) keeps monsters' places in the order secret until their turn: Player characters, the rest on their turn (the default for new rooms), Player characters and allies, the rest on their turn, or Everyone (what rooms made before the setting keep).
  - Players see the creatures players play from the start, and with allies those with the Ally ring too. A monster or NPC lent to a player shows from the start to that player alone.
  - Every other creature, the DM's NPCs included, joins their order when its first turn comes and keeps its place for the rest of the fight. Before then nothing of it reaches them: no row, value, place or count, and no Initiative roll for it, even one the DM rolls in the open. Previous takes back the turn that showed it.
  - The DM sees every row, and View as a player shows what players see. The DM's row says "Secret until its turn", after the eye struck through that means hidden from players, while players do not see it.
  - The DM's log and Recent rolls mark an Initiative roll kept from players as hidden from players, or hidden from other players for a monster or NPC lent to a player, who still gets the roll.
- A strip across the top of a phone shows whose turn it is. On a phone held sideways it sits in the top bar when the bar has room for it, once the DM chip has shrunk to its dot and Search has moved to the Panels list. On a computer it is a chip in the top bar. Only the DM's strip shows who comes next. On their own turn a player gets "Your turn" in the strip, a vibration on Android or a chime, and an "End turn" button.
- **Next** (DM): the turn chip, and the end of a phone's band, carries an outlined **Next** pill, named "Next turn" with the tooltip "Next turn (N)", or **Start** before the first turn. One press sends one Next and shows busy until the server answers. It is disabled with an empty fight, and it shares its wait with End turn.
  - The band keeps its height and its next faces where they fit.
- **End turn on a phone's own bar**: on your turn, End turn also stands at the right end of your own token's action bar, resting or expanded, where the thumb just acted. The strip's End turn stays. It shows only on your turn, and goes once the turn moves on.
  - At 320 x 568 at 130% the quick row has no room past the HP entry, so End turn is in the expanded bar's play row.
- Rows show AC, HP and conditions. The DM sees every creature's AC, and a player their own creatures'. AC and HP wrap onto a new line together, as do a row's tags, such as Readied, Reaction used and Lair, and a legendary creature's LA and LR, so none stands alone on a line where two fit. Tapping a row opens the same menu as tapping the token.
- Damage and healing take math, and typed damage such as `10 fire + 4 cold` applies each selected creature's defenses separately. Two tokens of one character count once. "Players can apply damage and healing" lets players do it too.
- At 0 HP, monsters die ("Monsters die at 0 HP") and characters get Death Save pips that their player fills in, or rolls with the Death Save row's Roll. "Skip defeated creatures" passes over the dead. The Death Save Roll, in HP and on the turn's death save card, has the one-roll options for Advantage, Disadvantage or Normal, its visibility the creature's.
- Healing a dead creature brings it back with the HP healed ("Healing brings back the dead", on by default). Off, healing does nothing to the dead, and the HP entry says so. The DM's Revive is in a dead creature's action bar and its tracker row's options, and brings it back with 1 HP.
- Per-turn resources: Reaction used clears at the start of the creature's turn, and Legendary Action pips refill.
- **Uses**, in a creature's tracker row options, its action bar, and the Combat group of its Token panel and of a character's page, lists what it can spend, read from its stat block, 2014 blocks included.
  - Each row opens with a title line: its name in bold, and at the line's right end its count as pips, filled for each use left and only to read (a screen reader hears "Legendary Actions, 2 of 3 left"), or a recharge's state ("Used"). A count of more than 6 reads in words there ("7 of 10"), and so does a class resource's pool at any size.
  - A long name wraps beside the pips, and they move to the next line, still at its right end, only where the name's longest word and the pips can't share a line. The row's buttons stand on their own line under it.
  - Legendary Actions are one block: the title with its pips, then a button for each action by name, such as Fiery Rays, or "Wing Attack (2)" for an older block's cost of 2, then Restore. One is off on the creature's own turn ("After another creature's turn"), once spent where the block says it can't be taken again until its next turn ("Until the start of its next turn"), and with too few left ("Needs 2").
  - Then come Legendary Resistance with Use and Restore, a recharge ability (Use while ready, Roll recharge and Mark ready once used), an X/Day ability ("Dominate Mind, 2/Day") with Use and Restore, one a rest brings back, Regeneration's amount, a character's class resources, and its spell slots and Pact Magic slots (see Spell slots).
  - Restore is the hand correction: on Legendary Actions, Legendary Resistance and X/Day it is always there, off while the count is full and saying so on a tap ("Legendary Resistance is full."), and it works on the creature's own turn too. On Legendary Actions it frees a spent once-a-turn action first, as Fiery Rays, so Undo is the exact way back from a mis-tap.
  - A use the block no longer lists shows as used with Restore.
  - A button is busy until the server answers, and a refusal says why under the list, as does the list's newest Roll recharge that was refused or lost, while the turn it was rolled on lasts and until the list's next tap. Opened again, the list never repeats one it showed, and an answer that comes after its turn ended shows as a toast.
  - A recharge's words follow its mark: a roll's "Rolled 6: ready" gives way to "Used" once it is spent again, and "Rolled 2: used" to "Ready" after Mark ready.
  - Uses shows only where its list has something in it, but for a character, whose DM and players always find it on the panel and the page, with its Classes line and "Add a class resource". Everyone who sees the list sees the same rows and pips. Stats keeps the counts per round and per day.
  - The DM's rows and companion rows show chips for what is spent, on a line of their own under LA and LR: "Fire Breath used", or "Dominate Mind 1/2" for an X/Day ability, at most three, then "+2 more". Players see the uses of their own creatures and no chips.
  - Everyone who sees a creature reads its uses in the log by name ("Adult Red Dragon used Fiery Rays, a Legendary Action."). Only the DM and its owners read the counts and the line for a use restored ("Adult Red Dragon regains a Legendary Resistance (3 of 4 left).").
- **In lair**, in the row options of a monster whose stat block has a lair (lair counts, lair XP or lair actions), and of no other creature unless its row is already in its lair, gives it its lair's Legendary Action and Legendary Resistance counts and XP, and back to its own when turned off, waiting for the stat block while it loads, and staying off beside a reload where it did not load.
  - What was used stays used.
  - A monster placed in its lair, or added from a saved encounter's lair line, joins the fight with In lair on, whichever way it joins and however long after it was placed: the tracker's New fight or More creatures, or Start a fight or Add to the fight for a selected group. This holds for a stat block with lair actions alone too, whose counts and XP never change.
  - A monster taken out of a fight joins the next one in or out of its lair as In lair last stood. Where its stat block's lair changes its counts or XP, its counts decide, so a monster whose counts the DM set back by hand joins out of its lair.
  - Attaching another stat block, or detaching it, clears the monster's remembered lair tick, and so does a room monster edited to have no lair. Counts that tell a lair still decide the next join, so a red dragon relinked to a blue one keeps 4/4 and joins in its lair until its counts are set back.
  - Those buttons wait while a stat block they need loads, and stay off beside a reload where it did not load.
  - The mark itself never reaches players. A monster's own players still see its lair's legendary counts and XP.
- Recharge is room state: an ability marked used, from Uses, the Dice panel or its damage or group save, shows as used on every device and after a reload. Old builds' marks kept in one browser tab are dropped.
- **Turn-start cards**: at the start of a creature's turn, whoever answers for it, its player or the DM for a creature no player plays, gets a card for each thing the turn asks.
  - A recharge: "Fire Breath can recharge (5–6)." with Roll, Mark ready and Dismiss.
  - Regeneration: "Troll regenerates 15 HP." with Apply, Skip and Dismiss, or "Troll is at 0 HP and regenerates 15 HP." for a dying troll, with "Recorded Fire damage may stop Regeneration." when the damage it took since its last turn was Fire or Acid, from a damage roll's Use chip or a group save whose damage names its type, a typed "28 Fire" or a row's amount typed over included (a plain number typed into the HP entry carries no type, so it is not counted).
  - A death save for a dying creature: "Thorn is dying. Death save: 1 success, 2 failures." with Roll, Skip and Dismiss, which reads "Waiting for Regeneration" while that card is open. A monster gets one only with "Monsters die at 0 HP" off, and the DM also gets a player's character's death save card.
  - The first roll from any device, card, bar or Dice panel settles it, its result stays through a reload ("Rolled 5: Fire Breath is ready."), and a second roll, one after Next or one for a creature healed meanwhile is refused before its die. A settled death save card shows its result alone, without the dying line and the pips.
  - Dismiss hides a card on this device for the turn, and Skip answers it for everyone, with Reopen on the turn card and in the creature's Uses, in its tracker row's options and its action bar, until Next. So Reopen stays in reach after the turn card is dismissed, and a skipped card alone is enough to show Uses. Next ends the cards, and Previous brings back the turn's cards as they were left, with their results.
  - The Roll on a death save, Concentration or save-ends card has the one-roll options for Advantage, Disadvantage or Normal, its visibility set by the creature, and a recharge card's Roll has none, nor has Uses' Roll recharge.
- **The turn card**: from a creature's turn start to its end, whoever answers for it gets its menu, "Adult Red Dragon's turn": Use Legendary Resistance, Legendary Actions with their pips and "After other creatures' turns" with no button on its own turn, its recharge and X/Day abilities, a character's class resources, the Opportunity Attacks its walk this turn provoked, and a block for each other creature of the turn they answer for, such as a controlled mount.
  - The card shows for a creature whose walk left an enemy's reach even when it has no attacks or uses, and folded it leads with the notice: "Bree's turn: left Goblin 2's reach, 2 attacks", or "left 3 creatures' reach".
  - Its x, Dismiss, hides it on this device for the turn, and the chevron before its title, Collapse, folds it back where it was folded, to one line of its name and its count that opens again on a tap.
  - It stands last among the alerts, under the time-up line and notices, so on a phone held sideways those stay whole above a docked action bar.
- **A creature's attacks on its turn card**: the card lists them as the Dice panel's rows (Attack, Damage, Critical and the rest), with this turn's results under each, the card's title counting "2 attacks, 3 uses". A reload during the turn shows those results again, read back from the log. On the DM's card a result read back this way offers no Apply to, since the damage may already be applied, and a player's card keeps it. It says "Loading attacks…" while they load. Tapping Attack or Damage there rolls as in the Dice panel. A player's own turn card lists their creature's weapons. If the rolls table fails to load, an attacks-only turn card stays and says "The attacks did not load. Reload to try again."
- A Ready marker (Hold is the same thing) records the trigger and shows on the row and the token until the creature's next turn. Players learn only that a monster readied, not its trigger.
- The combat log keeps each HP change ("Goblin 2 takes 7 damage, 3/7 left"). The DM can take any one back while the creature is still as that change left it.
- An HP change whose take-back record is very large, such as one that removed many effects at once, can't be taken back.
- An optional turn timer, from 30 seconds to 10 minutes. It never ends a turn.
- "End the fight" ends it, with a second tap to confirm.
- When a room has a clock, ending a fight adds 6 seconds to it for each round, the round it ended in counted whole (see Date and time).

### Encounter builder

- The Encounters panel (DM) builds an encounter from SRD monsters and the room's own, with a count for each, and In its lair on the line of a monster whose stat block has a lair (lair counts, lair XP or lair actions), as on the Monsters place card, or whose line is in its lair already, so it can be taken out.
  - For lair actions alone it says the monster joins a fight with In lair on, a reminder that its lair acts.
  - A line ticked before its stat block lost its lair says its stat block changes nothing in its lair, and its monsters are placed out of it.
- It shows the 2024 XP budgets (Low, Moderate, High) for the party, from each character's level, and which budget the encounter fits. The DM can change the party for one encounter.
- Saved encounters drop onto any map, hidden from players if the DM asks. In a running fight their creatures can join the tracker. One undo takes it all back.
- With unsaved changes, the editor's back button asks "Discard changes?" first, and a second tap leaves.

### Companions

- A companion is a token that belongs to a character: a creature such as a familiar or a summoned spirit, or an effect with no HP such as Spiritual Weapon. Whoever plays the character controls it: moves it, changes its HP, conditions and stats, renames it and dismisses it.
- Each companion takes its own turn with its own Initiative, acts on its character's turn listed under it in the order, or acts on its character's turn and stays out of the order. Only a creature takes its own turn. A new creature starts listed under its character and a new effect out of the order, unless its maker picks another turn. One made with its own turn while its character is in a fight joins that fight at once, in a row of its own with its Initiative still to roll.
- A player adds a companion from their character in the Characters panel. It goes right next to the character's token, up to 10 per character on a scene, and the DM's log says so. Where the character has several tokens on the scene, it goes beside the selected one, else the topmost (of two at the same height, the left one). The DM can make any token a companion in its panel.
- A creature companion can have a full stat block: an SRD 5.2.1 creature, such as an owl for Find Familiar or a wolf, text pasted from a book with "Paste a stat block", or one typed in the editor.
  - Players and the DM can also open a stat block file for a companion's stat block, as for a custom monster.
  - Its players and the DM read it in its panel, and its action bar shows its saves, resistances and immunities. Other players see its token, name and HP as before.
  - An SRD creature picked for a new companion with no picture of its own gives it the monster's default icon, even where the DM picked another image for that monster's tokens. Picking another creature swaps that icon, and the name the first one filled in, for the new one's, so an owl changed to a wolf is named Wolf. A picture or name you chose yourself stays.
- A character keeps up to 100 stat blocks for its companions, so a familiar summoned again starts from the same block. Its players and the DM add, edit and delete them from the character's page, under Stat blocks, a page of its own with Back to the character. "Add a companion" can start from one, which fills in the form.
- Attaching a block can set the companion's AC, max HP (the block's average, a typed number, or the maximum it has), Speed, size, senses, Passive Perception and Initiative. An unhurt companion stays at full HP, and a hurt, dying or dead one stays so. Conditions, effects and Temporary HP stay.
- A block's size goes through the same resize as any token's.
  - A companion its player grows near a wall grows into the space around it, still covering where it stood, and moves just enough to stand where a move could end, never across the wall, or keeps its size with "No room to grow here", while the block and its other numbers still apply.
  - Ctrl+Z right after attaching takes back the size change alone, and the block and its numbers stay. Detach takes the block off.
- A summon cast at a higher level takes its AC and HP as you type them when you add it.
- A companion listed under its character keeps its own Reaction and Ready action in the order.
- A companion's token panel says whose it is under its name ("Companion of Bree"), as its own row in the order does, and its picture carries its character's portrait at the corner. For the DM and the character's players, "Companion of Bree" opens Bree's page in the Characters panel. With a form open in Characters, the link leaves it for the page, asking "Discard changes?" first if something is typed.
- Other players see a party member's companions, under the character in the order, with HP as "Players see the party's HP" allows. A creature companion lends the party its sight, an effect does not.
- Effects on a companion that acts on its character's turn count that character's turns.
- A companion stays on its scene when the party moves on. The DM finds the ones left behind by searching "companion" in that scene's outliner.

## Dice

Every roll happens on the server, with a secure random source, so everyone sees the same result and nobody can fake one.

- The Dice panel is for everyone, after Initiative among the tabs.
  - Type any formula and tap Roll, or press Enter: "10d4+1d8", "4d6kh3" (keep the three highest), "4d6dl1" (drop the lowest), "d%", "2d6+3 fire" (the words after the formula are its label) or "1d20+5 Stealth adv".
  - A roll holds up to 100 dice and 20 parts.
  - The line under the field reads the roll and its range before you roll it, such as "2d6+3, fire: 5 to 15". Where the field is too narrow for its hint, the hint shortens to "1d20+5".
  - Quick dice, the d20 first, then d4 to d100, add a die to the field, and line up with its edge.
- **Next roll** sits under the quick dice: Adv and Dis joined as one choice of two, and Secret beside them, since it answers who sees the roll rather than how it rolls.
  - Where the row has no room, as on a phone at 130%, Secret wraps under them and fills its line.
  - All three are for the next roll only: the tap that rolls takes them, and they go back to their start, so a second roll never shares the first one's Advantage.
  - Advantage and Disadvantage cancel to a normal roll however many of each a roll has, the words "adv" and "dis" typed in the field included.
- **One-roll options**: hold a roll button for half a second, right-click it, or press ContextMenu or Shift+F10 with it focused, for Roll with Advantage, Roll with Disadvantage or Roll secretly, for that roll alone.
  - Roll normally shows too where a tap would roll otherwise: on Again, which repeats its recorded mode, and while Adv, Dis or Secret is pressed under Next roll or a mode word is typed in the formula, for any roll that takes them. Elsewhere a tap already rolls normally, so the menu leaves it out.
  - Nothing rolls until a pick, and the pick rolls once.
  - The menu names its roll at its top in the button's own words, such as "Perception +4" or "Again: 1d20+5", or the roll's name where the button says only "Roll", and the button wears an accent ring while its menu is open. The menu shows its choices and nothing more: why Roll secretly is off, and what Roll normally keeps, are each choice's description for screen readers.
  - A pick neither consumes nor changes Next roll's Adv, Dis and Secret: they stay pressed for the next ordinary roll and stay the visible way to do the same, and a plain tap or Enter rolls as before.
  - Each pick overrides only its own part of what is pressed, for this roll. Advantage or Disadvantage replaces a pressed or typed Adv or Dis and keeps a pressed Secret, and still cancels against the creature's own, such as Restrained. Roll secretly keeps a pressed Adv or Dis. Roll normally drops what was pressed or typed and keeps the creature's effects and the roll's usual visibility, so a DM's monster roll stays secret.
  - Roll secretly is Secret as it always was: the DMs and the roller read the dice, and other players read only that it was rolled in secret.
  - A roll with no d20, such as damage or healing, offers Roll secretly only, and Roll normally beside it while Secret is pressed.
  - Where the route sets who sees a roll, as for a request's answer, a death save, a fight card, Auto Initiative and Again, Roll secretly shows off, and a screen reader hears its reason.
  - A press, hold or right-click on the open menu's button closes it without rolling, and so do Escape and a scroll that takes the button out of view. A finger scrolling the panel keeps the menu open beside its button, and a tap elsewhere closes it as the finger lifts. Any pop-up does the same: a touch that scrolls the page under it leaves it open, and it closes once its button scrolls out of view.
  - A screen reader's double-tap and hold opens it, and a plain double-tap still rolls.
  - Under Next roll: "Hold or right-click a roll button for one-roll options. Keyboard: Shift+F10."
  - The result shows where it always does. The newest roll's description and announcement name the mode the server rolled and Secret. Elsewhere, a result keeps the words it always showed, and a mode or Secret the menu adds shows on its line only where that costs no line, else only to screen readers. No plain "Normal" is added, and Auto Initiative keeps its Adv or Dis badge and its cancel note.
  - Layout: It stands over every panel and sheet, never cut off by the one that holds its button, above the button, or below it near the screen's top where it fits there and not above. Where it fits on neither side but fits the screen, as on a small phone at a larger interface size with the button mid-screen, it slides back over its button until every choice shows. A press that starts within 350 ms of its opening, such as a quick second tap on the button, neither picks nor closes it.
- **Rolls from a stat block** are the newest roll too, with its Again, but take none of the Next roll choices, so Adv, Dis and Secret pressed in the Dice panel stay pressed. Their dice throw from the ability box into the stat block's own panel, never the Dice panel's tray, and the Dice panel's line shows the roll as they land.
- Secret: a DM's rolls for monsters start secret.
  - The Secret chip follows the selection, so a formula the DM types with a monster selected starts secret too, and one typed with no creature selected, or only creatures players play, starts public.
  - One tap changes it. A press holds for the creatures it was made for, and selecting another creature starts Secret again, so a monster's roll starts secret even after the last monster's was shown.
  - A player can send one roll to the DM only. The DMs and the roller read it in full. Other players read "Mara rolled in secret." only when the same roll made public would have reached them, so a roll for a creature they cannot see leaves no trace.
- The newest roll stays at the top of the panel, with its dice as chips, a dropped die struck through and a natural 20 or 1 marked, and Again rolls it once more.
  - An answer to the DM's request and a Death Saving Throw show there too, with no Again, since neither can go again as it went. A refusal shows there with its reason.
  - On a narrow screen it keeps the total, a Critical Hit's sum and Again whole, shows the dice that fit whole with "+2" for the rest, and ends a long name in "…".
  - A tap on it opens the roll in Recent rolls.
  - It is the one place a roll's result shows in the panel: no row repeats it, so the panel never grows under a button as rolls land.
- Recent rolls lists every roll in the log, newest first, a roll of several dice groups as one row, with Again on your own.
  - The DM's Recent rolls mark an open roll that no player could read, such as one for a hidden creature that no player plays (a DM's or co-DM's creature counts as none), with "Hidden from players" after the roll, and the DM's Log says "(hidden from players)" on it. The mark is written when the roll is made, so lending the creature, changing the scene or deleting the creature afterward leaves it and its words as they were, and rolls from before the mark existed show none.
  - Again rolls it as it went, so a creature's save rolled again is that save again and a condition that fails it, such as Stunned on a Dexterity save, still records the fail.
  - A row of one line is one touch target tall, its words level with Again.
  - Older rolls are in the Log.
  - Recent rolls folds like the panel's other groups, open at first, and stays folded or open on this device whoever you roll for. Folded, its row shows the newest roll, such as "Thorn 20 Longsword".
  - A tap on the newest roll at the top opens it for the page without changing what is kept, and brings the roll into view.
  - Again's one-roll options, on the newest roll and in Recent rolls, repeat a d20 roll's recorded formula with the mode picked, rebuild none of the creature's effects, and keep its visibility, a public repeat labelled "Repeated roll". A roll with no d20 has none.
- Others' rolls show as toasts while your Dice panel is not on screen, one for each roll ("Bree rolled 19 for Stealth.", or a damage of two types as its sum, "Bree rolled 14 for Flame Tongue damage."), and a roll of your own whose panel closed before it landed shows as one too.
  - The same holds when the panel or pane was only hidden before the roll landed, whichever panel it came from (a group save, a shared attack, a cast's damage, Auto Initiative or the Dice field).
  - This device can turn the others' off.
  - A toast of one d20 roll (an attack, a save, a check or Initiative) leads with a flat d20 showing the die that counted. A Natural 20, or a Critical Hit against an AC, rings once in your accent, and a Natural 1 is outlined in red. A screen reader hears the verdict after the toast's words.
- **Apply to**: under a damage roll on the turn card and under the Dice panel's newest roll, and on the DM's toast of someone else's damage roll, up to four creature chips ("Apply 6 Slashing damage to Thorn"), the roller's enemies nearest first, then the others by distance. On the DM's turn card a result read back from the log after a reload offers none, since its damage may already be applied. A toast's chip pressed while another chip of the roll is busy says "Already applying this roll." and the toast stays. A roll whose toast reads the same as one still shown gets its own toast and chips.
  - The DM's chip applies the damage at once, through the creature's defenses, as one Play step. The chip shows busy until the server answers, then leaves the row, which reads "Applied to Thorn." A refusal shows its words in the row, such as "That creature is no longer on the map." or "That could not be sent." Undo takes the damage back and the row keeps "Applied to Thorn."
  - A toast with chips stays open while a chip is busy and closes once the change lands.
  - With "Players can apply damage and healing" on, a player's chip under their own roll fills that creature's HP entry ("Fill 6 Slashing damage for Goblin 2") and does not send it, since a player has no Undo. Apply sends it, and the chip then leaves the row, which reads "Applied to Goblin 2." A player sees no chips under anyone else's roll.
- **Roll animation**: a roll you make in the Dice panel throws 3D dice into a band under the newest roll, from the button or field that rolled.
  - They tumble and land on the server's faces 1 second after the answer arrives, and the total, its chips and the Recent rolls row show then.
  - The deciding d20 of a Natural 20 or a Critical Hit rings once, and a Natural 1 is ringed in red.
  - Up to two rows of dice show, the rest counted on a "+N" disc, and percentile dice throw as a tens die and a units die.
  - Any tap or key in the panel during the throw, a newer roll, closing or resizing the panel, or leaving the page shows the result at once, and the tap or key still does its own job. A screen reader hears the result as it arrives.
  - Only your own rolls from the Dice panel and from a stat block throw: others' rolls, the tracker's Roll, rolls for several creatures, the group save and Auto Initiative show at once, as before.
  - The dice load in the background after the room opens, so a roll before they are ready shows at once.
  - With reduced motion, the dice appear already at rest and the result shows at once. With Low power, the switch off, or a device that cannot draw them, every result shows at once.
  - The dice are drawn in code, with no image files.
- Rolling very fast pauses you for a few seconds ("You are going too fast. Wait a few seconds."). A room's day holds 10,000 rolls and applied changes, a player's 2,000, and the players together leave the DMs 2,000 of them.
- A roll needs a connection: while the room is offline, Roll is off and says "Rolling needs a connection." A roll sent just before the connection dropped is sent again and still rolls once. If its answer was lost, the device asks the server what became of it, and never rolls it again by itself: "This may have happened. Check the log."
- **Roll options**: the DM taps a token, a player picks a character, a companion or another creature they own, and the Dice panel lists its saves, checks, skills, Initiative, Death Saves, attacks with riders and Critical Hits, save actions, healing and recharge, from its stat block, 2014 text included.
  - They sit in a card under a line that parts them from the roller: the creature's picture, its name and a line such as "Level 5 character · Medium (5 ft)", then the Ask switch, Death Save while it is dying, a typed bonus where the app knows none, and Initiative, whose tag says what the tap does ("replaces 12 · −4").
  - A player with two or more creatures, such as a character, its companion and a lent NPC, picks one from tabs across the card's top, the picked one underlined.
  - Under the card the options fold into groups in the stat block's order: Saves and checks, Skills, Traits, Actions, Bonus Actions, Reactions, Legendary Actions and Spells, the spells under Cantrips, Level 1 and so on where they span levels.
  - On a computer Saves and checks start open and on a phone folded, Skills and Traits start folded everywhere, and the rest open. A group you fold or open stays that way on this device, kept apart for characters, companions and monsters, and viewing as a player never stores one.
  - A folded group shows a one-line summary, such as "Str +4, Dex +1, Con +3…" or "DC 14 · +6 to hit · 13 spells". A new ask for a save or check, or a new ask for saves you cast, opens its group once, and while one waits in a group you folded again, its summary leads with it: "Asked: DEX save".
  - A token's Roll lands the panel on Next roll, whole under the newest roll, with the card after it. Roll in a token's action bar opens them.
  - A named roll is one line of text as a stat block reads ("Longsword +6 to hit, 1d8+3 Slashing, +2d8 Divine Smite", or "Sacred Flame DC 14 DEX, 1d8 Radiant" for a save spell, which names its DC) over one line of its controls, Attack, Damage, Critical and its riders by name, and a slot level between a minus and a plus.
  - Conditions such as Restrained, Poisoned or Bless set Advantage, Disadvantage or a die on every d20 roll, and an effect every roll of a group shares is named once in the group's label ("Saves: +1d4: Blessed") rather than on each button.
  - A reminder that needs the table's call, such as Frightened's or patchy fog's, shows before you roll, once under the name of each group it bears on (Saves and checks, Skills or an attacks group), and Initiative's and the death save's under their buttons on the card. A group of attacks also says under its label what only some of its weapons bring. Each reminder joins its roll's name for a screen reader too.
  - A roll the DM asked for answers the request, Initiative goes into the tracker, and the newest damage, a player's included, shows in every HP entry as "Use 9".
  - For a creature a player plays, the DM's "Ask Bree to roll" switch starts on and asks its player for saves and checks.
  - A creature with no stat block, or a character whose numbers go only to the DM and its own players, still lists its saves, checks, skills and Initiative, with no bonus shown: a tap that asks its player needs nothing, and a roll made here takes a bonus typed above them ("STR d20", then "STR d20+3"), never an unknown +0.
  - A player's save spell or save action has **Ask for saves**, which opens a short block under its row: the save and DC, who it hits (the creatures selected, or everyone the player sees in an area placed from it, such as "In area (2): Goblin 1, Bree (ally)"), the casting level, and **Roll 9d6 Fire and ask**, which rolls the damage on the player's own dice in the same tap, or **Ask, the DM rolls**.
  - Once the ask is sent, "Cast at level 3." stands under the spell's row with **Use a level 3 spell slot** where the character has slots of exactly that level, and **Use a Pact Magic slot (cast at level 3)** where its Pact Magic slots are of that level, each off with its reason when none is left, beside Dismiss. The ask never spends a slot itself, and the offer stays through the wait and the DM's answer until a Use, Dismiss, another ask from that spell, or leaving the room. An area spell with no row of its own offers it under the creature's options at the top of the Dice panel.
  - Where Pact Magic is the character's only pool that can cast a spell, its casting level, in the row's stepper and the ask's block, starts at the Pact level, so a Warlock 5's level 1 spell starts at level 3.
  - The ask waits on the row, "Asked the DM for saves. Waiting.", with Withdraw, until the DM resolves it ("The DM resolved Fireball.") or sets it aside. The player's log names their creature in its lines, "Quinn asks for saves: Fireball, level 4.", after the party moves to another scene too, by the name the device last read off it, and as "A creature" after a reload there. A player has at most 3 asks waiting on the floors they hold ("You have 3 asks waiting. Withdraw one first."), and an ask goes when its caster is deleted, or dismissed as a companion. Other players never learn of an ask, and a creature the player can't see never enters one.
  - Every roll there has the one-roll options, except Recharge and a save or check that asks the player.
  - Layout: A button's words wrap inside it, and a row's buttons share each line. Saves and checks are three across.
- Skill check buttons keep each name and bonus on one line, including Animal Handling. Their equal columns widen or fall to one column as the panel narrows or the interface size grows.
- **Recharge and X/Day in the Dice panel**: a recharge action's row has **Used**, the same mark as the creature's Uses, and **Recharge**, which rolls 1d6 on the server and settles the turn's recharge card.
  - Its Damage, Group save, a group save's Apply and a player's Ask for saves mark it used, and only while it shows ready, so they never draw a refusal.
  - An X/Day action's row reads "2/Day, 1 left" with **Use**, the only thing that spends a use, so a reroll never does. A Legendary Action rolled there spends none. A Use that fails says why on its row, and a tap on Use with none left says "No uses left" there and spends nothing.
  - Damage rolls keep each amount with its type through the HP entry's Use chip and the group save. Only types that deal damage after defenses count for Regeneration. Editing a chip's total clears its typed breakdown.
  - Recharge has no one-roll options, since its one roll has nothing to choose.
- **Critical Hits**: an attack's Critical, which a natural 20 (or a wider critical range) presses on its own, rolls every damage die of the hit, riders such as Sneak Attack included, by the room setting "Critical Hit damage" (Room settings, Combat): Roll the dice twice (2d6+3 crits as 4d6+3, the 2024 rule and the default), Max plus a roll (12 + 2d6 + 3), Double the dice rolled ((2d6 × 2) + 3) or Double the total ((2d6 + 3) × 2).
  - One rule for monsters and characters alike, applied by the server.
  - The roll shows how it was reached: in the log and Recent rolls ("12 max + 2d6+3 (4, 6) = 25"), and at the top of the Dice panel and in its toast ("25 (12 max + 13)").
  - Saves never crit.
- **Several creatures** (DM): a card with up to three of their pictures, "3 selected" and their names, holding a DC, Initiative for the ones in the fight and Set up a group save.
  - Under it, Saves and checks, Skills and Shared attacks fold as a creature's groups do, each kept on this device.
  - A save's button reads "DEX" under the label "Saves for 3", one line at every size, and is still named "DEX save for 3". One tap rolls a save or check for all.
  - A shared attack rolls with each creature's own bonus against an AC, then "Roll damage for 2 hits" rolls the hits' damage. A line under it names what bears on its rolls, such as "Dis: Strong wind" for three Shortbows, and their reminders. Words that bear on only some of the creatures name them, as "Dis: Poisoned for Goblin 1 and Goblin 2".
  - Folding Shared attacks, or selecting other creatures while two or more stay selected and still share the attack, keeps the hits and the damage button, and a folded group names the hits that wait ("Scimitar: 2 hits"). Fewer than two selected clears them, and so does a selection that no longer shares the attack, even one made with the Dice sheet closed.
  - A group save left open shows as a notice above the card, "Fire Breath's save: set up.", with Open.
  - A save, a check or a shared attack's one-roll options apply to the dice the server rolls in that tap, never to an asked player's later answer, and say so. Roll damage's one-roll options offer Roll secretly, as any roll with no d20 does.
  - Initiative for the ones in the fight keeps its dice secret.
- **The group save** (DM): starting one while another is open asks "Discard the Dexterity save for 6?" (or "Discard Fireball's save?" once the page has a name, or "Discard the damage for 1?" for a damage-only page), which scrolls into view with **Keep it** focused so a second Enter never discards.
  - Monsters rolled at once, players' creatures asked with the DM's roll one tap away (with a bonus the DM types for one with no stat block), a creature with no stat block rolled on the server with a bonus the DM types ("Server d20+3") or typed, pass or fail against a DC, damage rolled once and kept by type, full or half, conditions on a fail with their end, resistances, immunities, Evasion, Magic and Legendary Resistance on each row, every row changeable, with typed damage or a final plain number as its damage override, one Apply and one undo, which opens the page again for a new DC or fresh rolls (see Undo and Redo under DM tools).
  - A typed row override applies defenses without applying the save or Evasion again. Back to the worked-out amount restores the shared damage and save choices.
  - Until the roll its creatures follow the selection, so a save action's Group save fills with the creatures selected after it.
  - The page lists its rows by name, but its monsters' roll line, its requests and the Log lines its Apply writes name the creatures in one fixed order, the same whatever order the rows were picked or found in.
  - Monsters' rolls the DM shows to players carry the DC only with "Players see the DC" on, and a save-ends or Concentration roll in the open never shows its DC. Those switches fold into one "Player view" line that says what they are, as on the request sheet, and the damage field is labelled Damage.
  - It stays on the DM's device through a reload, and an Apply whose answer was lost is never sent again unless the DM says so.
  - While the room is offline or the DM is on another scene, its rows stay as they are, with their rolls and Ask again waiting and saying why, and a total being typed as it drops is kept for Apply.
  - A player's ask for saves comes as a card above the live cards, "Thorn asks for saves: Fireball, level 4", with the player's roll ("Thorn rolled 31 Fire") and the area's count, hidden creatures included, or the targets, with Open and Dismiss. It counts among the newest two on a phone and leads the alerts summary over a sheet.
  - Open fills the group save from the caster's stat block as the DM sees it, at the asked level, whose Slot level stepper changes it, with the player's roll as the page's damage, and an ask on another scene reads "Go to Crypt and open", with the floor after a dot on a scene with floors ("Go to Crypt · Vault and open"). An ask on another floor of the scene on screen names only that floor: "On Ground floor" and "Go to Ground floor and open". Apply resolves the ask in the same step, and where nothing would change it reads Close the ask. Discard leaves the ask waiting, and Dismiss sets it aside for good.
  - An ask withdrawn or set aside while the page is open leaves a plain group save, and one resolved on another device stops Apply, so a spell never lands twice.
  - Its Roll and its damage's Roll have the one-roll options. While the page waits for a check, or is offline, every control on it and in its open roll menus draws off, as a disabled control does, and the menu's choices do nothing. A pick never moves the page's Secret switch, except on a page the pick opened from Several creatures, whose switch starts as the dice it sent.
  - A player's spell's damage stays public, with no options.
- **Roll saves and damage**: with dice in the group save's Damage field, one press rolls the saves and the damage ("Roll 3 saves and damage", "Roll 3 saves, ask 2 players and roll damage", or "Ask 2 players and roll damage"). A refused one keeps the DC.
  - When no row that is not skipped is set to Ask or Server, so every one is typed, failed by a condition or skipped and nothing is left to roll or ask, the roll button reads "Freeze the rows" ("Freeze the rows and roll damage" with dice in Damage) and moves the page on with the rows as set.

## Rolls

The DM asks players for a saving throw or an ability check, and each player rolls it in the app or types the total they rolled.

- "Request a roll" is in the action bar of several selected creatures that players play. For one creature, the bar's Roll opens its options, whose "Ask Bree to roll" switch asks its player. "Ask the party" is in the party bar, shortened to "Ask" while the bar is folded.
- **Recent DCs** (DM): for a save, the DCs this device sent or rolled last stand beside the DC field under **Recent**, as "DC 15", and a tap fills the field. They are kept for each room, lowest first, and never offered for a check, which keeps the typical DCs. The group save offers the same ones, on a line of their own under its DC field, and each new page offers the DC the last one rolled.
- One tap picks the roll: a save or a check by ability, or a skill from a list, which starts at its usual ability and can go with another. Nothing is picked until the DM picks it, and a later tap replaces the whole roll. "Or a second choice" lets the creature pick between two, such as "Strength (Athletics) or Dexterity (Acrobatics)". Either can be removed.
- The DC, or none, on one row with the typical DCs for a check as chips from 5 (Very easy) to 30 (Nearly impossible).
- Creatures, as chips. "Ask the party" starts with the characters on the players' scene picked, or every character when the DM is looking at another scene.
- Player view (the DC, and pass or fail), "Against a spell" for a save, and a note such as "against the poison" fold into one line that says what they are. Both switches start as the DM's last request from that device had them, else on. With the DC hidden and pass or fail shown, a typed answer is final once it passes or fails, so changing the total cannot find the DC. The DM can reopen it.
- The last three requests from that device are one tap each, with their DC, switches and note. Enter in the DC field or the note sends. If the server refuses the request, the sheet stays open with everything set and the reason. Closing the sheet while the request is sending does not stop it, and a refusal that comes after shows as a message.
- The player's device shows a card, with a vibration on Android or the turn chime. It asks the question with its DC or "DC hidden", and shows reminders from the creature's conditions and statuses, such as Restrained's Disadvantage on Dexterity saves or an Exhaustion penalty. With two choices each names its bonus where the app knows it, and the higher one starts picked.
- While the creature waits, Roll rolls on the server with its bonus ("Roll +3"), or with a bonus the player types when the app knows none ("Roll d20", then "Roll d20+5"), with "Add a stat block" for a character that has none, shown only to the DM and the character's own players.
  - Conditions such as Restrained, Bless or Magic Resistance against a spell apply as in the Dice panel, the player can add Advantage, Disadvantage or extra dice such as +1d4, and a line under Roll says how it will roll, or that they cancel.
  - A condition that fails the save, such as Stunned on a Dexterity save, offers "Fail (Stunned)" first, and a roll made anyway records Fail with its total.
  - Rolling needs a connection.
  - Its one-roll options roll with Advantage or Disadvantage, with the choice, the bonus typed and the extra dice, and keep the request's visibility. They never offer Roll normally, even with the card's own Advantage or Disadvantage pressed, since that chip is the way back.
  - While Roll waits, a line under it says why, such as "Type your bonus first, such as +5 or 0." before a bonus is typed.
  - Layout: The line under a waiting Roll shows on screens 600 px tall or more. A shorter screen keeps it for screen readers only, and so does a phone's card where the line would leave a creature's held action strip too little room, since a line more would fold the card.
- A rolled result shows in the card, with its dice, a dropped die struck through, and a natural 20 or 1, until Done, then in the chip: "DEX save: rolled 17 (1d20+5: 12). Pass. Final."
  - A bonus the player typed reads after the die, "(1d20+1: 19, with your bonus)" to the player and "(1d20+1: 19, with their bonus)" to the DM, in the card, the chip, the toast and the screen reader's text.
  - A rolled answer is final. The player can ask the DM, from the card or its chip, to reroll one die (Heroic Inspiration, the d20 or any other die such as Bless's d4, or Halfling Luck on a 1), to add Advantage (Lucky) or to add a Bardic Inspiration die, and can withdraw the ask.
  - A typed total that is final, with the DC hidden, can be fixed the same way with "Fix my total", whose Allow lets the player type it again but not roll.
- Or the player types the total and taps Send, and once a total is sent, Roll is gone.
  - A save also offers "Fail without rolling".
  - With "Players may type their roll totals" off in Room settings, under Players (on by default, rooms from before it included), every card a player answers offers Roll alone, with "Fail without rolling" on a save, no Total and no "Fix my total", and the server refuses a typed answer. Their Initiative is rolled too, never typed. A typed answer already in stands, and the DM's own rolls and totals are unaffected.
  - A refusal, such as rolling too fast, shows under the card's rows in the server's words.
  - A typed total folds the card into a chip, such as "DEX save: sent 17. Pass." (with two choices it names the one rolled: "STR or DEX save: sent DEX 15. Pass."), which opens again to change the answer while the request is open. A card can also fold away to answer later.
  - On a phone the chips fold into one button while a sheet covers the map, and otherwise only the newest two show, with a "Rolls" button that counts the answers (such as "Rolls 1/3"), shows the rest and folds them again.
  - A card that would cover an open sheet on a phone folds too, into a "Roll asked" button that closes the sheet and opens the card again, with any total typed into it kept. A card at a phone's foot folds the same way while a popover of the tool's options is open, such as Shape or the spell results, and comes back when the popover closes.
  - Where the screen is too short for the card's question, Later and total, or for both it and the bar, the card folds, and a "Roll asked" row at the top of the map stands for it. Its tap, like a chip's, hides the bar, keeping the token or group selected, and opens the card over the tool's options, rising to the screen's top where it needs the room, with its question, Later, total and Send in reach at once, until it is answered or put off with Later.
  - Layout: On a phone a card at the screen's foot stands on the tool's options, such as the Multi-select bar, and the token's action bar keeps above it.
- The DM's live card counts passes and fails ("2 of 3 answered: 1 pass, 1 fail") and shows each creature waiting, or how it answered: "rolled 17 (1d20+5: 12)" with its dice, a natural 20 or 1 and a condition that failed it, or "typed 17", with the choice first when there were two, and an answer it replaced.
  - A waiting creature whose bonus the DM's view knows has a Roll, such as "Roll +5, Disadvantage (Restrained)", and one with no stat block a Roll with a bonus the DM types beside it ("Roll d20+3"), which never replaces an answer that came first: "Thorn answered before your roll." A waiting creature's Roll has the same one-roll options.
  - Pass and Fail mark a roll with no DC, or overrule one, and the mark is kept apart from what the DC says.
  - A player's ask shows on its row, "Asks to reroll (Heroic Inspiration)", with Allow, which rolls the change on the server, and Keep, one tap each. A card with an ask opens on a computer, names the ask on its folded line on a phone, and leads the alerts summary over a sheet.
  - A request a save-ends card sent stays folded to its one line while that card is up, so its Allow and Keep show once, on the save-ends card.
  - Closing a request keeps any ask, and "Close all answered" leaves a request with an ask open. "Reopen for one more answer", Close, and "Close all answered", which shows while two or more cards are up, finish it.
  - On a phone the DM's cards start folded to one line, only the newest two show, with a "Rolls" button (such as "Rolls 1/3") for the rest, and all of them fold into one button while a sheet covers the map.
- Only the DM and the creature's player see an answer, and its log line. With pass or fail hidden, a Pass or Fail mark from the DM adds no line to the player's log, unless it only repeats what the answer already said.
- No card shows on a player's screen while the game is paused.

## Characters and monsters

- Proficiency shows as a border only where dice are rolled, in the words' own color, never the accent's, and nothing for neither.
  - The Dice panel's option buttons draw it on their own border: heavier for proficient, double for expertise.
  - In text that rolls, a roll such as "DEX +5" or "Perception check" gets a thin rounded frame, tinted inside for expertise, and the sticky result's frame is double for expertise.
  - A tooltip and a screen reader say "Proficient" or "Expertise", and a button, chip or card that holds a marked name says it in its name too.
  - It marks the test's name in the Dice panel's options, the sticky result, roll cards and chips, the DM's requests and answers, group saves and Recent rolls.
  - A line that names a test for several creatures, such as a request to two characters, stays plain, and each creature's own row or name carries its mark.
  - Folded Saves and Skills lines only preview, so they draw no frame, tint or border, and a screen reader still hears "proficient" or "expertise" after each name. They stay one line and cut between whole names with "…".
  - A character's Skills line lists the skills it is proficient or expert in, so Jack of All Trades doesn't make it list all 18. A monster's lists the skills its block trains.
  - Results already rolled use the creature's current visible stats. Missing or private stats never produce a guessed mark.
  - Everywhere else, text that is not a roll carries no mark: the text of monster and character stat blocks, a token panel's saves line (in the action bar too), a shape's numbers, the Log and roll toasts.
  - In a monster's or character's stat block, the six ability boxes show a proficient save instead (the rolls they open mark proficient rows with the Dice panel's border, and the block's text stays unmarked): the whole box of that ability is outlined, name, score, modifier and save together, in the same thin rounded line in the text's color, taking no room, and the save's number is not bold. A screen reader hears that save as proficient.
  - A monster's proficient save is any save that is not its bare modifier, as the Dice panel reads it.
  - Skills show through the Skills line's bonuses, with no list of proficiencies, and the character sheet's Skills line doesn't say "(expertise)". Jack of All Trades keeps its wording and no mark.
  - In Wild Shape, the creature's block outlines its own saves, and "Rolls now" gives the numbers the character rolls with.
  - Layout: The border takes no room, so no line, row or grid changes for it. The sticky result is the one exception: its label holds its frame inside, so its words sit 4 px in and its "…" comes a little sooner, in the same row.
- Every token has a light stat card: HP, AC, Speeds (Walk, Fly, Swim, Climb, Burrow), Initiative bonus, Passive Perception, senses, size, creature type and notes. It is not a full character sheet. In Stats, Walk and any other speed that is set have a row each, and for whoever may change the speeds, the rest fold under "Other speeds" with Hovers.
- A player character can have a stat block: level, ability scores, saving throw and skill proficiencies with expertise, Jack of All Trades, Alert, a spellcasting ability, resistances, immunities and vulnerabilities, a critical range for Improved Critical, Evasion, and its weapons, spells and other rolls, with riders such as Sneak Attack or Hunter's Mark on an attack. Modifiers, saves, skills, Initiative, Passive Perception, spell save DC and spell attack follow the scores and the level. Type a total to keep a difference, such as a Cloak of Protection's.
- The DM and the character's players read and edit it. Only they get Add a stat block, Edit, Take a shape and End the shape, so a player lent a token of another character rolls for it but never changes its block. Its numbers stay theirs too: the lent token's player rolls its saves, checks, skills and Initiative as a d20 with a bonus they type, and its row's Roll in the tracker opens the Dice panel for that. Other players and the table display never see it.
- Fill it from pasted text, read as a stat block, or from D&D Beyond with a public character's share link or its JSON.
  - The import step names who failed. "D&D Beyond did not answer." is D&D Beyond's own failure or no answer in 15 seconds, "This server hit a problem." is this server's own, and "This device is signed out of the room." says to sign in again, which pasted JSON does not need. A 429 from the server's request limit reads "This server is getting too many requests. Try again in a moment, or paste the character's JSON." The import's hourly quotas and its "another import is running" refusal keep their own words. In Re-sync, a failure of D&D Beyond, a server failure and a request-limit 429 turn **Get it** into **Try again**. The first import keeps **Get it**.
  - It reads numbers, proficiencies, weapons, spells, class resources and the classes with their levels, never their text, and lists what to check before anything is saved.
  - Each class D&D Beyond sends becomes one of the character's classes, a Fighter or Rogue whose subclass casts spells ticked so. A class that is not in SRD 5.2.1 comes in as an Other class with its Hit Point Die, and the review names it and says it counts toward the level and the dice, never spell slots ("Artificer 3 (Other class, d8)"). Classes whose levels pass 20 are not read, and the review says so. The spell slots and dice spent there are not read, so a fill starts with every slot and die there.
  - Jack of All Trades comes in as its flag when the bard has reached the feature, whatever condition text D&D Beyond gives it, or when any other source gives it with no condition. Class modifiers of features not yet reached are ignored. When the classes are not read whole the flag stays as synced, and a re-sync that turns it on or off says so. Other half proficiencies, such as the Champion's Remarkable Athlete, are not read.
  - Re-sync from D&D Beyond, beside Edit, brings in what changed there since the last sync and keeps what you changed here, such as a Spellcasting ability or a renamed weapon. It lists each kept change with Overwrite, and Overwrite all, and Undo takes a re-sync back (for the DM it is also a step in Setup history).
  - It changes the maximum HP but never brings a character back or puts one down, and never changes the size. It is best effort, since D&D Beyond can change its format.
- A character with a stat block shows it in its token's panel and on its page, right under the name and quick numbers, its six abilities three across with their saves, each proficient save's ability box outlined, its saves in the action bar, and "Stat block" in its tracker row's options.
  - Its Initiative and Passive Perception come from the stat block.
  - Folded, its row says what it holds: "Level 5, PB +3" (or "Level not set"), or the shape it is in, such as "Wild Shape: Brown Bear", and never a count of known forms.
  - A character with none has the same fold, reading "None yet", and, opened, offering "Add a stat block" and "Take a shape".
  - Once the character has known forms, Take a shape reads "4 shapes" ("1 shape") on the fold's row and inside it, named "4 shapes, take a shape" to a screen reader.
- **Roll from a stat block**: where you may roll for its creature, tap one of a stat block's six ability boxes for its rolls: the check, the save, each of its skills, and Initiative under Dexterity, each with the bonus it rolls, a proficient one bordered as in the Dice panel.
  - Tap one to roll it. Hold one, right-click it, or press ContextMenu or Shift+F10 on it for Roll with Advantage, Roll with Disadvantage or Roll secretly, and Escape or Back goes back to the list. A DM's roll for a monster is secret already, so its choices are Advantage and Disadvantage only. A small mark in a box's corner shows it opens.
  - The result shows at the top of the panel, in the Dice panel's result line under the panel's title, with "with Advantage", "with Disadvantage" or "secret" where a choice added one and the line has room. Where the line is short, those words go first, then the dice, and then the roll's name ends in "…", so the total, the name and a verdict such as "Natural 20, Pass" stay.
  - It has no Again and is not a button. It stays, folded block and all, until the panel closes or shows another creature. Later rolls replace it in place.
  - The dice fly from the box into a tray under that line and land on the total 1 s after the answer, as in the Dice panel: any tap or key in the panel shows the result at once, and selecting another token, closing the panel or hiding it mid-throw shows the roll in a toast instead, unless the Dice panel beside it still shows the roll.
  - A screen reader hears the roll once, at the answer, and neither that toast nor the Dice panel's line says it again. Folding the stat block mid-throw shows the result in the line, which stays.
  - Reduced motion draws the dice already landed, and Low power, the Roll animation switch off or no WebGL show the total at once with no dice.
  - An answer to a request names its roll on the line and to a screen reader, as the Dice panel's newest roll does. A roll answers a request that asks for it, writes Initiative into the tracker, and for the DM asks a player's creature while its Ask switch is on. It uses none of the Dice panel's Next roll choices.
  - In Wild Shape the boxes show the creature's block and roll the numbers under "Rolls now". The Skills line, the Initiative line and weapons stay text, and so does a block with no creature behind it, as in the Monsters panel.
  - Layout: The line goes in without moving anything: the panel scrolls by the line's height as it appears, so the box you tapped stays where it was. Its row keeps one height: words such as "This may have happened. Check the log." take at most two lines and end in "…".
- Take a shape on a character's own token: an SRD creature as Wild Shape, where the druid keeps Intelligence, Wisdom, Charisma and proficiencies and each save and skill takes the higher of the two, or as Polymorph, with all of the creature's numbers.
  - A character with no stat block takes all of the creature's numbers in Wild Shape too, and the shape's words point at adding one.
  - The token takes the creature's AC and Speeds, and HP stays the character's.
  - The picker's Druid level (Any, then 2 to 20) keeps only the forms a Druid of that level may take: up to CR 1/4 at levels 2 and 3, CR 1/2 at 4 to 7 and CR 1 from 8, and no Fly Speed before 8.
  - Each device remembers the level or Any last picked for each character. Until one is picked there, it starts at the character's level once the character has known forms and is level 2 or more, and at Any otherwise.
  - Choosing a level turns Beasts only on, a line under the controls states the limit, and the list runs from the highest CR down.
  - One checkbox, on by default, gives the 2024 Temporary HP, the Druid level for Wild Shape and the creature's HP for Polymorph, only where they are more than the character holds. That Druid level is the one picked in Take a shape, or the character's level while none is picked or Any is.
  - End the shape to go back: the character's AC and Speeds return, and what is left of Polymorph's Temporary HP goes, unless Temporary HP from another source replaced them.
- A Druid's known forms: up to 8 Beast forms the character knows for Wild Shape.
  - "Choose known forms" in Take a shape (then "Change") opens a step with the same search, Beasts only and Druid level, where one tap adds or takes out a form, and the known ones stay listed first whatever the filters.
  - A form the server refuses says why above the list, and the list scrolls to the words if they were out of view, so a refused tap never looks like nothing happened.
  - They come first in Take a shape, where one tap takes the form as Wild Shape with its Temporary HP, or changes to it in Wild Shape.
  - The Stat block group draws no list of them: the Take a shape button on its row reads the count ("4 shapes", "1 shape") and stays in Wild Shape, so a druid in Wild Shape changes form, or opens Change ("Choose known forms" with none), without ending the shape.
  - In Wild Shape the form the druid is in shows pressed and unavailable, and while shaped the picker offers only Wild Shape. Polymorph or another shape hides the button until End the shape.
  - With a Druid level picked, the count reads against the Beast Shapes table (4 forms at level 2, 6 at 4, 8 at 8), and a form over the level's CR or with a Fly Speed before level 8 is marked but still taken. The rule is shown, never enforced, and replacing a form after a Long Rest is left to the table.
  - The DM and the character's players see the list, and no one else. Choosing known forms is a sheet change, so the DM takes it back in Setup history.
- The DM sees every character's page. A player sees and edits their own character's page. Other players see only the name, conditions and whatever HP the DM allows.
- Player characters belong to the room, so their HP and conditions follow their tokens to every scene. Monster tokens are independent copies.
- "Players see the party's HP" shows every player the exact HP of the other player characters. Off, they see only Healthy, Bloodied or Dying.
- The Characters panel lists the party.
  - With "Players can create their own characters" on, each player can make up to 3 and place their tokens on the players' scene. New rooms start with it on. A room made earlier keeps its own setting, and one stored before the setting existed reads it as off. The DM can still edit, take over or delete the characters players make.
  - A character's row opens its page, named in the panel's header with Back to Characters: its picture, name, level and size and quick numbers, Place a token (or a player's Place my token), then its stat block, then Combat (Hit Points, conditions, Uses, Reaction used while it is in the fight, and rests) and Companions (the list, Add a companion and Stat blocks) open, then Notes, Image, Stats and, for the DM, Players folded, each as this device left it, and Delete at the foot.
  - A player who plays one character opens straight onto its page, until they go back to the list, which then stays until they leave the room or reload the page.
  - New character, Add a companion and a character's stat blocks open as pages too, with Back in the header. The two forms have Cancel at their foot, and a form with something typed in asks "Discard changes?" before Back or Cancel throws it away.
- A player can delete a character only they play, whoever made it and whether or not players can create characters, at any time, mid-fight included.
  - Every token of it on every map, its companions and its place in the fight go with it, as when the DM deletes it.
  - It cannot be undone, so the page says first what goes, counting only what the player can see and naming the rest in general words, and Delete asks for a second tap. A screen reader hears the same as Delete's description.
  - The DM's log says who deleted what, such as "Pat deleted Bree, with 2 tokens and its place in the fight."
  - A character the player shares with someone else stays the DM's to delete, and its page says so.
- **Class resources**: a character's counted features, such as Rage, Channel Divinity or Lay on Hands, at most 12.
  - Add picks them by class and class level from the 29 SRD 5.2.1 presets, with their counts filled (Natural Recovery is two, its free spell and its spell slots, each back on a Long Rest of its own), a subclass's left unticked, and a count from a modifier read from the stat block or typed, or takes one of your own, with a count or an amount and the rest that brings it back.
  - They are listed in Uses, in the Combat group of the character's page and its tokens' panels, where each also has Edit (its pencil) and "Add a class resource" follows them, and used and restored there, on the turn card, in the tracker row's Uses and in the action bar's Uses, a pool such as Lay on Hands by an amount you type.
  - A counted resource whose most is 6 or fewer shows its count as the monster rows' pips, at the right end of its name's line, filled for each use left. A larger one, and a pool spent by an amount at any size, such as Lay on Hands, Focus Points or Sorcery Points, shows its words ("25 of 25") at the same place, the right end of its name's line, where pips would stand.
  - When the character's level rises, Uses asks once per class to update the counts, and Edit and Remove change one.
  - Re-sync from D&D Beyond, and the stat block's D&D Beyond import, bring in the class's, species' and feats' limited uses with their counts and rests. A resource added this way takes the uses spent there. For one you already have, the count spent here stays unless you tick D&D Beyond's in the review. Items' charges and spells stay out.
  - The resource name field fits the sheet even on a narrow phone at a larger interface size. Only the DM and the character's players see them.
  - Layout: Like pips, the words drop as one part to the right end of the next line when the line is too narrow, and never break inside the count.
- **Classes**: a character's classes and class levels, at most 12, each SRD class once, adding up to level 20 at most. Uses ends with "Classes: Wizard 5, Cleric 1" and its pencil, Edit classes, or with "Add your classes" for a character with none, for the DM and the character's players.
  - The Classes sheet has a row per class with its level and Remove, and Add a class. An Other class, for one that is not in SRD 5.2.1, takes a Hit Point Die and counts toward the level and the dice, never spell slots. A Fighter or Rogue has "Its subclass casts spells", from class level 3.
  - Under the rows it previews what they give ("Spell slots: 4, 2. Pact Magic: 2 at level 3. Hit Point Dice: 5 d10 and 5 d8." for a Paladin 5 and Warlock 5) and the level they add up to. Save sets the character's level to that sum, and a Save that lowers the level asks for a second tap ("Lower to level 3 and save"). Saving with no classes removes them and every spent slot and die, and keeps the level.
  - A level that differs later, raised in Stats or by a re-sync, shows "Your classes add up to level 5, and your level is 6." at the head of Uses, with Edit classes.
  - With classes, a class resource asks to update when its own class's level rises ("Your Barbarian level is now 6. Update Barbarian resources?"), and Add a class resource starts at the first SRD class among them, at its level.
  - The sheet starts from the classes, else from the class resources' classes at the highest level each was read at.
- **Spell slots**: counted from the classes by SRD 5.2.1's tables, each full caster's, the Paladin's and Ranger's, the Warlock's Pact Magic and the Multiclass Spellcaster table, with one caster class on its own table.
  - A Fighter or Rogue whose subclass casts spells counts from class level 3 by the one-third caster tables of the 2024 Player's Handbook (Eldritch Knight, Arcane Trickster), which are not in SRD 5.2.1, and adds a third of its levels, rounded down, to a multiclass caster level.
  - Each slot level is a row after the class resources in Uses, the tracker row's Uses and the token window's Uses ("Level 3 spell slots", its pips, "Back on a Long Rest"), with Use and Restore, and Pact Magic is one more ("Pact Magic, level 3", "Back on a Short or Long Rest").
  - On the turn card, and in the action bar's Uses drawer on a phone held upright, the slots fold to one "Spell slots" row reading "Left by level: 4, 3, 2", whose **Use a slot…** opens a button per level ("Level 3, 2 left"). The drawer adds **Restore a slot…**. Pact Magic keeps its own row. A caster with nothing else to use still gets Uses and a turn card.
  - Restore gives one back, for Arcane Recovery, Natural Recovery, Font of Magic or Magical Cunning after the feature is spent in its own row. A refused tap says why under the rows ("No level 3 spell slots left."). The DM sees and spends every character's.
  - The DM's uses are steps on the toolbar Undo, and a player corrects with Restore.
  - The Dice panel's spell rolls spend no slot. A sent ask for saves offers one (see Roll options).
  - Only the DM and the character's players see the classes, the slots and their log lines ("Bree used a level 3 spell slot (2 of 3 left).").
- **Hit Point Dice**: one per class level, by each class's die, an Other class's by its own, dice of one size pooled. Rest shows "Hit Point Dice: 3 of 5 d10, 1 of 1 d8" under the rest choice.
  - With classes, the Short Rest card has a row per die size, largest first, with **Roll d10 + 2**, which rolls one die plus the Constitution modifier on the server and heals by it at once, at least 1 HP ("Rolled 7 + 2: 9 HP back."), **Type a roll…**, which spends one die for HP typed from a roll made at the table, and **Restore**.
  - The modifier is the one the Dice panel rolls with: the stat block's, or in Wild Shape the beast's. With no stat block and no shape, a "Constitution modifier" field stands above the rows, which this device keeps for the character. Empty, it counts as +0, and anything but a modifier from -5 to 10 holds Roll with "Type a Constitution modifier from -5 to 10."
  - One die goes at a time: while a roll, a typed roll or a Restore waits for its answer, every row's buttons are busy.
  - Roll and Type a roll… are off at full HP ("Thorn's HP is full.") and with none of that die left. Cancel after a roll keeps the HP and the dice spent.
  - The roll's line reaches the DM and the character's players only and has no Again ("Kim rolled for Bree, Hit Point Die (d10): 1d10+2 (7) = 9."). The heal is an ordinary HP line, which others read as they read any heal.
  - Without classes the card keeps the typed "HP regained" field. Its note points to the classes in Uses only for the DM and the character's players, never a player lent only its token.
- A new class starts with every slot and die there. A player lent only a character's token spends none of its slots, dice or class resources.
- Short Rest and Long Rest follow the SRD.
  - A Short Rest adds the HP the player rolled on Hit Point Dice, or with classes the dice rolled on its card, restores one use of each class resource that returns one at a time, such as Rage, all of each that returns on a Short Rest, every Pact Magic slot, and the abilities a Short Rest restores.
  - A Long Rest restores all HP, ends Temporary HP, removes one Exhaustion level, and restores legendary uses, spent abilities, every class resource, every spell slot and Pact Magic slot, and every Hit Point Die.
  - A chosen rest names what it restores ("A Long Rest also restores Rage, 3 spell slots and 2 Hit Point Dice."). The DM can rest the whole party at once, and the rest's card names each kind any of the party has spent that it also restores ("It also restores every class resource and spell slot.").
- With a clock running, a Long Rest stamps the character with the in-game time it ended, for the DM only, and the DM's Long Rest cards give the earliest next start. Long Rest for the party has a checkbox, Move the clock on 8 hours, ticked each time (see Date and time).
- The Monsters panel (DM) holds all 330 SRD 5.2.1 stat blocks. Search, then drop one on the map with average HP (or a typed number), AC, Speed, size, Initiative and senses. Its place card offers In its lair for a monster whose stat block has a lair (lair counts, lair XP or lair actions).
- Filters like D&D Beyond's: challenge rating, creature type, legendary, has a lair (lair counts, lair XP or lair actions), size, condition and damage immunities, resistances, vulnerabilities, movement, senses and alignment. Or type it in the search: "cr 5", "cr 1-5", "cr 1/2-3", "cr 10-".
- Custom monsters: the DM enters a full stat block from a book the group owns, or uses "Paste a stat block" to read pasted text into the editor. They stay in that room only.
  - "Open a stat block file" reads a `.statblock.json` file into the editor and fills every field, for the DM to check before Save.
  - On a saved monster the button reads "Open a file and replace every field".
  - The file is read on the device, and the token image already chosen stays.
  - On a computer a stat block file can also be dropped on the open editor.
  - A file the app cannot read leaves the fields as they were and says why.
  - It refuses a file over 64 KiB, a file that is not a stat block file, one in a newer format, and one for another game.
- Full stat blocks on tokens: a monster or NPC token's panel has its stat block right under its name for the DM, with its abilities three across as a character's are, saves, skills, senses, languages, CR, traits, actions, Bonus Actions, Reactions and Legendary Actions, and folds. "Stat block" in the token's action bar or a tracker row's options opens it. Edit opens a room monster in the editor, and an SRD monster offers "Copy to this room's monsters and edit". "Attach a stat block" links a token that has none, and Detach unlinks it.
- A player whose token is an SRD monster, such as a druid's Wild Shape, can read its SRD block, and a companion's players read its block. A room monster's block never reaches players, a companion's included.

## DM tools

- "View as a player" shows the scene as a chosen player can see it, only what they may see, whichever scene the DM is on.
  - It shows "Loading what Ana sees…" until it arrives, also through a wait the server asks for after many loads in a minute, or "Could not load what Ana sees." with Try again, which opens it again, when it cannot load.
  - Besides the DM panel's picker, which reaches a player with no token on the scene, a token a player owns, directly, through its character or as a character's companion, offers it to the DM in its action bar, beside Stat block and Details, and in a row of its own under its token panel's header, after the quick numbers, where a character's page has Place a token, as "View as Ana" with an eye in a frame, or "View as a player" with a list of its owners when several players own it.
  - A player's name too long for its button, up to 80 letters with no space, wraps inside it.
  - In the token panel's Owners group the same eye stands beside each player. Monsters and NPCs no player owns have none, players never see these, only one preview opens at a time, and Exit puts focus back on the button that opened it.
  - Layout: The list of owners opens on the side of the button with more room and stands over the map's notices. Attach and View as each keep their open list above the notices when the other control appears or disappears.
- "Follow me" makes players' maps follow the DM's as they pan and zoom. "Bring everyone here" moves them once. A ping with "Look here" on moves every player's view to that spot.
- "Black out players' screens" for a break or a reveal. Players see only a black screen that says "The DM has paused the game." Meanwhile their devices receive nothing from the game but the X-card. When the game resumes, each player's selected token, its action bar and any HP typed into it and not applied come back as they were.
- **The DM menu**: the DM chip in the top bar opens it, named "DM options", on a computer and a phone alike. The side panel keeps its tab while it works.
  - **Handouts**: "Hide <title>" for each handout showing ("Showing"), then "Show <title>" for this device's last three showings that are not showing now, each with its audience ("to everyone", "to Pat"), then "Show a handout…".
  - A handout shown again goes to the same players it went to, less any who have left the room. One with no one left, or whose image or document was deleted, is not offered, and nothing ever widens an audience.
  - **Show a handout…** opens the same form as the DM panel's Handouts in a dialog, with "From starter packs" under the tiles. A library image comes with the title this device last showed it with, under "This device keeps the title for the next time you show this image."
  - **Players' screens**: "Black out players' screens", "Follow me", then "Bring everyone here", or "Move players here" with "on <scene>" while you look at a scene the players are not on. Follow me stays on another scene, with "only on <scene>", and says it moves nobody there.
  - **Map phase** lists the scene's phases when it has two or more, the showing one checked. **Preview** has "View as <player>" for each player.
  - **Time** and **Now playing** appear in it while their chips are off the bar.
  - A move that warns (fog off, or no party creature that can see) asks first. The item becomes "Move players anyway" or "Show players anyway" with the warning under it, and Cancel puts it back.
  - While the server answers, the item reads "Moving players…" and refuses a second press.
    - A refusal shows in place as "Players not moved." with its reason, and as a toast if the menu has closed.
    - A scene deleted meanwhile says "That scene was deleted."
    - The same words come when the server's answer is lost, as when the room reconnects or a co-DM deletes the scene you look at: a move that did not happen says "Players not moved." with "That scene was deleted." or "They are on <scene>."
- **Players see black** opens the Blackout menu: "End the blackout" ("Players see the map again."), and while you look at a scene the players are not on, "Show players <scene>" ("Moves the players here and ends the blackout in one step.").
  - The reveal is one Undo step. If a co-DM moved the players between its move and its end, the blackout stays on and Undo is refused with "it was changed since".
  - If the move is refused or the players move elsewhere first, the blackout stays on and the menu says "Not shown: the players are on another scene now. The blackout stays on."
  - While the end of the blackout is on its way, Players see black stays on the bar.
- **Undo and Redo, in two histories** ([design](docs/design/design-v1-undo-scope.md)). The DM's changes split by what they do, and each history has its own Undo and Redo, each saying what it took back. A restart of the server clears both, and each keeps 50 steps in each direction, shared by that DM's devices.
  - **Play** is the top bar's **Undo** and **Redo**, with Builder's and Draw's own, and Ctrl+Z and Ctrl+Shift+Z.
    - It takes back what happens at the table and direct edits of the board: damage, healing, death saves, rests, conditions, turns and the fight, moves, facing, size and carrying, taking or ending a shape, doors, fog, drawings, areas, everything the builder paints, placing or removing a token (a saved encounter dropped on the map too), a group save's whole Apply, handouts and secrets shown, switching a scene's prepared phase, moving or setting the clock, and the live controls (moving the table, Follow me and blackout).
    - Disarming or finding a trap is Play, and so is a trap going off.
    - A button's tooltip names its next step, "Undo your last play or board change: moving Goblin 2", and a success says "Undid moving Goblin 2." or "Redid moving Goblin 2."
    - Showing or hiding creatures reads "showing Hobgoblin Captain" or "hiding 3 tokens", as stairs read "showing the stairs".
    - An empty Play history never falls back to Setup, and starting a fight does not change which history a change belongs to.
  - **Setup history** is in the Menu, for the DM only.
    - It takes back saved definitions and configuration: stat blocks and character sheets (known forms, resources and level too), companion stat blocks, library monsters, saved encounters, a scene's settings, map, grid and sight, room settings, journal pages and pins, the handout library, and a trap's name, area and rig, the clock's start, stop, calendar and sharing switch, and creating or deleting any of them.
    - Its sheet shows the next step beside **Undo setup**, then the next redo beside **Redo setup**.
    - After a DM saves in one of these editors the app says "Saved. Undo in Setup history." and a success says "Undid setup: changing Bree's stat block." or "Redid setup: changing Bree's stat block."
    - Each history sheet shows only the result of its own last Undo or Redo. It is not a backup or a list of past versions, and a server restart clears it.
  - **The boundary has two exceptions.** Painting a floor or erasing a wall is Play, though a map is configuration, so a stray stroke is undone at once. The HP section's **Set maximum HP** is Play too, for Aid and Life Drain, while a maximum HP saved inside a character sheet or a stat block is Setup.
    - A change that mixes the two, such as a patch to a token that renames it and moves it, or a grid found with its new shape, is one Setup step whole.
    - Moving a token back restores only its place, facing and size, so an AC or a name fixed since stays fixed.
  - **A recorded change clears only its own history's Redo.** A move leaves Setup's Redo alone, and a Setup save leaves Play's. A change that records no step, such as chat, a roll, a member's name or color, a player's sheet save or one that changed nothing, clears neither. A roll, a chat line and Dismiss, Withdraw or Close the ask stay final.
  - **A step that cannot be taken stays when this DM's own step in the other history is in the way, in both directions.**
    - The sentence names the step to take first: "Undo the play step first: damaging Bree.", "Undo the setup step first: changing Goblin 2's AC." or "Redo the setup step first: changing Bree's stat block.", and when it is buried, "Undo the play steps through damaging Bree first."
    - The step offers **Review step**, which opens that history's sheet (Setup history, or "Play history" for a Play step) with **Retry** and **Discard this step**.
    - Discard asks "Discard this undo step? The game stays as it is.", removes only that step and says "Discarded this step. The game stays as it is."
    - Anything else changed it (a co-DM, a player's answer, an unrecorded change) and the step is dropped with the changed-since reason, except a DM's step that stairs or a new floor in a removed floor's place refuse, which stays (see Several floors).
    - A refusal for read-only, quota, replay or rate reasons changes neither history and offers no Discard.
  - **Each press takes the step it showed.** "Play history changed. Check the next change." or "Setup history changed. Check the next change." means another device or DM replaced it, and nothing was taken. A press waits with "Loading undo history…" until the app knows the next step, and the sheet says "Connect to use history." offline. A second tap in one double-click sequence and a held key never take the following step. A page that has not reloaded since the update gets "Reload to use Undo".
  - **Each result is announced once.** The device whose own Undo or Redo wrote a correction says only "Undid moving Goblin 2." and not also "The DM undid moving Goblin 2." Other devices and co-DMs hear the DM's line. A change too large to keep as a step tells only the DM who made it "This change is too large to undo." and never "Saved. Undo in Setup history."
  - **Forgotten memory does not come back.** An Undo or Redo of either history that would make a player's map forget ground asks first ("Players' remembered map here will be forgotten. Go ahead?", with Forget and undo or Forget and redo, and Cancel), and Cancel or a stale answer keeps the step. Neither history restores what a player already saw, read or forgot.
  - **Players are told what changed for them.** A DM's Undo or Redo writes at most one line to the Log of each player it affected, only for gameplay state they may see (HP, death saves, conditions, shapes, uses, an ability, save or skill, a defense, level, known forms, resources, a companion's stat block) or their own token's place: "The DM undid a play change." or "The DM undid a setup change to Bree."
    - It never carries the DM's own words, a hidden target or a number, a wall, fog, drawing or another token's place sends none, and the DM's Log keeps the exact label.
    - A correction too large for one 8 KiB Log line keeps, in each player's own copy, only the permission checks that fit. If every check kept in a player's copy stops allowing that player to read it, that copy disappears from their Log, even where a check left out would still allow it. Other players' copies are not affected. The DM's own line stays.
  - **Re-sync** stays whole: the DM's re-sync and the dialog's **Undo the re-sync** are Setup, and **Undo setup** after the dialog's Undo puts the sync back, which the top bar's Undo never does. A player's re-sync keeps only the dialog's Undo.
  - **HP Log**: the Undo on an HP line in the Log or the tracker's HP changes takes back that one change, whoever made it, while the creature is still as that change left it. It works when a whole Undo is stale, creates no Redo and no second notice, and does not reverse a condition or another target of the same hit or erase a damage type's note.
  - **An undone group save opens again** (DM, [design](docs/design/design-v1-undo-scope.md) section 5). Only a whole Undo of its Apply does it, from the top bar, Ctrl+Z or the same DM's other device.
    - The page comes back with the rows, results, DC, marks and damage it had just before Apply, says "Outcome undone. Change the DC, roll again, or apply again." and rolls or sends nothing on its own. A new DC judges the kept totals again and leaves the DM's own marks.
    - **Roll saves again**, a row's **Roll again** or **Ask again** (passed rows too) and the damage's **Roll again** roll fresh dice or send a fresh request, "Fireball: save again", and the first results stay in the Log with their DC.
    - **Start over** (it asks first) is for a different test, targets or source: the page keeps the creatures its Apply named, so a token that now stands for another creature is left out. Apply again makes a new Apply with its own Undo, which reopens that version.
    - **Partial corrections leave it locked.** Taking back one HP line from the Log, a refused whole Undo or setting HP back by hand never reopens the page. Correct what is left yourself, or start a new group save.
    - **An Apply that changes no HP still counts.** When 2 fire, halved on a pass and resisted, comes to 0, the button keeps its words "Nothing to apply", yet pressing it applies the save: it writes the HP line, records one Undo step and can be reopened like any other. Undo and Redo of it change no creature and tell players nothing.
    - **Redo locks it again** on the choices it applied: "Outcome restored. Undo it before changing this save." Edits made while it was open, or while its status was being checked, are kept apart, and after the next Undo **Resume your edits** brings them back. Once a server restart has cleared Undo, or nothing is left to undo, the page says "Applied. Start a new group save to change it." instead.
    - **Ask again replaces the old request in one step.** If the player answered that request in the meantime, nothing changes: "Not saved. The roll request changed. Check its answers and ask again.", and the page shows the new answer, on a request another Undo brought back too. The page's own asks and closes record no Undo step and leave both Redos alone. An Apply from a recharge ability spends it in the same step, and Undo gives back only a use that Apply spent.
    - **The page lives on the device that applied it**, through a reload, and "This save can reopen here until this tab closes." says when the browser cannot keep it.
      - Another device sees the HP and any ask or trap card come back, but never invents the page.
      - The server tracks each Apply's state for up to 24 hours, at most 200 per room and 100 KiB, dropping the oldest first.
      - Past that, or with the page's choices lost, Undo can still take the HP back, but the page says "This save's outcome cannot be checked. Start a new group save to continue." and stays locked, even before the server tidies the record away.
      - An Apply this device lost before the server answered, as a reload in between can, says the same and offers **Start over** and **Discard**. A server restart clears Undo history but keeps those states.
      - A device whose clock runs ahead takes the server's time for a new save's record once it has heard from the server, and until then a first Apply more than five minutes ahead says "This device's clock is ahead of the server's. Correct it and apply again."
- **Docs page**: the app lists every written doc at /docs, each with its title and a line on what it covers, for anyone, signed in or not. Home has a quiet "Docs" button after its cards, and the DM guide has an "All docs" button beside Home. For now the list holds the DM guide.
- **DM guide**: the app serves the [DM guide](docs/dm-guide.md) at /docs/dm-guide, for anyone, signed in or not, laid out like a printed guide.
  - Its contents shows Start here cards for the opening sections and a card per numbered part with its numbered sections, and each part opens like a chapter.
  - Procedures read as numbered steps, keys as keycaps, tips and notes as callouts, and screenshots as framed figures with captions.
  - On a wide screen an outline beside the text marks the section you're reading, and on a phone the Contents button opens the same outline as a sheet.
  - A link such as /docs/dm-guide#areas opens on that section. Menu, DM guide opens it in a new tab for the DM and the players.
  - For the DM, the panels it covers (Token, Initiative, Dice, Areas, DM, Scenes, Sound, Time, Monsters, Encounters, Characters and Outliner) end in a small Guide link to their section, and the empty Token and Initiative panels link to its quick start.
- The DM panel leads with Handouts, then Players' screens (Follow me, Bring everyone here and Black out), then Preview (View as a player and Party sight), then the player link and the table display.
  - Its sections fold. Handouts and Players' screens start open, and Preview, Player link and Table display start folded on a phone and open from 900 px up. Folded, each says what it holds ("2 showing", "Players on Crypt · Follow me off", "1 display"), and this device remembers each.
  - Join requests stays first and never folds.
  - A PDF upload that waits on the DM opens Handouts until the panel closes, and badges it while folded.
- **Outliner**: a panel listing everything on the scene in view, in groups that fold: Creatures and objects, Map (stamps, labels, pins and lights), Areas, Drawings, Doors, and Traps, and on a scene with floors Other floors.
  - Each row says what players get, such as Hidden, Under fog, Out of the party's sight, DM only, or a secret door hidden or found.
  - The search filters as you type.
  - A tap frames the item on the map and picks it: a token opens its action bar, a label or pin its pane, an area the Area tool, a stamp or light the builder in its mode, and a trap its pane with the Trap tool. A drawing, door or window flashes.
  - **Other floors**, last, lists each creature and object on another floor of the scene that this device holds, one row each with the floor's name as its detail, lowest floor first and then by name. The search finds a row by that name. The group and its chip show only on a scene of more than one floor.
  - A DM-hidden creature is marked Hidden. These rows carry no fog or party-sight marks.
  - A press shows that floor, selects the creature, opens its action bar and frames it, and on a phone the sheet closes first.
  - A companion whose character stands on another floor of the same scene no longer reads "Away from Bree".
    - Layout: an Other floors row is 56 px tall.
- **Party bar**: each player character's portrait, HP with Temporary HP and a bar, AC on the same shield as the tokens', hidden while dead as theirs is, Passive Perception as "PP 13", and up to three conditions. Dying, Stable or Dead replace the HP bar.
  - On a phone it is the Party panel.
  - A long name ends in "…" and its HP stays in view.
  - A tap jumps to that character's token and opens its action bar, and a character with no token on the scene in view reads "Not on this scene" and draws off, its HP and AC still shown.
  - On a scene of several floors, a character on another floor of it reads "On Upper floor" instead, and a tap shows that floor.
  - On a wide screen it sits above the side panel's tabs, hides with the panel, and draws with the panel once the room has loaded, so the panel never moves down under it.
  - It folds to one line: the names and HP, which scroll sideways when they don't all fit (with a mouse the wheel scrolls them, and Tab reaches each one), and Ask, short for Ask the party.

## Date and time ([design](docs/design/design-v1-calendar.md))

- **Time** and **Sound** are panels of their own under Run the table, in this order: DM, Scenes, Sound, Time.
  - Sound comes first so it stays among the side panel's tabs at 640 px, with Time in More.
  - Players get Time while the DM shares the clock and Sound while something plays that they hear, and one left open stays listed until they close it, saying "The DM isn't sharing the date and time now." or "Nothing is playing.".
  - An older stored or reopened Ambiance opens Sound, and Time over Sound, or Sound over Time, opens as it was.
- **Time** is the panel for the in-game date and time.
  - Everyone sees it, with the part of the day (Dawn, Morning, Afternoon, Dusk or Night), while the DM shares it.
  - The clock is off until the DM starts it, and it never runs on its own: it moves when the DM moves it, when the party takes a Long Rest with the clock box ticked, and when a fight ends.
  - Time's step buttons, 10 minutes, 1 hour, 8 hours, To dawn and Other amount…, are one size.
  - After you start the clock, focus moves to the new date and the panel scrolls to show it.
- **Start the clock**: the DM picks a calendar, the date it is now and whether players see it, then presses Start the clock. Nothing is sent before that, so a hidden clock never reaches a player, its start line included.
- The DM starts the clock from Time (Day count or their own Months calendar), moves it on 10 minutes, 1 hour, 8 hours, to dawn or any amount (Other amount, in minutes, hours or days, up to 100 years), sets the date and time, and chooses whether players see it.
  - There is no negative step: **Set the date and time** sets it back.
  - Set sends nothing unless the DM changed a field, and a date changed alone keeps the clock's seconds, such as a fight's.
  - A month moved elsewhere while Set is open stays picked, and one removed or renamed while Set is open reads "Pick a month", which Set says under the field.
  - Today in the Calendar dialog keeps its month by its row in the list, so renaming the month leaves it picked and removing the row clears it.
  - Cancel or Escape with changes asks "Discard changes?", and a screen reader hears "Throw away your changes?".
  - A step that would take the clock past about 317,000 years is refused with "The clock can't go that far."
- **Dawn and dusk**: the DM's Time panel has a row after Calendar… that reads "6:00 AM and 6:00 PM", with **Change**. Change opens a Dawn and a Dusk time field in place, with Save and Cancel.
  - Dawn can start from 12:00 AM to 11:00 AM ("Pick a dawn from 12:00 AM to 11:00 AM.") and dusk from 12:00 PM to 11:00 PM ("Pick a dusk from 12:00 PM to 11:00 PM."), in whole minutes. Each lasts an hour.
  - They set the part of the day (Dawn the hour from dawn, Morning until noon, Afternoon until dusk, Dusk the hour from dusk and Night until dawn), the next dawn To dawn moves to, which its name says ("Move the clock on to dawn, 5:30 AM"), and the light of scenes on Time of day.
  - A new clock starts with 6:00 AM and 6:00 PM, and players read the part of the day through the same times while they share the clock.
  - Saving is a Setup step, "changing dawn and dusk", and writes no Log line. Saving what is already set sends nothing.
  - Change puts focus in Dawn, Enter saves, Escape closes the row, and Save and Cancel give focus back to Change.
  - Layout: Dawn and Dusk stand side by side from 360 px of content and stack below it.
- **Calendars**: **Day count** reads "Day 4" and on.
  - **Months** has up to 24 named months of 1 to 400 days (a year of at most 1,000 days), an optional week of up to 14 named days and words after the year, such as an era's initials. It reads "Tuesday, Deepwinter 3, 1204 AF", and a 1-day month, such as a festival day, reads by its name alone.
  - The app ships no calendar. There are no leap days.
  - Day count names days from 1 ("Pick a day from 1.").
  - Changing the calendar writes no line unless the date changes. The Calendar dialog's Today fields read the clock's moment through the new calendar, and Save moves the clock only when the DM edited Today or changed the kind. Changing the kind starts Today again from the first day.
  - A calendar picked before the clock starts is kept as a draft on the start form, and saving it again keeps the date chosen there.
- **Stop the clock** takes a second tap. It removes the date and time for everyone, and Undo setup in Setup history brings them back. A new clock forgets every Long Rest stamp of the old one.
- A chip in the top bar shows the date and time ("Day 4, 6:00 AM") from 900 px up. Tap it to open Time. It leaves early when the bar runs out of room, right after Search goes to its icon and, in a fight, the turn chip's next faces drop to three, and comes back when the window widens or the date gets shorter.
- **The clock chip opens its steps** for the DM, from 900 px up: the date line, "10 minutes", "1 hour", "8 hours", "To dawn" and "Open Time". It stays open for another step, and the side panel keeps its tab. A player's clock chip still opens Time. On a phone, the DM menu's Time item opens the same steps as a sheet.
- **The Log**: each change writes a line, such as "8 hours pass. It is now Day 4, 6:00 AM.", "8 hours pass in a Long Rest. It is now Day 4, 6:00 AM.", "The DM starts the clock: Day 1, 8:00 AM." or "The DM sets the date and time: Tuesday, Deepwinter 3, 1204 AF, 6:00 AM." Each line keeps the date as it read then, so renaming a month later changes no old line. A fight's seconds, a calendar save that kept the date, the sharing switch and Stop write no line.
- **Undo and Redo**: a step is a Play step, and Set too. Starting, stopping, the calendar and the sharing switch are Setup. The DM's Undo or Redo of a clock change writes a line, such as "The DM undid a clock change. It is now Day 3, 10:00 PM." Undoing the end of a fight writes none, and so does undoing a change that left the clock's own time alone, such as a round's Next or a month's new name.
- If the DM changes the calendar and then moves the clock, Undo setup refuses to take the calendar back ("Undo the play step first"), since one guard covers the whole clock. Undoing the step first lets it, or the DM opens Calendar and changes it back by hand. The other way round, a calendar save keeps an earlier step from being undone, and Set puts the time right.
- **Fights**: a fight adds 6 seconds a round to the clock when it ends, the round it ended in counted whole.
  - While it runs, the panel, the chip and every line read the time with the rounds so far added, so a minute shows after 10 rounds.
  - A fight that never started (no Start, still round 1) adds nothing.
  - A clock started or set mid-fight reads the time the DM typed.
  - A fight that would take the clock past its limit stops it there and ends anyway.
- **Rests**: Long Rest for the party has a checkbox, Move the clock on 8 hours, ticked each time.
  - It moves the clock first, then rests everyone, and one Undo takes it all back while it stays one step (another change between its parts splits it). A Long Rest of one character never moves the clock.
  - Each character's last Long Rest is stamped with the in-game time it ended, which only the DM sees.
  - The DM's Long Rest cards, the party's and one character's, say when each character last finished one and the earliest next start the rules give, 16 hours later: "Bree finished a Long Rest at Day 4, 6:00 AM. The next can start from Day 4, 10:00 PM."
    - Characters with the same stamp share one sentence ("Bree and Thorn finished a Long Rest at Midwinter, 5:00 PM. The next can start from Thaw 1, 9:00 AM."), and a date drops its weekday and year when its year is the clock's current one.
  - The note shows until that start, or 8 hours past it for a rest that does not move the clock, which began about 8 hours before it was recorded. It is a note, never a block.
- **Players**: while the DM shares the clock, players get the Time panel (date, time and part of the day, nothing else), the chip from 900 px up, the lines in the Log and a toast for each clock change while neither the Log nor Time is on screen, except on the device that made it.
  - With **Players see the date and time** off, or no clock, players receive no date, time, clock lines or rest times, and Time is not listed for them. Lines they already got stay in their Log, after a reload too.
  - A player whose Time is open when sharing stops keeps it, reading "The DM isn't sharing the date and time now.", until they close it.
  - Behind a blackout players and the table display get no clock and no clock lines either, as with the fight, and get both back when it ends, with the fight's seconds counted.
  - A line written while shared reaches them then even if sharing went off in between.
- **Journal**: **Add the date**, beside Add a secret while a clock runs, adds a heading with the date and time, such as `### Day 4, 6:00 AM`.
- A clock and its stamps are carried by a room's export, its backup and its import.
- Effects that last a length of time are under Conditions and statuses (Durations), scene light that follows the clock is under Fog and vision (Time of day light), and the table display can show the date and time (see The table display).

## Journal and map pins

- The Journal panel holds pages in folders. The DM writes them, and picks who can read each one: DM only, Everyone, or one player.
- Pages use Markdown: bold, italic, headings, lists, numbered lists, quotes and https links.
- A page is made of blocks, and any block can be a secret. Players don't see a secret until the DM taps Reveal on it, and Hide takes it back. Revealed secrets read as ordinary text.
- **Add the date**, beside Add a secret while the room has a clock, adds a heading with the date and time (see Date and time).
- When a page a player can read is new or changes, the Journal button shows a dot and the page reads "New" or "Updated".
- **Map pins**: the Pin tool (DM) places a pin with a tap. Its pane sets a label, a linked page, a color and "DM only", and says who will see the pin. If the server refuses a change, the pane keeps it and says why. Tap a pin to open its pane, or drag it to move it. A page's "Pin to the map" places a pin linked to that page.
- Players see a pin only on their scene, out of the fog, and when they can read its linked page. Deleting a page makes its pins DM only.
- With the Select tool, a tap on a pin opens its page, or shows its label when it links none, until a few seconds pass or the next tap elsewhere on the map.
- A room holds up to 200 pages, and a scene up to 200 pins.

## Log, chat and handouts

- The Log holds chat and the important events: HP changes, conditions and turns. Turn-end area reminders and save-ends lines show before the next creature's turn line, including reminders only the DM sees.
- Whisper to the DM or to one player. Only the sender and the recipients see a whisper.
- While the Log is closed, its button counts new messages, and a whisper to you shows a short notice.
- The Log shows its newest lines, and Show older brings back the rest, a room brought in from a backup included, which keeps its log in the order it was played, the DM's lines and each player's among the rest.
  - The room keeps every line of its log for as long as the room exists. A room that lost its oldest lines to the old limit of 10,000 keeps what was left.
  - Each person's whispers, the lines only some players read, such as a roll's answer, and the DM's own notes keep a count of their own, so a whisper between others, or a line someone else's creature or only the DM gets, never pushes a line out of anyone else's Log.
  - A line written while the table is paused that no player could see stays the DM's when play resumes.
  - Older HP lines offer Undo while the room still keeps what is needed to take them back. An older page left open loses Undo as those records expire.
- Paging back, the Log holds at most 500 lines at once, so a phone stays quick.
  - Past that its newest lines give way, and **Show newer** and **Back to latest** under the list bring them back. A message sent from there goes back to the latest too.
  - A page the server is busy with for a moment is asked for again once before the Log says "Could not load older messages."
  - For players and View as a player, pausing or resuming clears loaded history and drops pages still on their way. The DM's own history stays.
- **Export** in the Log saves it as a Markdown file, one evening or all of it.
  - A gap of more than 4 hours starts a new evening. The newest 25 evenings show first, and **Older sessions** lists 25 more.
  - Everyone can export, and the file holds only what that person's Log shows.
  - On a phone or tablet that can share files, the made file offers **Save or share**, which opens the share sheet, beside **Download**: the share sheet needs that tap of its own.
  - A file over 8 MiB says "This file is large. Use Download to save it.", and **Download** saves it through the browser instead, which counts as another export.
  - Listing the evenings, each Older sessions and each export or download count toward 10 an hour per person.
- **Handouts** (DM panel): show an image to everyone or to chosen players as a popup.
  - It pops up for the players in the room when the DM shows it, or shows it again. A player who joins, or opens the room in a new tab, finds the handouts already showing in the Library instead.
  - A handout can also be a PDF: Upload a file in Show a handout takes an image or a PDF, and "From starter packs" there offers 200 openly licensed pictures to show: the Illustrated Bestiary's monsters, the portrait packs, and Historical art's people, creatures, places, items and documents, each copied into the room with its credit.
  - The DM chooses which pages, up to 100, and the DM's browser turns them into pages, showing its progress in the DM panel, and names the handout after the PDF's title or file name.
  - A PDF with a password or an XFA form is refused, and nothing inside a PDF runs.
  - Players scroll it like a PDF, page with the Previous page and Next page buttons or Page Up, Page Down, Space, Home and End, and zoom over the whole document, down to a whole page. Download saves a handout of several pages as a PDF.
  - A tap on a handout's picture under Showing now opens it for the DM as the players see it.
  - Players can zoom in with a pinch, a double tap, the wheel, the zoom buttons or the + and − keys. On a handout of several pages the wheel scrolls through them, and Ctrl with the wheel, or a trackpad's pinch, zooms. Zooming uses the whole popup.
  - On a tablet or a computer the popup starts as a card, and zooming in opens it to the whole window, at once with a button, a key or the wheel, or when a pinch ends.
    - A small pinch then settles with the whole picture fitted to the window.
    - Zoom out or Reset zoom, the turning arrow left of the zoom buttons, brings the card back, and Expand opens it to the window without zooming.
  - On a phone it fills the screen from the start.
  - Anyone shown a handout can download it with the popup's Download button, saved under the handout's title. On a phone that can share files, Download opens the share sheet instead, to save the image to Photos or Files or send it on.
  - A closed handout stays closed after a reload, and a reload of the same tab brings back the one that was open. Any handout showing opens again from the Library. Its picture there opens it too, at the page it was left on, and closing it comes back to the Library.
- **Recent handouts** (DM panel, Handouts): under **Recent**, the list "Recent handouts" holds the last five handouts this device showed in this room, newest first, with one button each that names its audience: "Show to everyone", "Show to Pat", "Show to Pat and Ana" or "Show to Pat, Ana and Lee". A document reads "Document" and is shown with its pages as they are now, in their current order. A title shows whole, wrapped, with its button under it on every row.
  - A handout showing now is left out, since the Showing list has it with Hide. A member who left is dropped from the audience, and an entry with no one left, a deleted image or a deleted document is not offered.
  - A re-show is busy until the server answers. A refusal says "That handout could not be shown." in the row, with the reason after it when the room is full, and a lost answer says "It may not have shown. Try again." The DM menu's and the search's re-show say the same in a toast.
  - The list is kept on this device alone, never in the room.

## Drawing, pings and the laser

- The Draw tool: freehand, line, rectangle, circle, polygon, arrow and text, with color, fill, opacity and line width. Everyone draws in their own color by default.
- Filled shapes draw under lines and outlines, and text over both, so a fill never covers what is drawn or written on it. Drawings of one of these kinds draw top to bottom, then left to right, so of two filled boxes that overlap, the lower one on the map draws over the other. Two that start at the same corner draw the bigger one first and the smaller one over it, then by their points, kind, line and colors, so a box drawn inside another is never hidden by it and no drawing's place depends on its id.
- Players erase and undo their own drawings. The DM can clear everything and can make drawings DM only.
- "Who can draw" in Room settings: no one, every player (the default), or chosen players. A player who may not draw keeps the drawings they made. While they have some on the scene, their Draw tool offers only the eraser and "Clear mine". Rulers, pings and the laser stay for everyone.
- **Ping**: tap a spot to ping it, with a sound, and a vibration on Android for everyone but you. The DM's "Look here" moves every player's view there. With the Select tool, a press held still on the map, off any token, pings that spot too.
- **Laser**: drag with the Ping tool for a stroke that fades on its own and is never saved.
- Pings, the laser and rulers show who made them, in their color.

## The table display

Show the players' view of the map on a TV at the table, with nothing else on screen.

- The DM sets it up from the DM panel's Table display section:
  - "Add a TV" shows a code of 10 letters and numbers (such as `K7QH 2MXA 4F`), a link and a QR code, good once and for 10 minutes. On the TV's browser, "Set up a table display" on Home takes the code.
  - "Open on this device" opens the display in a new window, for a laptop wired to the TV. The window draws only what players get, but the laptop is still signed in as the DM.
- The display shows the players' scene as players see it: the map, the fog, party vision (on a scene where each player sees for themselves, only what creatures that share sight see), tokens, shared areas, drawings, pins (except those linked to a page not every player can read), and pings and rulers. It shows no bars, panels, chat or log, roll requests or Initiative strip, and the room sends it no log lines at all.
- It also shows the pause screen during a blackout, handouts shown to everyone, the X-card, and "Waiting for the DM to choose a scene" when there is none.
- A handout of several pages shows one page at a time, with its page number. The arrow and page keys step through it, and a tap shows Previous page, Next page and Close.
- A tap, a click or any key shows a menu for 5 seconds: Follow the DM, Fit the map, "Show whose turn it is" (off at first), "Show the date and time" (off at first), Text size (85% to 130% for the names, chips and badges on the map), Weather (Moving, Still or Off, for this display only), Animated maps (Moving or Still, for this display only), Volume (Off, 25%, 50%, 75% or 100%, for this display only, silent while Only DM devices play is on, and a display waiting for a tap says "Tap or press a key for sound."), View (Follow the scene, Top-down or Isometric, and Turn left and Turn right in Isometric), Full screen, and Leave.
  - Volume's Off mutes this display and keeps its level. A level applies at once, even while sound plays, and after Off it turns the sound back on.
  - Layout: The labels of the Text size, Weather, Animated maps and Volume rows start at the buttons' left edge. On a small display, such as a 390 px window, Volume's name sits above its radios, and at 130% the radios wrap four then one.
  - The display remembers these choices, its view apart from a member's in the same browser.
  - While the X-card or a one-page handout is open, a tap closes it instead.
- **Show the date and time** puts a pill like "Day 4, 6:00 AM, Dawn" under the turn pill, the clock chip's text with the part of the day, while the display's view holds a clock. It does so only while the DM shares the clock and no blackout is on. A screen reader hears "Time: Day 4, 6:00 AM, Dawn".
  - Layout: The pill stands at the top middle, under the turn pill where both are on, at the display's text size.
- Full screen works on the display as in the room: in Chrome and Edge, Escape still closes the menu or a handout, and holding Escape leaves full screen.
- On a scene of several floors the display shows the floor where most of the party stands, saying "Showing Upper floor." with that floor's weather (see Scenes and maps).
- **Follow the DM** shows the part of the map a DM device shows, scaled to the TV, in whichever view the display shows. A DM in Isometric is followed by the ground under their view, raised ground included. Turn on "Show my view on the table display" on that DM device. It follows only while the DM views the players' scene. Follow me, Bring everyone here and Look here move it too.
- **Fit the map** fits what players can see, the revealed ground and the party's tokens, and fits again when a reveal adds more.
- A display can't move or change anything, and it is not on the player list. A room can have up to 4.
- The DM devices list shows each display with Sign out. Changing the player password signs every display out. Leave, pressed twice on the display, signs it out for good. A display that has not connected for 30 days is signed out. A display shows one room: pairing it with another room, in another tab or window, signs it out of the first, which then says it now shows another room.

## Sound ([design](docs/design/design-v1-music.md), [music player](docs/design/design-v1-music-player.md), [Sound and Time as panels](docs/design/design-v1-sound-layout.md), [Only DM devices play](docs/design/design-v1-sound-dm-only.md))

Music, background sounds and effects the DM plays for the room, starting within a second or two of each other on every device that plays them, or as soon as a slow connection has loaded them. Once a track or background sound starts, each device plays it straight through, so a slow connection never makes it stutter, and a pause and a resume start every device again from the DM's place. A track or background sound the browser stops decoding partway, as Chrome now and then does, loads again by itself and plays on from where the room is, up to three times a minute. Sound files need the server's switch (Running the server). The five built-in effects work without it.

- **Sound** is a panel under Run the table, after Scenes.
  - The DM and co-DMs always have it. A player has it while the room plays something they hear, and one left open stays until they close it.
  - It has two views, picked by a row at its top named Sound: **Now playing** and **Library**. It opens on Now playing at its top with no search each time it is opened. While it stays open the view and the search stay, through a track's page and a turn across 900 px.
  - With the server's switch off there is no view row, only its line, Effects, Table sound with Only DM devices play alone, and On this device.
  - The panel's Guide link, at its foot, serves both views.
- **Now playing** is the player: the music's tile and name, "Tavern night · 3 of 12" (or "One track"), a seek bar (a drag is sent once you let go, and nothing is sent if another DM changes the track while you hold it, a key moves it a second, sent once you stop, and under Repeat one with a crossfade it spans one pass), Shuffle, Previous (the track's start once 3 seconds have played, else the one before), Play or Pause, Skip ("Skip past" the incoming track during a crossfade), Repeat, which steps Repeat all, Repeat one and Repeat off, a Crossfade menu and **Stop the music**.
  - **Stop all sound**, which stops effects too, has its own centered row under them. It shows while music plays or is paused, a background sound plays, or an effect of 10 seconds or more sounds, so a short effect does not move the rows.
  - A line under it says when this device plays no sound, after "Only DM devices play the sound." while that switch is on. On a muted device it says "This device is muted." with **Unmute**, while the page waits for a tap it says "Tap anywhere to start the sound." ("Click anywhere" on a computer), and where the browser can't play it says "This browser can't play the room's sound." With nothing playing it says "No music is playing. Pick a playlist or a track in Library.", and Library is a link that opens the Library view with focus on its search. With only background sounds playing it still says no music plays.
  - Under the player come Up next, Effects, Table sound, Background, On this device and the storage line.
  - On this device holds the same volume controls as the top bar's speaker, Turn sound and Ping sound included. While the server offers no sound files, Music and Background hide and the other controls stay.
  - The stop icons are a circle with a square.
- **The Now playing chip** (DM): while music or a background sound plays, the top bar shows a chip with **Pause** or **Play** beside the track's name, or the count of background sounds ("2 background sounds"). It shows only while the room's sound switch is on, and never for a player or in View as a player.
  - The name opens the Sound panel's player with the **Next** line, the music's volume ("Music volume for everyone"), each background sound with its own Stop ("Stop Rain on the cobblestones"), Stop all sound, Crossfade and **Open Sound**, which shows the Sound panel at its top.
  - On a computer the player opens under the chip and the map keeps working, with Crossfade as a row of its four choices (Off, 2 s, 5 s, 10 s). A window under 900 px opens it as a card, and a phone as a sheet over the panel already open. The card and the sheet say "Opening the player…" and "Couldn't open the player." as they load.
  - If playback ends while the player is open, the chip stays as "Now playing, stopped" until the player closes. With nothing playing the chip is not on the bar, and the player says "No music is playing."
  - As the bar fills the chip shrinks to its music icon and then moves into the DM menu, whose **Now playing** opens the same player.
  - Layout: The chip is one 28 px pill with two 44 px tall targets and the name cut past 180 px. The popover's body is 340 px wide and the card 440 px.
- **Effects**: a board of buttons, five built in (Click, Rumble, Crash, Whoosh, Hiss), then the room's effects, each a tap that plays it for everyone ("Play Click for everyone", or "Play Click" while Only DM devices play is on or the scene is blacked out) and stays pressed while it sounds. Edit, on Background or Effects, turns them into rows that open each sound's page.
- **Table sound** follows Effects: its help says it is what everyone at the table hears, set here for every device, then the volumes (Music, each background sound with its Stop, and Effects, which keep "volume for everyone" in their accessible names, and drop "for everyone" while Only DM devices play is on or the scene is blacked out, since only the DM's devices sound then), the scene's line as help text ("Goblin cave's sound: Tavern night.", "… has no sound of its own." or "… is silent.", or "Play something first." while nothing plays) over **Use what's playing**, Players see what is playing, and Only DM devices play. On this device holds this device's Volume, as the top bar's speaker does.
- **A scene's sound** is set in the scene's settings, **Scene sound**, for the scene in view: Use what's playing saves the music's playlist or track with its repeat, shuffle and crossfade, and the background sounds at their volumes.
  - Use what's playing saves the playlist, never the changes made in Up next.
  - Use silence saves silence, Clear forgets it, and Play it plays it now.
  - Sound keeps Use what's playing, and nothing in Sound only opens another panel: Play it, Use silence and Clear stay in Scenes.
  - Move players there plays it while the players are still there, so another DM's later move wins. A playlist or track already playing keeps playing, at the scene's volumes.
  - Duplicate copies a scene's sound.
- **Players see what is playing**, off at first: players see the names of the music and background sounds playing now. Off, a player's Now playing card shows its tile in one fixed tint and says "Music is playing", over "2 background sounds are playing." Named, the card shows the track's name in a tint from it. Background sounds alone show only their line, with no card.
- **Only DM devices play**, off at first, is for a table that hears the sound from one speaker: players' devices and table displays play nothing of the room's sound and never ask, and each DM device still plays unless it is muted.
  - The room keeps it until the DM turns it off, and Now playing and the chip's player say "Only DM devices play the sound." while it is on, with nothing playing too. Players see what is playing keeps its own value beside it.
  - A player's Sound panel is not listed, and one left open says "The DM plays the sound on their own device." A device that was playing fades out over a second, and when it turns off, the music and background sounds join in place. An effect fired while it is on never sounds there.
  - A table display plays nothing either, so a display window on the DM's laptop leaves the sound to the DM's own page. Turn sound, a trap's sound and Ping sound stay each device's own and still play.
- **Up next** is a fold under the player, folded at first on every width and remembered on this device after a tap. Folded, it shows the Next line alone ("Next: Road", "Next: this track again" or "Last track"). Open, its summary is the count ("9 tracks · 26 min"). Its content stays mounted while folded, so a drag or a key keeps working across a fold.
- **Up next's list** shows what follows, then, under Repeat all and one, the rest of the cycle ("Then Tavern night plays again from the top:"), and under Repeat off "Then the music ends." and the tracks heard under **Played**.
  - A track moves by its handle, dragged (a tap moves nothing) or with Up, Down, Home and End, and its More plays it now, plays it next or removes it from the queue.
  - An edit applies at once for everyone and records no step. One made during a crossfade acts on the incoming track and ends the outgoing one at once.
  - If another DM plays, skips, jumps or starts a scene before an edit lands, it is refused with "The music changed. Try again.", and a drag the music moves on under ends with nothing moved.
  - The queue holds up to 100 tracks.
- **Library**, the panel's second view, searches music by name, whatever the case and accents, in a row that sticks to the top of the panel while the lists scroll, sorts tracks by Name, Longest first or Shortest first, kept on this device, and lists the playlists, with New playlist, and every track, then Add music… and the storage line.
  - The search stays through a view switch, a track's page and a turn across 900 px.
  - Each row has Play and a More: Play next, Add to queue ("Playing" or "In the queue" where it is), Add to playlist… ("Already in it", full, or a new playlist with the track), Edit playlist or Rename or delete…, which opens the track's page.
  - The row of the track playing, in a playlist or alone, and the row of the playlist playing show Pause instead, which pauses the music as Now playing's Pause does. While it is paused they show Play, which resumes it from where it paused. The button turns the moment it is pressed.
- **The playlist maker** is a pop-up over the panel, a wide dialog on a computer and a tall sheet on a phone, opened from New playlist, a playlist's row, Edit playlist or a track's Add to playlist… with a new playlist, and focus returns to what opened it.
  - It holds a name, Shuffle, Repeat (All, One or Off), Crossfade (Off, 2 s, 5 s or 10 s, 5 s at first), Play, its tracks in order with handles, and a search to add from, beside them on a computer and under Add tracks on a phone. A playlist holds up to 100 tracks.
  - Nothing is saved until Create playlist or Save, which sends only what changed (a track deleted elsewhere is no change), and Play saves first, then plays the playlist as it stands, another DM's changes to the rest included. Save and Create playlist close it.
  - Cancel, the close button, Escape and Android's Back close it at once with no changes, and with changes ask "Throw away your changes?" first and close on a second press.
  - A swipe down and Put away sheet close it with no changes, and with changes spring back and keep the draft, never asking.
  - Delete playlist, at its foot, takes a second tap.
  - A change to a playlist that plays takes effect from its next start.
- **Background**: up to four sounds loop at once, each a toggle starting at 70%. The fifth says to stop one first.
- **Fades**: music fades in over 2 seconds whenever it starts, from a Play, a resume, a Skip or a jump in the player, and fades out over 2 seconds whenever it stops: Stop, Pause, and the end of the last track when nothing follows it (Repeat off). Between tracks the playlist's Crossfade decides, and Off plays them back to back. A background sound fades in over 2 seconds when it starts and out over 2 seconds when it stops. Effects play as they are.
- **A sound's page**: its name, Used as (Music, Background or Effect, each off with its reason when the length does not fit), its length, Listen here, which plays it on this device alone, and Delete on a second tap, which removes its file too.
  - A music track's page is a Sound subpage, Back to Sound, which returns to the view it left with its search.
  - A track that plays or plays next, and a background sound that plays, can't be deleted until stopped or taken out of Up next. A track in the queue can't change use until taken out under Up next. A played or queued track deletes, leaves the queue, and the music plays on.
  - A changed use says which playlists and scenes the sound leaves.
- **Adding sounds**: Add music… (in Library), Add background sounds… and Add effects… each take up to 20 audio files at a time, in any format the browser plays.
  - The DM's browser reads each file, evens its loudness and stores an MP3: a constant bitrate MP3 of 64 to 192 kbps at 44.1 or 48 kHz is copied without its tags, anything else is converted to 128 kbps stereo or 64 kbps mono. Files with 4 or 6 channels are mixed to stereo, other channel counts are refused.
  - A converted file's loudness is measured from the MP3 it becomes, as a copied file's is, so both play equally loud.
  - Music runs 30 seconds to 15 minutes, background sounds 2 seconds to 15 minutes, effects up to 30 seconds, 24 MB a file.
  - Each file shows its step and percent with Cancel, and a refusal stays on its row with the reason.
  - A file over 200 MB is refused. Constant bitrate MP3s of 64 to 192 kbps and plain WAVs, each at 44.1 or 48 kHz, are read in pieces at any length. Other files are decoded whole, a 320 kbps, variable bitrate or 32 kHz MP3 included: about 3 minutes of stereo FLAC on a phone or tablet, about 16 on a computer, so a long file of another kind may be too big for a phone and is best added from a computer.
  - The server checks each MP3 frame by frame and never decodes it.
  - Sounds share the room's storage with images, and the storage line, in the panel and in Library, says how much they use.
- Players get only what plays now, the next track 10 to 20 seconds before it starts, and the effects fired, and never the library, the playlists, the order, a scene's sound or an effect's name. A change of crossfade after the next track is shared keeps it shared only while it starts within 20 seconds, and otherwise shares it again 20 seconds before its new start. Behind a blackout and while Only DM devices play is on, players and displays get nothing about sound, and an effect fired then stays the DM's.
- Uploading, deleting and playback record no step, and nor do Up next's edits, a seek or Previous. Library edits, playlists, Add to playlist, scene sounds, the names switch and Only DM devices play are Setup history, and a playlist made or saved in the maker is one step. A change of use that would undo while the sound plays says so ("Stop Rain first. It is playing as background.").
- Room volumes start at 100%. Skip while paused plays the next track, and Skip under Repeat one goes on to the next track.
- Music moves on by itself: the server starts each next track on time for everyone, even when the DM's device is asleep. When no player or DM device has been in the room for 15 minutes, its sound stops. A table display alone does not keep it going.
- A room at its storage limit can still stop, pause and delete sounds and turn volumes down.
- **Media controls**: the lock screen and headset buttons show RaccoonVTT and the room's name, never a track. Pause mutes that device, and play unmutes it.

## Safety: the X-card

- "X-card" sits at the top of the Menu, for the DM and every player. A tap opens a small card, and a tap on its large X sends it, so a stray tap never does. Once it goes out, the sender's Menu closes, so their screen looks like everyone else's.
- Every device in the room then shows the same calm card, the sender's included: "Someone used the X-card. Edit out what just happened, with no questions asked." It reads the same on every device, a phone and a mouse alike. It shows on table displays too.
- Nothing covers the card. On a member's device, a handout the DM shows while it is up, or one that comes back when a pause ends, waits until the card is dismissed. On a table display the handout opens under the card, and a tap closes the card first.
- A player behind the pause screen still has the X-card there, and the card shows to them as to everyone.
- The DM's card adds "Pause the game", which blacks out the players' screens, and while sound plays "Stop the sound", which stops music, background sounds and effects. It shows for an effect of any length, since it is the DM's safety stop.
- Nothing about a tap is saved, not even in the log, so nobody at the table, the DM included, can tell who sent it.
- A tap within 10 seconds of a card joins that card instead of showing another. Each device can send the X-card up to 6 times an hour.
- The X-card is John Stavropoulos's safety tool, credited on the About page.

## This device

Menu, This device holds settings kept on this device alone. Its sections fold, folded on a phone and open from 900 px up, each showing its value while folded ("100%", "Dark", "Low power off"), and this device remembers each:

- **Features** ([design](docs/design/design-v1-features.md)), the first row, "Hide the parts you don't use, on this device.", opens a page of 24 parts of the app, each with its switch, so a player who tracks spell slots on paper can turn Spell slots off. It reads "Everything", "Simple" or "3 hidden".
  - Hiding changes this device alone: never the game, its rules, what anyone else sees or what the server sends. A DM who hides Sound still plays music to the players, and a player who hides Spell slots still has the slots the DM sees and spends.
  - The parts, in five groups: **Characters** (Spell slots, Hit Point Dice, Class resources, Companions, D&D Beyond), **Tools** (Ruler, Areas, Draw, Ping and laser, the DM's Map pins and Traps, and Opportunity Attacks), **Maps** (the DM's Map builder, Dungeon generator and Floors), **Panels** (Sound, Date and time, Journal, and the DM's Encounters, Outliner and Table display) and **Visuals** (Isometric view, Weather, Dice animation). A DM sees 24, a player 16.
  - A hidden part's buttons, tools, panels, menu items, keys and search results go, and so does what it shows you alone: a hidden Sound plays nothing here, a hidden Weather draws none and a hidden Isometric view keeps the map top-down. What asks for your answer still comes: a trap that goes off, a save request, a turn card, a rest's Hit Point Dice rows. The map draws what the room holds as before, others' drawings, pings, areas and traps included.
  - Spell slots hidden takes the slot rows from Uses, the turn card and the bar's drawer, the slot offer under a cast spell after its ask is sent, and the spell slots and Pact Magic slots from a rest's words. A caster with nothing else then has no Uses and no turn card on this device.
  - Hit Point Dice hidden takes the count line in Rest and the dice from a rest's words. The Short Rest card keeps its dice rows and its Constitution field, so a rest still spends the dice it rolls.
  - The Classes line in Uses, its level line and the Classes sheet go only while Spell slots and Hit Point Dice both hide, and a D&D Beyond import or re-sync shows its Classes line whatever they show.
  - Some parts never hide, and the page lists them under **Always shown**: the map and fog, tokens, dice, roll requests, Initiative and rests, the Characters and Monsters panels, the Log and chat, Members and the X-card, Search, the Menu and This device.
  - **Start from** offers **Everything** ("Every part shows.") and **Simple**: for a DM the map, tokens, monsters, fog, dice and turns with Ruler, Areas, Draw and Ping, and for a player their character's HP, conditions and rolls, turns, Ruler and Ping, and what the DM shares. Both keep the turns' Opportunity Attack notices. Once a switch differs from both, neither is picked and the page says "Your own choice: 3 parts hidden."
  - **Find a part** finds a part by its name, its help or another name, as "hit dice", "slots", "music", "calendar", "3d dice" or "iso", and opens the groups that hold it. A part that never hides reads "The X-card always shows."
  - Dungeon generator needs Map builder. While Map builder hides, Dungeon generator reads off with "Turning it on shows Map builder too.", and turning it on shows both.
  - **Reset all** asks "Tap again to show every part, as the DM and as a player" and shows every part again, for both roles.
  - The choices are kept per role for every room on this device, a co-DM's as a DM's, and every window of the app on this device follows a change at once. An open panel of a part that hides closes, and its active tool goes back to Select.
  - Hiding a part takes its keys off the list, and they do nothing: Ruler R, Areas A, Draw D, Ping and laser P, Map pins M, Traps X, Map builder B, Sound U, Outliner /, Isometric view I, Q and E. Each key stays the part's own, so the list's Change says "Already Ruler, hidden on this device." for one, and the Keys section ends with "Keys of parts hidden on this device are left out."
  - A part comes back where it lived: a quiet "Hidden on this device:" line with **Show Sound** at the foot of Uses and of Rest on a character's page and its token, where Companions and Re-sync stood, at the foot of a scene's settings, New scene, the DM panel and a phone's Panels list, in This device's Weather section, under a picture's buttons where 3D model stood, and under the Library's 3D models heading. On a creature it names only a part the creature holds, so a fighter with no slots never reads "Show Spell slots". The toolbar's menus and the side panel's More hold **Show** items, the DM menu and a player's You menu end with **Show Isometric view**, and the search finds **Show Spell slots** (see Search). A Show turns on what the part needs too, as "Show Dungeon generator and Map builder" says, and focus moves to the part that came back, said aloud as "Sound shows again."
  - **Hidden tools**, an eye with a line and the count, stands in the toolbar while a tool hides and opens its **Show** items: on a computer after the last tool for every hidden tool, and on a phone after the play tools for Ruler, Areas, Draw and Ping, a setup tool's Show standing at the foot of Setup's menu. From 900 px More stays in the side panel's tabs while a panel's part hides, even when every tab fits.
  - Roll animation's switch in Rolls is Dice animation's, and a device that had Roll animation off starts with Dice animation hidden.
  - View as a player and a table display show every part, whatever this device hides.
  - Layout: The page's groups fold as This device's do, folded on a phone and open from 900 px up, each reading "All shown" or "2 hidden" folded, and Always shown starts folded everywhere. Hidden tools is a 44 px button labelled "Hidden" on a touch screen.
- **Interface size**: 85%, 100%, 115% or 130%. It scales the bars, the panels, the names and marks on tokens, and the readings of rulers and drags on the map, and dialogs and panels still fit the screen at every size. The map keeps its own zoom.
- **Theme**: Dark (the default), Light, or Auto, which follows this device's own setting. The map, the fog, the dice tray and the table display stay dark in Light too. A change shows at once, in every page of the app open on this device, the DM guide in another tab included.
- **Full screen**: the room fills the whole screen, where the browser allows it. The switch is not there on an iPhone.
- **Low power**: draws the map at a lower resolution, loads the phone size map, skips small animations, keeps weather and animated maps still, shows rolls without dice and waits for 48 px a square, not 24, to draw Isometric's slabs, frames and steps, to save battery on long sessions. Text on the map looks softer.
- **Weather**: Moving (rain falls, snow drifts and fog rolls, using more battery), Still (shows the weather without moving it) or Off (no weather on this device, though rolls still follow it). Moving at first. Reduced motion and Low power keep it still, and a device that cannot keep up, by slow frames or by weather taking more than 6% of its time, halves the particles, then holds them still until the page reloads, and says so here once it holds them still.
- **Map detail**: Phone size (up to 4096 pixels across, loads faster) or Full size (sharper on a large screen). Folded, it reads "Phone size · Moving · Held still" while something holds animated maps still, as Weather's line does.
- **Animated maps**: Moving (the default, which downloads each map's video) or Still (shows the first frame and downloads no video), shown while the server takes videos. Low power, reduced motion or a video that slowed the device keeps them still, and the help under the row says so.
- **Sounds**: **Volume**, this device's level for the music, background sounds and effects the DM plays, with a mute button at its start, then **Music**, **Background** and **Effects** (80% at first), **Turn sound**, which also plays a trap's sound, and **Ping sound**. Turn sound, a trap's sound and Ping sound play even while muted.
  - The top bar's speaker opens the same controls: a popover on a computer, a card under 900 px and a sheet on a phone. Its icon shows muted, low (under 50%) or loud.
  - Volume starts at 100%. Taking it to 0 mutes, and unmuting returns the level it had. U mutes or unmutes from the keyboard.
  - DM devices and table displays start unmuted. A player's device starts muted and asks once, the first time there is something to hear: Play here or Stay muted. An ask still open when the room's sound leaves the device, behind a blackout or as Only DM devices play turns on, closes, and the device is asked again once there is something to hear.
  - Listen here plays on this device even while muted.
  - While Only DM devices play is on, a player's Sounds says "The DM plays the sound on their own device." above Volume, whose help names that switch for a table that sits together.
  - Layout: The speaker is a 44 px button right of the Now playing chip. As the bar fills it costs the room name first, then one step (Full screen, the Now playing chip at 1024 with the side panel, the DM chip's word, a player's Search icon, or View and Floor), and it leaves the bar only after View and Floor, for the DM menu's first row or a player's You menu: on the DM's 320 px phone at 130%, and on a crowded bar in a fight, just before the turn name would leave. On a one-floor scene the DM's 390 px phone gives Search's icon, and with music the Now playing chip, to the speaker. A player's chip shrinks to its dot at 1440 px in a fight with the clock.
  - Only one page of a room plays in each browser. A display wins, and the others say "Another window on this device plays the sound." When the page that plays closes, another page of the room takes the sound over within a second or two, a background tab too.
- **Turn alerts** ([design](docs/design/design-v1-turn-alerts.md)), shown while the server sends them: one switch, **Alert me on my turn**, for every room this device plays in. When your turn comes and RaccoonVTT isn't on screen, this device shows a notification titled "Your turn" with the room's name, even with the screen locked.
  - The first tap asks the browser's own permission. On, the line under the switch reads "On for every room you play in on this device.", and on a computer adds "On a computer, alerts come while the browser is running." Folded, the section reads "Off", "On", "Blocked", "Home Screen app only", "Not in this browser", or "Needs site data" while the switch is off in a browser that keeps no site data for RaccoonVTT.
  - The alert comes 5 seconds after the turn passes to a creature you play, unless a page of yours in the room shows that turn first: any page of yours on screen mutes every device of yours.
  - It comes only where your own Initiative strip would say "Your turn", never for a hidden creature, one behind a blackout, or one on a scene the party is not on, and it holds nothing else from the room: no creature, round or map.
  - A newer alert for the room replaces the older one and buzzes again. One that comes within 15 seconds of the room's last alert on this device, as for a companion acting right after its character, is dropped instead, and the first one stays. It goes away when you open the room, or when the turn leaves you while a page of the room still runs in the background.
  - An alert is never held for later. The server drops one it cannot send within about 30 seconds of the 5-second wait, or whose turn has moved on, and one over a limit of 40 alerts an hour for a device in one room or 300 an hour for a room.
  - Tapping it brings this device's page of the room forward, or opens the room in a new window. It never takes over a window showing another room or a table display.
  - On an iPhone or iPad only the app added to the Home Screen gets alerts (iOS 16.4 and later). In Safari the switch is off, and the section says to tap Share, then Add to Home Screen, then open the app, join the room there and turn this on. The Home Screen app keeps its own sign-in, so joining there takes the player link again.
  - Android's browsers alert from a tab, installed or not, and a computer's while the browser runs. The desktop app sends none, since its players' browsers have no push over plain HTTP on the network.
  - A refusal says what to do on the line under the switch, such as "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on." and "This browser can't show alerts while RaccoonVTT is in the background. A private window can't either." A tap whose change the browser didn't save reads "This browser didn't save the change. Try again.", and one the server turned away for too many calls in the hour reads "The server is busy. Try again in a few minutes."
  - The switch's choice and the rooms you opened or left are kept in this browser's site data, which every tab of RaccoonVTT shares. While the page opens it, the switch shows what the page last read and takes no tap. If the page loses it, the line under the switch reads "This page can't reach this browser's site data. Reload the page to turn alerts on." while the switch is off, and "This page can't reach this browser's site data. You can still turn alerts off. Reload the page to change anything else." while it is on, and the page tries again at the next room open or tap, keeping that line meanwhile. A switch that cannot be turned on keeps keyboard focus, so the Off that left it there does not drop focus to the page. A browser that keeps no site data for RaccoonVTT reads "Turn alerts need this browser to keep site data for RaccoonVTT, which some private windows don't. Allow site data in the browser's settings, then reload the page." Either way the switch can't be turned on, but while on it still turns alerts off. These lines come after the Home Screen and no-push lines, and in place of a refusal and the On line.
  - A DM gets no alerts, and in a DM's room the help says "As the DM you get no alerts here. They come in rooms where you play."
  - Turning the switch off stops alerts in every room. Leave room and Forget stop them for that room, and opening it again with the switch on starts them again. A Leave or Forget that isn't done at once, because the browser can't save it yet, the server can't be reached or asks the page to wait, or the browser hasn't yet checked for an old alert subscription left from site data it lost, is tried again every few seconds, when the device comes back online, and at the next page load. Until it is done, Home says "Turn alerts for that room haven't stopped yet. RaccoonVTT keeps trying while it's open and stops them as soon as it can.", after a reload too, and the notice goes as soon as it is done. Home says so too while the browser won't let the page read whether a Leave waits. An Off whose request to the server fails is tried again the same way.
  - Every room open and reload sends the server this device's row for the room again. One that changes nothing counts against a limit of its own, 300 an hour, so reloads and room changes never use up the 30 calls an hour that turning alerts on and off, Leave room and a new subscription take.
  - The browser's push service carries each alert: Google's, Mozilla's, Apple's or Microsoft's. It learns the server's address, the site, this device's push address, an encrypted message of one fixed size and when it was sent, so roughly when your turns come, and never what is in the room.
  - Layout: The switch is a 44 px row. While it turns on it takes no second tap, and after 200 ms it shows the spinner and "Turning on…". While the page opens the site data it shows the spinner and "Loading…" after 200 ms in the same place.
- **Show others' rolls as they happen**: a toast for each roll someone else makes while the Dice panel is not on screen. On at first.
- **Roll animation**: your own rolls in the Dice panel and from stat blocks throw dice that land on the result in about a second. On at first. Its help says so where Low power or the device keeps the dice from showing. The switch is the role's Dice animation in Features.
- **Dice**: eight dice sets for your throws, Ivory (the default), Obsidian, Ruby, Sapphire, Emerald, Amethyst, Gold and Steel, each a d20 showing 20 in its colors and finish. The choice is kept on this device, and nobody else sees it. Shown only while Roll animation is on.
- "Show the shortcuts": the keys, and what a key or another mouse button does with a click, a drag or the wheel. With a keyboard, each single key can be changed there for this device.
- **Sheet handle**: the grabber at the top of a phone's sheets that swipe, Ringed tail (the default, a raccoon's banded tail), Bandit mask, Paw beans, Scroll rod, Rune divider or Plain pill, with a preview of the choice under it. Every open sheet takes it at once, and each keeps the room above its header that the design needs. It fills with your color and stretches as you pull, fully at the slow-release point. Reduced motion keeps the color and drops the stretch.
- **Tab row** (a computer, from 900 px): under **Panels that may be tabs**, untick a panel to keep it in More. Every panel starts ticked, so the row is as it was until a panel is unticked. The row holds the ticked panels, as many as fit, and More lists the rest first. The help reads "Pick the panels that may be tabs. The rest stay in More." and folded the section reads "Every panel" or "3 only in More". The DM and a player each have a list for their own panels.
- The view this device shows the map in, Top-down or Isometric, is picked from the top bar's View button (Scenes and maps) and kept on this device for each room.

## Search

Search finds a panel, a setting, an action, a key, or a thing in the room, and either goes there or does it. It is for everyone, and what it finds depends on the role.

- **Opening**: Ctrl+K (Cmd+K on a Mac) opens it from anywhere, also while you type in a one-line field. A Mac's field keeps Ctrl+K for itself, and Cmd+K opens the search.
  - The top bar's **Search** sits after the chips: a field-like button with a magnifier, "Search" and the key, then a 44 px icon as the bar fills. It is named "Search (Ctrl+K)".
  - Below 900 px, and on a phone, the field at the top of the Panels list opens it, reading "Search panels, settings and the room". A phone's top bar shows the icon while it has room.
  - There is no search in View as a player or on a table display.
- **The sheet**: a dialog under the top bar on a computer, and on a phone a sheet over the whole screen with **Cancel**. Escape, Ctrl+K again, a click outside or Cancel close it, and focus goes back where it was. The field says "Search panels, settings, actions, tokens…" for the DM and "Search panels, settings, your character…" for a player.
- **An empty field** lists **Recent**, this device's last five picks for this room and member, then **Suggested**. Suggested follows the moment: in a fight Next turn comes first, else Start a fight, then Show a handout, Black out players' screens, Long Rest for the party and Sound. A player's list starts with their character's page, then Dice and the X-card.
  - A recent pick shows only while it is still there. A token hidden since is not shown.
- **Typed words** give one ranked list of at most 40 rows, the first highlighted. Each row has the kind's icon, the title with the start of each typed word in bold, a second line with the kind and where it lives ("Setting · Menu · Room settings · Combat"), the value where there is one ("Field · Bree: Darkvision 60 ft."), and the key where a key does the same. A DM's hidden token says "Hidden" after its name.
  - Every typed word must match, in any order, so "rest long" finds Long Rest. Case, accents and apostrophes do not matter, and "longrest" finds Long Rest.
  - A word matches a title's words, their starts, the inside of a word from 3 letters, a plural's singular, and a small typo: one slip from 5 typed letters, two from 8. A typo shows only when nothing better matched.
  - Short forms stand for the app's own words: "hp", "init", "conc", "dv", "lr" and about 80 more. Some entries also come first for the words they are meant by, such as "music" for Sound's Now playing and "rest" for Long Rest for the party.
  - Ties go by kind, then by the shorter title, then A to Z. How often you picked a result never reorders a list.
  - "No match for “xyz”." says the same whatever was typed.
- **Going and doing**: a verb does it and a noun goes to it. Up and Down move, **Enter** (or a tap) goes there or does it, and **Shift+Enter** only goes there. The list's keys act from the search field, so Enter on Cancel, Close, Try again or Reload presses that button.
  - The highlight stays on its result while the list changes under it, as when another device deletes a scene. A result that leaves the list takes the highlight with it, so Enter does nothing until you type, or press Down for the first result or Up for the last.
  - A panel, section, setting or field opens at its place, unfolds what holds it for now, focuses the control and rings it for 1.5 seconds. A fold opened this way folds again when its panel closes, and nothing is saved.
  - An action presses the real control, so its confirm, its disabled state and its Undo are the control's own. A control that is off is focused instead, and its help says why.
  - A DM menu item does what the menu does, with its warning, "Moving players…" and refusal shown in the row. An item that opens a dialog closes the search first. The same action found in a panel is the item's twin, and Shift+Enter goes to it.
  - A key runs as the key would. A token is selected, framed on the map and its action bar opened, and Shift+Enter opens its panel. A condition is added to, or taken off, the selected token, and Shift+Enter opens its Conditions.
  - A formula such as 2d6+3 shows a **Roll** row that rolls it as the Dice panel does and opens Dice. Words after it are the roll's label, as in "2d6+3 fire", and adv or dis its advantage. Shift+Enter puts it in the Dice field without rolling.
  - A scene, playlist, track, monster, page or handout opens at its place and never moves the map or the players. A scene is one row whatever its floors.
  - On a scene of several floors the search lists each floor the device holds as a **Floor** row, "Upper floor" with "Tower" and "Showing" on the floor on screen, and tags a token on another floor "Monster on Tower · Upper floor". Picking a floor shows it, and picking a token on another floor shows its floor and selects the token there. The DM's Floors group and its settings are found like any other.
- **What it finds**: panels, keys, settings (the room's, the scene's, this device's), actions (Start a fight, Long Rest for the party, Roll dice, Secret roll, Send a message, Whisper to someone, Roll monsters' Initiative and more), the tokens on the scene in view, characters and their fields with their values, the selection's conditions, scenes, monsters, playlists and tracks, journal pages and handouts, and the DM menu's items, with a recent showing as "Show Belak's letter to Pat".
  - A key is listed while it would act now: H, L, Delete, C and "Change HP" while a token is selected, and O while two panels show. The arrows and Page keys, which need a direction, are not listed.
  - Playlists, Play <playlist> and tracks are listed while the server has sound files on, as Sound's Library is.
  - "mute" finds U's row, which mutes or unmutes at once, then This device's Volume with its level or Muted. "unmute" or "room sound" finds Volume first.
  - This device's Turn alerts and its switch, valued as the section reads folded, are found by "notifications", "push", "lock screen" and "buzz" too, while the server sends turn alerts.
  - A part hidden on this device (This device, Features) is one row, **Show Spell slots** in "Menu · This device · Features", valued "Hidden", found by its name and other names. Enter turns its switch on, which shows what it needs too, and Shift+Enter only goes to the switch. The part's other rows leave the list while it hides, and a DM's own part's row is in the DM's list alone.
  - A creature's field is listed only where its panel or page shows it, so a player lent a character's token finds its HP and conditions and none of its card.
  - A character's page also has Classes for its players, and Spell slots and Hit Point Dice for the DM on every character's page and for its players, each while its classes give any. Classes leaves the list only while Spell slots and Hit Point Dice both hide on this device.
  - The digits that start an HP change are the row "Change HP", with this device's digits, and it goes to the selected token's HP field.
  - A token's and a character's groups are found too, and land on the group's heading: Position (with Elevation, Facing and Shares sight), Image, Stat block and Companions for anyone who sees them, and Owners and Players for the DM.
  - Row words: Action, Key, Panel, Dice, Field, Token, Character, Condition, Section, Scene, Playlist, Track, Page, Handout, Setting and Monster. A setting's row says "On" or "Off", and a value reads "<n> ft.".
- **What a player can reach**: only what their own screen already holds and what they may do. The DM's settings, actions, scenes, monsters, music and notes are not in a player's list, a token whose name is hidden is found by the name the player sees, and the list shows no count of what is left out.
- **Loading**: everything is on the device, so it works offline. The DM's part loads with the DM's panels. While monsters or the DM's results are not in yet, the list shows the rest and, after about 200 ms, "Loading monsters…" or "Loading the DM's results…". A part that failed says "Some results could not load." with **Try again**, then **Reload**.
  - A polite status reads "No match", "1 result" or "<n> results".
  - Under 600 px wide the search is the phone's sheet over the whole screen.
  - Layout: The dialog is 640 px wide and the top bar's field is 240 px.

## On your own computer

For a DM who runs RaccoonVTT on one computer. [The README](README.md#run-it-on-your-computer) has the download and the install steps, [docs/self-hosting.md](docs/self-hosting.md#the-desktop-app) the data folder, backups and updates, and the DM guide's [Hosting from your computer](docs/dm-guide.md#hosting-from-your-computer) a night's play.

- The desktop app runs RaccoonVTT on one Windows, macOS or Linux computer, and players on the same network join in their own browsers.
  - It runs on Windows 10 or 11, macOS 15 or later, and Linux with glibc 2.36 or later.
  - Opening it shows its window and opens the DM's browser at `http://localhost:3170`. When 3170 is taken, the first start picks the next free port and keeps it.
- The window shows the address players open and its QR code, with **Players on this network can join**, on by default.
  - A count shows how many other devices are connected, and leaves out the DM's own tabs on this computer.
  - With the switch off, only this computer can open RaccoonVTT.
  - On a network Windows calls public, or a work network, players can't join, and the window says why.
  - **Not working?** lists what to check: devices must be on the same network (guest Wi-Fi often keeps them apart), a VPN on this computer can block players, and the computer's other addresses. On Linux it gives the `ufw` command that opens the port, and on Windows it says when the Firewall rule is missing.
  - The window follows the system's light or dark theme. It zooms from 100% to 150% with Ctrl and plus or minus (Cmd on macOS), and Ctrl+0 (Cmd+0) goes back to 100%.
- **Rooms on this computer** lists each room with **New DM link**, which asks first and then opens the new link in the browser.
- Only the computer running it can make or import rooms. Other devices join with a room's link, or its ID and password.
  - On another device, Home says "New rooms are made on the computer running RaccoonVTT. Join with the room's link, or its ID and password."
  - On the computer itself, opened by its network address, Home says "This is the computer running RaccoonVTT. Make rooms on its own page." with **Open it**.
- Links and QR codes in the app name the computer's network address, and follow it when it changes or when the switch turns on or off. This covers the DM link, the player link, invites and the table display's link.
- On another device, Copy works without a secure connection. When the browser refuses it, the link is selected and the page says "Selected. Use your device's Copy." Share hides.
- The computer stays awake while devices are connected. Closing a laptop's lid still puts it to sleep. A table display on the network can't keep its own screen on, so turn off the TV's sleep.
- Closing the window on Windows or macOS keeps RaccoonVTT running in the notification area or menu bar, and the first close says so once. On Linux it minimizes the window.
  - The tray menu has **Open window**, **Open RaccoonVTT in the browser**, **Players on this network can join** and **Quit RaccoonVTT**. Opening RaccoonVTT again while it runs brings its window back and opens the browser.
  - **Quit** asks first while other devices are connected, then stops the database cleanly before RaccoonVTT closes.
- It backs up rooms and images every day it runs, before every update, and on **Back up now**, and **Restore** puts any backup back.
  - Each backup in the list says whether it was by hand, daily or before an update. A backup this version can't read, because a newer version made it, has no Restore.
  - A restore shows its steps and refuses other changes until it ends, and players are disconnected meanwhile. A restore that is cut off is finished or undone at the next start.
- It checks for updates at start and once a day (**Check for updates once a day** turns that off), and a banner says when one is out.
  - On Windows and in the AppImage, **Install and restart** downloads the update, stops RaccoonVTT cleanly and installs it. The new version backs up your rooms before it starts. On macOS and in the deb, **Download** opens the release page.
- It refuses to open data a newer version saved, and offers the backups this version can read.
- While it starts, the window says which step it is on, and how far it is when it finishes a restore. A step that has not reported progress for far longer than it should says what it is doing and offers **Show logs**, and the start goes on when the step ends. When RaccoonVTT can't confirm that a PostgreSQL it started has ended, it keeps the data folder locked, says so with **Show logs**, and keeps checking.
- **Settings** holds the port (**Change port**), **Check for updates once a day** and **Open my browser when RaccoonVTT starts**, with **Show data folder** and **Show logs**.
- Animated maps and uploaded sound are on.

## Shortcuts

`?` shows the list for your role, and so does Menu, This device, "Show the shortcuts". It lists the keys, then what a key or another mouse button does with a click, a drag or the wheel (on a device with a mouse or trackpad), then the keys that work inside one part of the room. A plain click, tap, drag or pinch is described with its feature above. The tables below list the default keys. On a device with a keyboard, Change in the list gives any single key of the Keys table another letter, digit or symbol, kept on that device alone, and Reset all keys brings the defaults back. A key you gave a shortcut stays yours when a new shortcut comes with that key as its default: the new one shows "No key" until you change it or press its Reset, which takes the key back and returns yours to its default. Each button that does what a key does names its key, as this device has it, on a device with a mouse, a trackpad or a keyboard: in its tooltip, as "Fog (F)", "Undo your last play or board change (Ctrl+Z)", "Change the view (I)", a token's "Hidden (H)" or the handout viewer's "Zoom in (+)", "Zoom out (-)" and "Reset zoom (0)", and in its words where they already name what it does and the key fits, as the View menu's "Turn left (Q)" and "Turn right (E)", This device's "Show the shortcuts (?)" and the outliner's "Search the scene (/)". Where the View button folds into the Menu, its View row names I. A screen reader hears the key apart from the name. A touch screen names no keys until a key is pressed on a keyboard joined to it, and then names them all at once. "View as a player" names none of the room's keys, which it does not answer. A part hidden on this device (This device, Features) takes its rows off the list, and its keys do nothing.

### Keys

On any device with a keyboard. They do nothing while you type in a field or a dialog is open. On a Mac, Cmd works where Ctrl is written.

| Key | Does | Who |
| --- | --- | --- |
| Ctrl+Z | Undo your last play or board change | everyone |
| Ctrl+Shift+Z | Redo your last play or board change | everyone |
| Ctrl+K | Search the room: panels, settings, actions and what is on the map | everyone, also while you type in a field |
| V, R, A, D, P | Select, Ruler, Area, Draw, Ping | everyone (Draw only for players who may draw) |
| T, M, X, F, B, G | Add token, Pin, Trap, Fog, Builder, Grid | DM |
| Arrow keys | Move the selected tokens one square, or one hex on a hex scene. Each press is a move, so walls stop it and it adds to the turn's path | anyone, on tokens they may move |
| Page Up, Page Down | Raise or lower the selected tokens 5 ft | anyone, on tokens they may change |
| H | Hide or show the selected tokens | DM |
| L | Lock or unlock the selected tokens | DM |
| Delete, Backspace | Delete the selected tokens. Ctrl+Z brings them back while the room has space | DM |
| 1 to 9 | Start an HP change of the selected tokens with that number. Enter applies it | DM, and anyone on tokens whose HP they may change |
| C | Open the Conditions of the selected tokens | DM, and anyone on tokens they may change |
| N | Next turn, or End turn on your own turn | DM, and players on their turn |
| +, - | Zoom in, zoom out | everyone |
| 0 | Fit the map | everyone |
| I | Switch between top-down and isometric | everyone |
| Q, E | Turn the isometric view left, right | everyone |
| [, ] | Show the floor below, the floor above. At the bottom or the top floor, a note says there is none | everyone, on a scene of several floors |
| }, { | Go up, go down the stairs or ladder the one selected creature stands on, or fly up, fly down through an opening it is under or over, as its Go up, Go down, Fly up or Fly down does. Elsewhere a note says why not | everyone, on creatures they may move |
| / | Search the scene in the outliner | DM |
| S | Hide or show the side panel, on a screen 900 px or wider | everyone |
| O | Go to the other panel, with two in the side panel | everyone |
| W | Enter or leave full screen, where the browser can | everyone |
| U | Mute or unmute this device's sound | everyone |
| ? | Show the shortcuts | everyone |
| Escape | Close an open pop-up first, then a sheet, else the token's action bar, else let go of the selection and end Multi-select. With focus in the bar's Conditions, close them first, back on their button. While the token's panel shows one token, the bar closes and keeps it. While the panel is open, a group whose bar is hidden stays until Done. A stopped walk's note closes with the first Escape no other layer used, or with the one that lets go of the selection. A field outside the pop-up keeps its Escape | everyone |
| Ctrl+V (Cmd+V on a Mac) | Use a copied image as a new scene, the selected token's picture, a stamp or a handout | DM, with nothing open that takes it |
| ContextMenu, Shift+F10 | Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a fight card's focused Roll |
| Up, Down, Home, End | Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on | everyone, in a fight card's roll options |

### Mouse with keys

| Mouse | Does | Who |
| --- | --- | --- |
| Shift or Ctrl+click a token (Cmd on a Mac) | Add it to the selection, or take it out, as Multi-select does | everyone, with the Select tool |
| Shift or Ctrl+drag on empty map (Cmd on a Mac) | Draw a box that adds the tokens in it to the selection | everyone, with the Select tool |
| Right-click a token | Select it alone, whatever the tool. With the Select tool its action bar opens too | everyone, with Multi-select off |
| Alt+drag a token (Option on a Mac) | Place it between squares, where you drop it | everyone, on a square scene, on a token you may move |
| Drag with the right or middle button | Move the map | everyone, with any tool |
| Space+drag | Move the map | everyone, with any tool, while nothing has focus or the map does |
| Ctrl+wheel, or a pinch on a trackpad | Zoom in or out at the pointer, faster than the wheel alone | everyone, with any tool |
| Ctrl+wheel, or a pinch on a trackpad | Zoom the picture or the pages in or out at the pointer, down to a whole page | everyone, in the handout viewer |
| Right-click a roll button | Open its one-roll options, such as Advantage or Secret, without rolling. Right-click it again to close them | everyone |
| Double-click the side panel's edge | Put it back to its default width | everyone |

### Mouse and touch

On any device. A token that carries others, such as a rider's mount or a holder of a torch, drags as a group.

| Drag or tap | Does | Who |
| --- | --- | --- |
| Drag a token that carries others | Move it with what it carries, and what those carry. A press in its middle takes it, even on a small token it carries or one that token carries | everyone, with the Select tool |
| Drag the rider of a controlled mount | Move the mount, the rider riding. So does a drag of a rider that covers its whole mount | everyone, with the Select tool |
| Drag any other carried token | Move it alone, from nearer its holder's edge than its middle. Dropped on its holder, or within 5 ft of the creature dragging it, it stays attached, and anywhere else it comes loose | everyone, with the Select tool |
| Place freely, then drag the token | The same, for one drag | everyone, from the token's bar, on a square scene |
| Tap a standee again | Pick the one behind it, in isometric | everyone |
| Hold a roll button | Open its one-roll options after half a second, without rolling. Tap a choice to roll once that way | everyone |
| Double-tap and hold a roll button with a screen reader | Open its one-roll options. A plain double-tap still rolls | everyone |
| Tap, hold or right-click an ability box in a stat block | Open its rolls: the check, the save, its skills, and Initiative under Dexterity. Tap one to roll it | everyone, where you may roll for the creature |
| Hold or right-click a roll in an ability's rolls | Show its one-roll options in their place, without rolling | everyone, in an ability's rolls |
| Tap a room in the preview or the wing's ghost | Open its edits | DM, in Generate a dungeon, or in Add a wing with Edit rooms on |
| Drag in Add a wing | Set the wing's area | DM, in the Map builder |
| Tap a wall in Add a wing | Set where the wing joins | DM, in the Map builder |
| Drag an end of stairs, a ladder or an opening | Move that floor's end, or both ends of an opening | DM, in Between floors, in the Map builder |
| Drag the handle at an open end's corner | Resize the pair | DM, in Between floors, in the Map builder |
| Double-tap Undo or Redo | Take back or restore one step. A second tap in the same double-click sequence never takes the following step | everyone |
| Swipe right in a panel | Go back, as the panel's Back does: to the list of panels, or from a page inside a panel, such as Members, to the panel. Not from something that can still scroll left or drags sideways itself, or from the screen's left edge | everyone, where panels open as sheets, as on a phone |

### Android

| Button | Does | Who |
| --- | --- | --- |
| Back button | Close what opened last, such as a pop-up, a sheet, a dialog, a handout or the action bar | everyone |

### Search

| Key | Does | Who |
| --- | --- | --- |
| Up, Down | Move through the results | everyone |
| Enter | Go there, or do it | everyone |
| Shift+Enter | Only go there | everyone |
| Escape, Ctrl+K | Close it, back where you were | everyone |

### Toolbar

Each tool key picks its tool, also one behind Setup or the tool menu.

| Key | Does | Who |
| --- | --- | --- |
| The tool's key | Show its hidden options and go to its next main choice, such as Area's next shape. With Shift on a letter key, the one before. It never hides them | everyone, for the tool in use |
| Arrow keys, Home, End | Move to a tool, as a letter does to one whose name starts with it. Enter or Space picks it, or on the tool in use hides or shows its options. Escape closes the menu, and Tab closes it and moves on | everyone, in Setup or the tool menu |

### Tool options

A tool's options row, its More options and the pop-ups its buttons open.

| Key | Does | Who |
| --- | --- | --- |
| Enter, Space | Open its pop-up with the keyboard in it | everyone, on a button that shows a value, or on More options |
| Arrow keys | Change the choice and keep the pop-up open. Enter or Space picks it and closes the pop-up | everyone, in a pop-up's choice |

### Side panel tabs

On a screen 900 px or wider, with a tab or More's list focused. There, and on a focused choice or slider, the arrow and Page keys never move a token, and in the list a letter goes to a panel instead of running a shortcut.

| Key | Does | Who |
| --- | --- | --- |
| Left, Right | Switch to the tab beside it, wrapping around at the ends. On More, or on the panel open below, stop there and switch nothing | everyone |
| Home, End | Go to the first tab, or to More, the last, switching as Left and Right do | everyone |
| Enter, Space, Down, Up on More | Open the list, at the open panel or the first, or with Up the last | everyone |
| Up, Down, Home, End in the list | Move through it, wrapping around at the ends | everyone |
| Letters in the list | Go to the next panel whose name starts with them | everyone |
| Enter, Space in the list | Open the panel, or turn Two panels on or off, and close the list. More then shows the panel's name | everyone |
| Tab, Shift+Tab in the list | Close it. Tab goes on to the next control, Shift+Tab back to More | everyone |
| Escape in the list | Close it, back to More | everyone |

### Side panel width

On a screen 900 px or wider. With the edge focused, the arrow keys resize the panel and never move a token.

| Key | Does | Who |
| --- | --- | --- |
| Left, Right | Widen or narrow the side panel 8 px, or 64 px with Shift | everyone, with its edge focused |
| Home, End | Make it its default width, or its widest | everyone, with its edge focused |
| Escape | Put the edge back where it was | everyone, while you drag it |

### Two panels

On a screen 900 px or wider, with two panels in the side panel. With the bar's grip focused, the arrow keys move the bar and never move a token.

| Key | Does | Who |
| --- | --- | --- |
| Up, Down | Move the bar 8 px, or 64 px with Shift | everyone, with its grip focused |
| Escape | Put the bar back where it was | everyone, while you drag it |
| Enter, Space, Down, Up on the bottom panel's name | Open its list of panels, at the one open or the first, or with Up the last. The list takes More's list keys | everyone |

### Handout viewer

A handout the DM shows, a picture or a PDF opened from the Library, or the dungeon Look closer shows.

| Key | Does | Who |
| --- | --- | --- |
| +, - | Zoom in, zoom out | everyone |
| 0 | Reset the zoom | everyone |
| Arrow keys | Move the zoomed picture, or a handout's pages | everyone, while it is larger than the viewer |
| Page Down, Page Up | Scroll down or up about a screen | everyone, on a handout of pages taller than the viewer |
| Space, Shift+Space | Scroll down or up about a screen, as Page Down and Page Up do | everyone, on a handout of pages taller than the viewer, with focus on the viewer rather than a button |
| Home, End | Go to the top of the first page or the end of the last | everyone, on a handout of pages taller than the viewer |

### Token window

Where the action bar opens as a window: on a screen 600 px or wider, or a phone on its side. With its grip or corner handle focused, the arrow keys move or resize it and never move a token.

| Key | Does | Who |
| --- | --- | --- |
| Escape | Put it back where it was | everyone, while you drag its header or resize it |
| Arrow keys | Move it 8 px, or 64 px with Shift | everyone, with its grip focused |
| Arrow keys | Resize it 8 px, or 64 px with Shift | everyone, with its corner handle focused, on a computer |

### Initiative

| Key | Does | Who |
| --- | --- | --- |
| Enter | Save the Initiative you typed | everyone, in a row's Initiative box |
| Escape | Drop the Initiative you typed | everyone, in a row's Initiative box |
| Enter | Go to the next box, and save after the last | DM, while typing several values |
| ContextMenu, Shift+F10 | Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a focused Roll or Auto Initiative |
| Up, Down, Home, End | Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on | everyone, in roll options |

### Music

| Key | Does | Who |
| --- | --- | --- |
| Up, Down | Move the track one place | DM, on a track's handle in Up next or the playlist maker |
| Home, End | Move the track to the first or the last place | DM, on a track's handle in Up next or the playlist maker |
| Escape | Put the track back | DM, while dragging a track |

### Dice

| Key | Does | Who |
| --- | --- | --- |
| Enter | Roll what the field holds | everyone, in the Dice panel's formula field |
| Up, Down | Go back through the formulas this device rolled, newest first, or forward again to what was being typed | everyone, in the formula field |
| Any tap or key | Show the result at once, then do its own job | everyone, in the Dice panel or a stat block's panel while your dice are in the air |
| Enter | Roll the parts, or take the typed numbers | DM, in the group save's damage field |
| Left, Right, Home, End | Pick another creature to roll for | everyone, in the Dice panel's creature tabs |
| ContextMenu, Shift+F10 | Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a focused roll button |
| Up, Down, Home, End | Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on | everyone, in roll options |

### Roll requests

| Key | Does | Who |
| --- | --- | --- |
| Enter | Send the request | DM, in Request a roll's DC or note field |
| Enter | Send the total you typed | players, in a roll card's Total field |
| Enter | Roll, with the bonus and extra dice you typed | players, in a roll card's Bonus or Extra dice field |
| ContextMenu, Shift+F10 | Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a request's focused Roll |
| Up, Down, Home, End | Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on | everyone, in roll options |

### Token and character fields

| Key | Does | Who |
| --- | --- | --- |
| Enter | Save the field and leave it | everyone, in a one-line field |
| Escape | Drop what you typed and leave the field | everyone, in a one-line field |
| Enter, Space, Down, ContextMenu, Shift+F10 | Open its rolls, the first one focused | everyone, on a focused ability box |
| Up | Open its rolls, the last one focused | everyone, on a focused ability box |
| ContextMenu, Shift+F10 | Show its one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a roll in an ability's rolls |
| Escape | From a roll's options, go back to the ability's rolls. From the rolls, close them back on the box | everyone, in an ability's rolls |
| Up, Down, Home, End | Move through the rolls or the choices | everyone, in an ability's rolls |
| ContextMenu, Shift+F10 | Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before | everyone, on a focused Death Save Roll in HP |
| Up, Down, Home, End | Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on | everyone, in roll options |

### Label, pin and light panes

| Key | Does | Who |
| --- | --- | --- |
| Enter | Finish the text, as Done does, or save a light's name | DM |
| Escape | Close the pane | DM |

### Dialogs

| Key | Does | Who |
| --- | --- | --- |
| Escape | Close it. A journal page or a monster with unsaved changes asks first | everyone |
| Tab, Shift+Tab | Move through its controls without leaving it | everyone |
| Page Up, Page Down | In Generate a dungeon, move Heights, Traps, Secret doors or Lit rooms to its next or previous mark | DM |

### Images

Choose an image, the stamp picker, New scene's Map image, Show a handout, and a scene's Map image or Add a phase with focus there. In a text field, only a copied image with no text.

| Key | Does | Who |
| --- | --- | --- |
| Ctrl+V (Cmd+V on a Mac) | Paste a copied image there. Choose an image also takes an https link | everyone |

### 3D model preview

The preview in a picture's 3D model sheet, which the 3D model button beside the picture opens.

| Key | Does | Who |
| --- | --- | --- |
| Left, Right | Turn the model a view left or right, 45 degrees | everyone, with the preview focused |

### Setup history

While this sheet has focus, outside text fields. Separate key presses wait for the next step. Held keys do not repeat.

| Key | Does | Who |
| --- | --- | --- |
| Ctrl+Z (Cmd+Z on a Mac) | Undo the next setup step | DM |
| Ctrl+Shift+Z (Cmd+Shift+Z on a Mac) | Redo the next setup step | DM |
| Escape | Close the sheet and return focus to its opener | DM |

## Look and accessibility

- A dark theme by default, and a light one in This device. In a room, buttons take your own member color, adjusted so they stay readable: on a light page the crest's yellow becomes a dark olive gold. The map and everything drawn on it, the pause screen, the dice tray, the table display and the dungeon generator's preview with its Reroll keep the dark look in both.
  - With reduced motion nothing fades between looks: a change shows at once.
- Names in a member's color (the Log and Recent rolls) are shifted until they read on the page, in both themes. Member color dots and swatches wear a thin ring so white and yellow still show on a light page. A row of swatches that stands among other rows (Pin color, Your color on the join page, the ask card and Members, and the Icons tab's Disk color) starts on the same edge as they do, with its chosen ring just outside it.
- Controls that float on the map, such as a computer's toolbar buttons and the map's own focus, ring in your accent on a dark halo, so the ring shows over any map art in either theme. As with the other focus rings, it shows after a key press, not after a tap or a click.
- On an iPhone's home-screen app, a light page keeps a black strip under the status bar, so its white text stays readable, over dialogs and sheets that fill the screen too.
- One font everywhere: the app draws its text, the names and numbers on the map included, in Inter, an open font that comes with it, so a row reads and wraps the same on an iPhone, an Android phone, Windows and Linux. Numbers that line up or change in place, such as HP, Initiative, rounds, dice totals, counts and the ruler's reading, keep every digit the same width. Inter is credited on the About page.
- The app's words follow the SRD 5.2.1's style: ability abbreviations in capitals (STR, DEX), and the game's terms capitalized where they name a rule, such as Initiative, Advantage, Hit Points, Short Rest, Critical Hit, Concentration, a Death Saving Throw, a 20 ft Sphere and 8d6 Fire. A modifier reads with a true minus (DEX −1), while a formula keeps the hyphen you type (d20-1). What you type stays as you typed it.
- Large touch targets, 16 px text fields so an iPhone doesn't zoom in, and room for the notch and the home bar.
- Icons with their names on hover and focus.
  - A button that is an icon alone, such as Close, Undo, a trash can for Delete or the arrows that move a row, shows its name beside it after half a second of hover, at once on keyboard focus, and on a touch held half a second, and a screen reader hears its name.
  - The name stays up a moment and a half after the finger lifts, until another name shows, since one shows at a time, and a hold that showed it never also presses the button, while Enter, Space and a screen reader still press it at once. A stepper that repeats while held, as the Height tool's 5 ft lower and 5 ft higher do, is the one exception: it steps from the moment the finger lands.
  - Where a mouse would learn an icon from its name but a finger cannot hover, as for Hidden, Locked and Duplicate in the token's action bar, a touch screen shows the words beside the icon.
  - In the token's action bar, on a pin, a light or a map label, and in the journal, Delete is a trash can alone until its first tap, then the trash can and its question. In the token's action bar the trash can keeps room for its question beside it, so the second tap lands where the first did on any screen.
  - One icon means one thing everywhere: Hidden from players is an eye struck through, Roll again two looping arrows apart from Redo, and Ping a radar apart from Pin.
  - The Menu's rows wear their icons, and the toolbar keeps its tools' names under their icons. Each panel has an icon of its own, in the side panel's tabs, on More and in its list, on the bar between two panels and in a phone's Panels list. Each group of the Token panel and a character's page starts with an icon before its name, and a folded group's summary gives way first, so the name and a button such as Take a shape keep their line.
  - In a fight, the tracker's and the party bar's condition chips show the same pictures as the map's chips, where a chip shows no number: exhaustion keeps its level, as "E2", and a counted effect such as Hex its letters and count. The turn timer wears a stopwatch, the turn card folds by the chevron before its title and closes by its x, and the time-up line and the line for an effect that ended start with the stopwatch or the effect's picture.
  - A token's panel reads "Hidden" with the eye struck through, its full words "Hidden from players" as the tag's tooltip and for a screen reader, and "Locked" with its padlock. New page, New encounter, New character and Add a companion start with a plus, and a character page's Delete with a trash can. The interface icons come from Lucide, credited on the About page.
  - Layout: The name sits just above or below its icon at every interface size, never wider than the screen.
- A screen reader's landmark list reaches the room's map, as the page's main landmark, and the options of the tool in hand, as a region named "Tool options".
  - On a phone, the row over an open panel that holds the token's bar and the fight's alerts is a region named "Token bar and alerts", "Token bar" or "Alerts" by what it holds.
  - A paired table display has one main landmark, around its map, its pills and its menu.
- In the side panel on a computer, each panel opens with its name as a heading that only a screen reader reads, so the panel's sections follow it in heading order.
- Buttons that show only a short label start their names with it, so speech input can say what is on screen: "Adv, Advantage", "Dis, Disadvantage", "Secret, Hide from players", the roll buttons ("STR +6, Strength save, proficient", "Initiative +2"), the top bar's "Search ⌘K" and "Esc, close search", and Home's "New, suggest another password".
- The newest roll's line in the Dice panel is named by its total, then its verdict and its label, in the order the page holds them, then "Show this roll in Recent rolls". Its dice are drawn for the eye only, so the name is the same however many fit the line.
- Respects the system's reduced-motion setting.
- In a room, the browser tab reads `RaccoonVTT · <room name>`.
- A click or tap outside a dialog closes it, except a handout or a picture from the Library.
- Take a shape reserves space for classic scrollbars in its creature list, so filtering a short or long list keeps the content at the same width.

## Backups and moving a room

- Room settings, Backup: "Download a backup" saves the whole room as one .zip file, with every scene, token, character, journal page and image, starter picks and their credits included. At most 4 an hour. It holds the Log's newest lines, not all of its history: Export in the Log saves that as text, and the server's nightly backups keep it whole.
- Home, "Import a room": "Import from a backup" makes a new room from that file, on this server or another, up to 95 MB. The server owner can import a bigger one from the command line. A backup whose images are more than a room may store on this server is refused whole, saying so. So is one with an image the server has too little memory free to read at the time, when a quieter server would have enough, which says the server is busy, and the app asks again on its own. From the command line it names that image and says to run the import again when the server is quieter. An image too large for what the server gives a decode even at rest is left out instead, so the room still comes back. A room imported from a backup file starts With the password, as a new room does, since Joining is not part of the file.
- A room backup carries its videos, and an import checks each one again. While animated maps are off, an import keeps each map's still image and skips its video. A video counts toward the room's storage. The DM's video upload must leave 32 MB of the room's storage free, while a player's upload needs only the room under its storage limit (see Images and art). An import needs only the room's storage.
- A backup carries the room's sounds while Include sounds is on (on at first), which says how much they add. Off, the backup holds no sound file and nothing about sound but Only DM devices play: no library, playlists or scene sounds. An imported room starts silent, keeps its sounds, playlists and scene sounds, checks each file again, and says how many sounds it left out. While sound files are off, a backup leaves sounds out and an import keeps nothing about sound but Only DM devices play.

## Running the server

For whoever runs RaccoonVTT. [docs/self-hosting.md](docs/self-hosting.md) has the setup steps, and [docs/operations.md](docs/operations.md) the commands for running it.

- It runs with Docker Compose behind any HTTPS reverse proxy or tunnel, such as Caddy, nginx or Cloudflare Tunnel, with no open ports unless you use the self-host file's `https` profile. An outbound proxy is its only way to the internet, for image search and imports from a link.
- **Published image**: each release is a signed image on Docker Hub for amd64 and arm64 servers. [Verify its signature with Cosign v3 or later](docs/self-hosting.md#verify-the-image). A host needs only `selfhost/compose.yml` and an `.env`, with an optional `https` profile that runs Caddy and gets the certificate on its own.
- **Signed release assets**: each GitHub Release also carries the tag's source archive and an SBOM of its packages, each with a keyless Cosign signature, and their SLSA build provenance. [Verify them with Cosign and the GitHub CLI](docs/releasing.md#verify-a-releases-assets).
- **Animated maps** are off unless the server's environment sets `ANIMATED_MAPS=1`. Read Cloudflare's terms on serving video before you turn them on ([docs/self-hosting.md](docs/self-hosting.md#6-if-you-use-cloudflare)). Off, the server refuses video uploads, serves no video and every map shows its still. While animated maps are off, a scene's existing videos stay for renaming, reordering and removing phases, and Undo still brings one back, but no new video can be added.
- **Sound files** are off unless the server's environment sets `ROOM_SOUND=1` ([docs/self-hosting.md](docs/self-hosting.md#6-if-you-use-cloudflare)). Off, the server refuses sound uploads, serves no sound and refuses ops that name a sound file. The Sound panel says so and keeps its built-in effects.
- **Turn alerts** (This device) are off unless the server's environment sets `TURN_ALERTS=1` ([docs/self-hosting.md](docs/self-hosting.md)), which needs a `ROOM_SECRET_KEY` of the server's own and an `https` public origin, and which the desktop app refuses. The alerts go out through the strict egress port to the four push services, which learn what This device says they do. Off, This device shows no Turn alerts, and each device drops its subscription and the app's service worker at its next room open.
- Google image search needs a SerpApi key. Openverse needs none. The Turnstile human check is optional.
- The strict egress port also allows `character-service.dndbeyond.com`, for the D&D Beyond import. Removing it from `docker/squid.conf` turns the link import off, and pasted JSON still works.
- **Nightly backups**: every night (at 04:00 by default) a backup copies the database and the images it needs, then checks the copy.
  - It copies each map video too, as a .webm or .mp4 file, and each sound as an .mp3, and a restore puts them back.
  - It keeps the newest 7 good backups and one from each of the last 4 weeks. A run that cannot finish deletes nothing, so the last good backup always remains, and every run leaves 2 GiB free on the disk.
  - One command runs a backup now, and another restores one. The backups live on the same disk as everything else, so copy them off the server now and then.
- **Admin page** at `/admin`, off until the server owner sets an admin password:
  - Storage: the image volume, the database, the images on disk, the images waiting for cleanup, and the last backup and the last good one. It warns when the last backup failed or no good one has run for 36 hours, when the database's disk is near or under its 2 GiB free-space floor, or when one room's log archive has grown past a room's storage quota. The warning names the room with the largest archive.
  - Every room with its size on disk, its whole log included, its images, last activity and whether it is loaded, sorted by last activity or size. A room's storage limit leaves its log out, so a long history never stops uploads or makes a room read-only.
  - Pin or unpin a room (a pinned room is never unloaded to make space), or delete one after typing its room ID.
  - It never shows what is in a room and cannot enter one. A session lasts 12 hours, and repeated wrong passwords close the login for a while.
- **Cleanup of unused images**: once a day the server deletes replaced scene thumbnails, and once a week image files nothing names. Deleted image files wait 48 hours first, so a backup that is running still finds them. Images in a room's library are deleted only by its DM (see Images and art).
- **Admin commands** on the command line list rooms, create a room past the daily limits, pin or unpin a room, replace a lost DM link, import a large room backup, and make the admin password's hash.
- The X-card leaves nothing in the app's data or its logs. The HTTPS front end's own request logs, such as a reverse proxy's access log or Cloudflare's, can still record each request's address, the X-card's included, as they do for every request.
