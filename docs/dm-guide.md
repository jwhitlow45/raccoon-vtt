# DM guide

This guide is for the DM who runs RaccoonVTT for their table. It walks you through the parts of the app a DM uses to build maps and run fights: what each tool does, when you would reach for it, and how the tools work together in a real session. For a complete list of everything the app can do, see [FEATURES.md](../FEATURES.md), and for every keyboard shortcut, press `?` in the app.

You can read this guide inside the app as well. Open the **Menu** and choose **DM guide** to open it in a new tab. Each panel the guide covers also ends with a small **Guide** link that takes you straight to the section about that panel.

You don't need most of the app on day one. Read the [DM quick start](dm-quick-start.md), run a session with it, and come back for the rest when you want it.

## Contents

- [Quick start](#quick-start)
- [Where things are](#where-things-are)
- [Use what helps your table](#use-what-helps-your-table)
- Making maps
  - [Scenes](#scenes)
  - [Several floors](#several-floors)
  - [Starter art](#starter-art)
  - [Pasting a picture](#pasting-a-picture)
  - [Lining up the grid](#lining-up-the-grid)
  - [Hex grids](#hex-grids)
  - [The map builder](#the-map-builder)
  - [Walls and doors](#walls-and-doors)
  - [Heights and stairs](#heights-and-stairs)
  - [The isometric view](#the-isometric-view)
  - [Difficult ground](#difficult-ground)
  - [Light and party vision](#light-and-party-vision)
  - [Weather](#weather)
  - [Fog](#fog)
  - [Generating a dungeon](#generating-a-dungeon)
  - [Map phases, imports and exports](#map-phases-imports-and-exports)
  - [Animated maps](#animated-maps)
- Running fights
  - [Monsters](#monsters)
  - [Encounters](#encounters)
  - [Tokens](#tokens)
  - [HP, damage and conditions](#hp-damage-and-conditions)
  - [Initiative](#initiative)
  - [Dice](#dice)
  - [Asking for rolls](#asking-for-rolls)
  - [Areas](#areas)
  - [The group save](#the-group-save)
  - [Uses and Legendary Actions](#uses-and-legendary-actions)
  - [Alerts during a fight](#alerts-during-a-fight)
  - [Measuring and movement](#measuring-and-movement)
  - [Mounts, familiars and dragging](#mounts-familiars-and-dragging)
  - [Traps](#traps)
- Deeper tools
  - [Outliner](#outliner)
  - [DM panel](#dm-panel)
  - [Letting players in by request](#letting-players-in-by-request)
  - [Turn alerts](#turn-alerts)
  - [Room limits](#room-limits)
  - [Characters and their stat blocks](#characters-and-their-stat-blocks)
  - [Companions](#companions)
  - [Ping, Look here and pins](#ping-look-here-and-pins)
  - [The table display](#the-table-display)
  - [Hosting from your computer](#hosting-from-your-computer)
  - [Music and sound](#music-and-sound)
  - [Time and the calendar](#time-and-the-calendar)
  - [The Log and its history](#the-log-and-its-history)
  - [Room settings for fights and maps](#room-settings-for-fights-and-maps)
  - [Undo, Redo and Setup history](#undo-redo-and-setup-history)
  - [When two people change the same text](#when-two-people-change-the-same-text)
- Scenarios
  - [A forest road ambush](#a-forest-road-ambush)
  - [A dungeon crawl in the dark](#a-dungeon-crawl-in-the-dark)
  - [A fight across heights](#a-fight-across-heights)
  - [A boss with Legendary Actions](#a-boss-with-legendary-actions)
  - [Spirit Guardians and a summoned companion](#spirit-guardians-and-a-summoned-companion)
  - [The party travels between scenes](#the-party-travels-between-scenes)
  - [A secret door and a reveal](#a-secret-door-and-a-reveal)
  - [A pit at the crypt's door](#a-pit-at-the-crypts-door)
- Reference
  - [Shortcuts](#shortcuts)

## Quick start

The [DM quick start](dm-quick-start.md) is a page of its own: five steps from an empty room to the end of a first fight. The [player guide](player-guide.md) takes your players from the link you send them to the end of a first turn. The notes here add to the DM's steps.

### Before the session

![The Home page's form for a new room: Room name, Your name and the suggested Player password.](dm-guide/home-create.webp)

- **The player password** the app suggests is three words, which you can read out to your players: it works with spaces for its hyphens and with capital letters. One of your own has 8 characters or more, and players have to type it exactly as you wrote it, unless it is three of the app's own words written the same way. You can change it later in the Menu, under **Members**, in **Player password**.
- **The DM link** is your way back into the room as the DM from a new device, and this browser stays signed in without it. If you lose it, a device still signed in as the DM can make a new one in the Menu, under **Members**, in **DM link**.
- **Turn alerts** reach a player whose phone is locked. If your server sends them, each player can turn them on for their own phone (see [Turn alerts](#turn-alerts)).

### At the table

- **A token that a player places** under fog goes on ground they have seen, or with the party, so it never opens a room nobody has reached. On an **Explore** map that still shows nothing, you place the first character yourself.
- **Players here**, in **Scenes**, marks the scene your players are on. To take them to another one later, open the three dots beside it and press **Move players here**.

Your players get some help of their own, so you can keep your eyes on the scene. A player who has just joined sees a notice over the map that says what to do next, with a button that does it: **Make your character** first, then **Place Thistle** once Thistle exists, and **Join the fight** if you started one without Thistle. Should Thistle die, it offers a place for the player's next character in the same way. Someone who would rather look around first can press **Dismiss**. In a room where only you make characters or place tokens, the notice sends the player to you instead, so expect to be asked. A player whose map stays all black is told why too, such as "It's too dark for Thistle to see. To carry a light, open Thistle's action bar in full and choose Light."

If you make a mistake along the way, **Undo** takes back what you did at the table or on the board, even a whole encounter you dropped on the map. Changes to a saved stat block, a scene's settings or the room's settings are taken back in **Setup history** instead, in the Menu (see [Undo, Redo and Setup history](#undo-redo-and-setup-history)).

If the server updates while you play, a page on older code reloads itself once. It shows "RaccoonVTT was updated. Reloading…", waits until your changes are saved and no new creature is still waiting on the server's answer, and then reloads. While you have [View as a player](#view-as-a-player) open, it waits until you leave the view, so a screen you share with your players doesn't switch to your own map.

It also waits while you are in the middle of something it would throw away, such as a map pin you are writing or a PDF that is still uploading. A notice then says "RaccoonVTT was updated. This page reloads once you send or clear what you typed." Some work waits in its panel while you look at another one, such as an encounter with changes you haven't saved, a message you have typed in **Chat** but not sent, a handout you have picked but not shown, or a new scene or character you have started to fill in. The notice then says what it is waiting for, as in "once you save or discard your encounter." After you make a scene, the page waits until you have finished lining up its grid and either moved the players there or pressed Not now, since a reload takes you back to the scene your players are on. Finish what you were doing, or press Reload now if you don't need to keep it. Your players see the same notice on their own pages.

A change a page on older code tries to add in the meantime may read "Not saved. This page is out of date. Reload it and try again."

## Where things are

The screen has three main parts: the **map** in the middle, the **toolbar** under it, and the **panels**, where most of the app's controls live. Where the panels appear depends on the size of your screen.

![The DM's screen on a computer: the map, the toolbar under it, and the side panel on the right with the party bar above the panels' tabs.](dm-guide/screen-computer.webp)

**On a computer** (a window 900 px wide or more), the panels are tabs in a side panel on the right. Each tab shows its panel's icon with its name under it. The tabs you use most come first, as many as fit, and **More** lists the rest, grouped under **In play**, **Run the table** and **Prepare**, each with its icon. A panel you open from More shows its icon and name there while it is open. When you want more room for the map, press **Hide panels**, the last button in the row of tabs (or the `S` key), and bring the side panel back with **Panels** in the toolbar. **Two panels**, at the top of the More list, splits the side panel so you can see two panels at once, such as Initiative open above a token's stats.

Above the tabs sits the party bar, which shows your players' characters with their HP, then the characters you've put [in the party](#a-character-nobody-plays-yet) that nobody plays yet. Tap a character there to jump to its token. A character with no token on the scene you are viewing turns gray, though its HP bar, its AC and its conditions keep their colors, so you can still check on it. Under it, next to "Not on this scene", **Place here** lets you tap the map to put its token down. Press **Party** to fold the bar down to a single line: the characters' names and HP in a strip that scrolls sideways when they don't all fit, followed by **Ask** for [asking the party for a roll](#asking-for-rolls).

![The DM's screen on a computer with the side panel dragged wider over the map: a bright line runs down the panel's left edge, Initiative's rows have room to spare, and Reset width stands just before Hide panels at the end of the tabs.](dm-guide/side-panel-width.webp)

**A wider side panel.** On a computer you can give the side panel more room for a long stat block or a busy fight. Drag the panel's left edge, where it meets the map, toward the map. A small handle sits halfway down the edge, and the edge lights up while you hold it. The panel grows to as much as 640 pixels, but never so far that the map is left with less than 600 pixels for your tools. To bring it back to its usual size, press **Reset width**, which appears just before **Hide panels** whenever the panel is wider than usual, or double-click the edge. The keyboard works too: Tab to the edge, then the left arrow widens the panel and the right arrow narrows it (hold `Shift` for bigger steps), `Home` gives it its usual width and `End` its widest. Your device remembers the width you chose. In a smaller window the panel draws as wide as there is room for and goes back to your width when the window grows again. While the map is narrow, the top bar tucks away the parts that no longer fit, such as the clock, in the order given under **The top bar** below.

**On a phone, or a tablet held upright**, press **Panels** in the toolbar to see the list of panels. Each panel opens as a sheet that slides up from the bottom to about half the screen, always to the same height, so the map stays in view above it and its Close is always in the same place. The message box in **Chat** and the **Apply** button of a group save wait at the foot of the panel, however little is above them, and they do in a computer's side panel too. The short handle at the top of the sheet shows that it moves with your finger, and it fills with your color and stretches as you pull, fully when a slow release would move the sheet. Swipe the sheet down to close it, from its header at any time or from anywhere on it once it is scrolled to the top. To give it the whole screen, press the small arrow just before Close (**Expand sheet**), or swipe the sheet up from its header. The same arrow, now pointing down, or a short swipe down brings it back to its usual height. To get back to the list from a panel you opened there, press the arrow at the left of its header (**All panels**), or swipe the panel to the right from anywhere on it. On a page inside a panel, such as Members in the Menu, the same swipe takes you back to the panel. A sheet that holds something you have typed and not yet saved, such as an encounter you are editing, springs back instead of closing, so a stray swipe never loses your words. Chat closes at any swipe, because it keeps what you were writing until you open it again. On a tablet held upright, the sheet keeps to the width of a dialog and sits in the middle of the screen. To save room, your setup tools (Add token, Pin, Trap, Map builder and Line up grid) are tucked behind **Setup** in the toolbar.

![A narrow window used with a mouse: Initiative open as a sheet from the bottom of the screen, with a small up arrow and down arrow on either side of the handle at its top.](dm-guide/sheet-arrows.webp)

**With a mouse or trackpad** on a narrow window, the same sheets show a small up arrow and down arrow beside the handle, which do what a swipe up and a swipe down do, and the handle itself drags with the mouse. Dragging the title or the words below it selects text instead, so the sheet moves only when you hold the handle.

The same care covers the other ways out. Say you are halfway through giving the ogre a condition, with the duration picked, and someone asks about the initiative order. Press another panel's tab, the sheet's close, `Escape` or your phone's Back, and the form asks "Throw away your changes?" where it stands. **Keep editing** leaves it as it was, **Discard** drops it and takes you where you were going, and the same press again counts as Keep editing. A tap on the map asks nothing: select another creature to check its Hit Points, select the ogre again, and the form is there as you left it. The longer forms, such as a new character, an encounter or a new scene, don't ask as their panel closes, because they wait for you until you open it again.

When you type on a phone, the field and the buttons that go with it rise to sit just above the on-screen keyboard, so the HP entry keeps its field and **Apply** in view and a sheet's field never hides behind the keys. Everything goes back once the keyboard closes.

![The DM's panel list on a phone, grouped under In play and Run the table, each panel led by its icon, with Sound and Time starting below DM and Scenes.](dm-guide/screen-phone.webp)

![This device on a phone, Sheet handle: the choice Ringed tail in a menu, and under it a strip that previews the handle at the top edge of a sheet.](dm-guide/sheet-handle.webp)

**This device** keeps the settings that belong to the phone or computer in front of you. Its first row, **Features**, hides the parts of the app you don't use (see [Keeping the app simple](#keeping-the-app-simple)). Under it, a setting that is on or off is a switch, such as **Low power**, and the others fold: **Interface size**, **Theme**, **Map**, **Sounds**, **Rolls** and **Sheet handle**. A folded one shows its current value at the end of its line, such as "100%" for Interface size or "Dark" for Theme, so you can see how things stand without opening anything. **Sheet handle** picks the look of the handle on a phone's sheets, with a preview under the choice: **Ringed tail** (the default), **Bandit mask**, **Paw beans**, **Scroll rod**, **Rune divider** or **Plain pill**. **Low power** saves battery on a long session. It draws the map at a lower resolution, so text on it looks softer, keeps weather and animated maps still, skips small animations and shows rolls without dice. **Turn sound** plays a short chime when your turn comes and a trap's sound when one goes off, both even while the device is muted, and an Android phone also vibrates on your turn. **Say token moves**, on at first, has a screen reader say where each creature or object moves, such as "Goblin 2 moved to D6." Turn it off when a busy map says too much. Hit points and life changes are always said.

**Larger text, if you need it.** **Interface size** scales the bars, the panels and the names and marks on tokens. It offers 85%, 100% (the default), 115%, 130%, 150% and 200%, and the map keeps its own zoom, which you change by pinching or with the wheel. A room keeps the browser's page zoom off so that a pinch moves the map, so this setting is how you enlarge the room itself. The home page, the join page and the DM link pages take the same size, and the **Interface size** button at the top of each sets it, so you or a player can enlarge the app before joining a room. Those pages and this guide also zoom when you pinch them. A phone held upright shows 150% from 370 px of screen width, and a tablet or computer shows 200%. A screen too small for the size you picked shows the largest one that fits, never under 130%, so a phone turned sideways shows 130%. On a laptop, 200% lays the room out as on a large phone held sideways: the panels open from **Panels** in the toolbar, and your setup tools stand behind **Setup**. Your choice stays checked, and a line under the sizes says when the room shows another one: "This screen is too small for 200%, so the room shows at 150%." On a computer, if you want finer steps than the six sizes, keep Interface size at 100% and use the browser's zoom instead (`Ctrl` and plus, or `Cmd` and plus on a Mac). Browser zoom shrinks the window in the page's own units, so a step of it can also show a smaller Interface size at the point where a size stops fitting.

**A light page, if you prefer one.** In **This device**, **Theme** picks **Dark** (the default), **Light** or **Auto** for this device, and the map stays dark in all three. Auto follows the light or dark setting of the phone or computer itself and changes with it. The choice is yours alone: each player picks their own, and the table display always stays dark. The fog, the dice as they roll and the pause screen keep their dark look too, so the map reads the same on every device at the table. A guide open in another tab turns with the room.

![This device on a computer in the light theme: the Features row at the top, then Interface size, and Theme open with its help and its three choices, Dark, Light and Auto, with Light chosen, beside the dark map.](dm-guide/theme.webp)

**The toolbar** holds eleven tools. On a computer, each one has a key:

- **Select** (`V`), **Ruler** (`R`), **Area** (`A`), **Fog** (`F`), **Draw** (`D`) and **Ping** (`P`).
- Your setup tools: **Add token** (`T`), **Pin** (`M`), **Trap** (`X`), **Map builder** (`B`) and **Line up grid** (`G`).

When you pick a tool, its options appear in a row just above the toolbar, and anything that doesn't fit in the row waits behind **⋯** (More options). On a very short screen, such as a phone held sideways at 130%, the toolbar makes room for the options by showing just **Select** and the tool you used last, and a second tap on that tool opens all of them. If the row is in your way, tap the tool you are using again to hide its options. The tool stays in use, and another tap brings the options back. Above the row, a line tells you what the tool is doing or what it found. While the app is still working something out, such as a long walk or a search for a map's grid, that line says so in muted words beside a small spinner, such as "Finding the way…", and keeps its place, so nothing on the map jumps when the answer comes. Something that didn't work, such as "No grid found.", reads in the warning color.

**Tap or click.** A device whose main pointer is a mouse or trackpad words the app's lines with "Click" where a phone says "Tap": "Click again to delete", "Click the caster.", "Click anywhere to start the sound." This guide quotes the phone's words and adds the mouse's where a line is one you will need to find. A name keeps the words you gave it, so a pin page called "Tap Room" stays as it is.

**Buttons that ask twice.** **Clear all** in Draw, **Fog all** and **Remove all fog** in Fog, **Clear build** in the map builder and a stamp's **Delete** change nothing the first time you press them. The button turns red and asks in its own words, such as "Fog all?", and the second press does it. A double tap only asks: the second press has to come half a second or more after the first. If you don't press again within a few seconds, it goes back to what it was. The question comes up in the button itself, so nothing around it moves.

![A narrow window used with a mouse: the Fog tool's More options pop-up open, with Draft and Live, then Fog all turned red and asking "Fog all?", and Remove all fog below it, which asks the same way when pressed.](dm-guide/armed-confirm.webp)

**Buttons tell you their keys.** On a computer, rest the pointer on a button, and its name appears with its key, such as **Fog (F)**, **Change the view (I)** or a token's **Hidden (H)**. A few buttons carry the key in their own words: the View menu's **Turn left (Q)** and **Turn right (E)**, and the Outliner's **Search the scene (/)**. If you move a key to another one in the shortcut list, the buttons name your key instead. A phone or tablet shows the keys once you press one on a keyboard joined to it, and from then on it names them all, as a computer does.

**Gray means "not right now".** A control you can't use at the moment is drawn in gray, and so is everything on a page that is waiting for something, such as a roll request while it sends, a class resource or a journal page while it saves, a pin while its **Done** goes through, or a group save that is checking with the server or has lost its connection. A menu opened from such a page grays its choices too, and they do nothing. The words that say how things stand keep their colors, so you can still read the page while you wait, and everything comes back once the wait is over.

**The top bar** holds **Undo** (`Ctrl+Z`) and **Redo** (`Ctrl+Shift+Z`), the two curved arrows (with Cmd in place of Ctrl on a Mac), which take back your own play and board changes one at a time and put them back again (saved definitions have their own history in the Menu, see [Undo, Redo and Setup history](#undo-redo-and-setup-history)). Beside them, **View** chooses whether your device shows the map from straight above or tilted, in the [isometric view](#the-isometric-view), and **Fit the map to the screen** (four corners, or the `0` key) brings the map back when you have panned or zoomed it out of sight. A large scene opens close enough to read the names, on the party or, in a fight, on whoever is acting, and the same button shows you the whole map. The speaker, right of the Now playing chip, is this device's volume: its icon shows muted, low or loud, and pressing it opens the volume controls (see [Music and sound](#music-and-sound)). `U` mutes or unmutes your own device at once, without touching what the players hear. On a computer, and on a tablet or an Android phone held sideways, **Full screen** (`W`) gives the whole screen to the room. Press it or `W` again to leave. Where the bar has no room for the button, as on a phone held upright, **This device** in the Menu has the same switch.

The speech bubble at the end of the bar is **Chat**. It is there on every screen, for you and for your players, so anyone can answer in one press, and it counts the messages you haven't read. On a computer Chat opens in the side panel with the cursor in the message field, so you can start typing at once, and pressing the bubble again brings back the panel you had there. On a phone it opens as a sheet, and a second press closes it.

Beside the room's name sit the **DM** chip, which opens a menu of the things you reach for during play (see [The DM menu](#the-dm-menu)), and **Players see black** while the screens are dark. As the bar fills, it gives up parts in a fixed order and gets them back as soon as there is room, and nothing it gives up is lost. On a computer the words beside **View**, **Fit the map** and a player's **Find my token** go first, and their icons stay. On a phone held sideways, or a laptop at 200%, a fight's turn strip first moves to a band of its own under the bar while the screen has the height for it. **Search**, **Now playing** and **Floor** shrink to their icons, the **DM** chip to its dot, and a fight's next faces drop. The clock chip and then **Now playing** move into the DM menu, the **Phase** menu leaves for the DM menu's **Map phase**, and **Full screen** for its switch in **This device**. **View** and **Floor** go next and then the speaker, and all three lead the DM menu under **This device**. In a fight the turn chip then cuts the acting creature's name, and last of all **Redo** moves to the top of the DM menu, as it does on a small phone at a large interface size. On your phone, parts also make way for the room's name when it would be cut to a few letters. While the screens are dark, **Players see black** becomes a crossed eye in the **DM** chip's place, which opens the DM menu with **End the blackout** at its top.

**The Menu** panel starts with the X-card. Under it come three groups. **You** holds **This device**, **This room** holds **Copy player link**, **Members**, **Room settings** and **Setup history**, with the **View** and **Floor** rows once the top bar has folded them in and **Unsaved writing** while something you wrote hasn't been saved (see [When two people change the same text](#when-two-people-change-the-same-text)), and **Help** holds the **DM quick start**, the **DM guide** and **About** (a player's has the **Player guide** in place of both). **Leave room** stands last, and asks first when leaving would lose something, such as a new character you haven't created yet or a file still uploading.

These are the panels a DM uses most for maps and fights:

- Under **In play**: **Token**, **Initiative**, **Dice**, **Journal** and **Areas**. On a phone, **Party** is here too.
- Under **Run the table**: **DM**, **Scenes**, **Sound** and **Time**.
- Under **Prepare**: **Monsters**, **Encounters**, **Characters**, **Outliner** and **Library**.

**Sound** and **Time** are what the whole room shares at the moment. **Sound** runs the music, the background sounds and the effects, and **Time** keeps the in-game clock. Sound comes before Time because you reach for it every scene: on a computer it stays among the side panel's tabs when the panel is widened to 640 px, while Time waits under **More**. With a clock running, a chip in the top bar opens Time too. Weather has no panel of its own: it belongs to a scene, so you set it in the scene's settings in Scenes, and you see it on the map.

The DM panel, Scenes and This device all fold their sections the same way. Tap a section's name to fold it or open it again, and your device remembers. When something sends you to a folded section, such as a pasted picture meant for a new scene, it opens by itself.

**Tabs you keep.** If you keep reaching into **More** for the same panel on a computer, open **This device**, open **Tab row** and press the panels that don't need a tab. Every panel starts with a check but **Chat**, which has its button in the top bar. Check it to give it a tab as well. Nothing else changes until you take a check away, and the row then fills with the panels you left in. A player has the same list for their own panels. Where your Interface size opens the panels from **Panels** instead, as 200% does on a laptop, you can still set the list, and the tabs follow it once a smaller size brings them back.

### Keeping the app simple

The parts your table leaves out can leave your screen too. Open **Menu**, **This device**, **Features**, and turn off each part you don't use: its tools, panels, keys and search results go from this device, and nothing changes for anyone else or for the game. If you hide Sound, your players still hear the music you start, and if a player hides Spell slots, their character keeps the slots you can see and spend.

![The Features page on a phone: Find a part, the Characters group folded and reading All shown, and the Tools group open with a switch for each tool, Ruler, Areas and Draw the first of them.](dm-guide/features.webp)

The page lists up to 24 parts, 17 on a player's page, in five groups, **Characters**, **Tools**, **Maps**, **More panels** and **Visuals**, and **Find a part** finds one by its name or another word for it, such as "hit dice", "music" or "iso". **Start from** gives you two quick choices: **Everything**, and **Simple**, which keeps the map, tokens, monsters, fog, dice and turns, with Ruler, Areas, Draw and Ping. Your players have the same page, and on a player's phone **Simple** keeps their character's HP, conditions and rolls, turns, Ruler and Ping, so the one who finds a busy phone screen hard to read can trim it while the rest of the table keeps everything. Your choices hold in every room on this device, kept apart for the times you play rather than run the game.

A part you hide never goes far. Where it lived, a quiet line reads "Hidden on this device:" with a **Show** button, and the search finds "Show Spell slots" for any part you hid. A hidden tool comes back from **Hidden tools** in the toolbar, an eye struck through with a count beside it (labeled **Hidden** on a touch screen). A hidden part's keys rest with it, so with Ruler hidden, `R` does nothing until you show it again. A prompt that needs your answer still reaches you, such as a trap going off or a save request, and the parts every game needs, such as dice, Initiative and the X-card, always show: the page lists them under **Always shown**. [View as a player](#view-as-a-player) and the table display show every part, whatever your device hides. **Reset all** brings everything back, on a second tap.

### Finding anything

When you can't remember which panel holds a setting, press `Ctrl+K` (`Cmd+K` on a Mac) and type what you want. The top bar's **Search** button opens the same search, and on a phone so does the field at the top of the **Panels** list.

![The search open over the map with "init" typed: the Initiative panel, Start a fight and the settings that name Initiative, each row with its kind and where it lives, and Move, Go or do and Only go there along the foot.](dm-guide/search.webp)

Type a few words in any order, such as `rest long` or `black out`, and the list ranks itself as you type. **Enter** takes the first row. Short forms work too (`hp`, `init`, `lr`), and so does a slip or two in a long word. Panels, settings, keys, the tokens on your scene, characters and their fields, conditions, scenes, monsters, playlists, journal pages and the DM menu's items are all in it. With the field empty it lists the last five things you picked on this device under **Recent**, and under **Suggested** what usually comes next: **Next turn** in a fight, **Start a fight** before one, then handouts, the blackout, a Long Rest and Sound.

A row that names a place takes you there. The panel opens, the fold that holds the setting opens for now, and the control takes focus with a ring around it, so you see which one it is. A row that names an action does it through the same button you would have pressed, so its confirmation and its Undo are that button's own. **Shift+Enter** only goes there, which is how you look at a setting before you change it. Type a formula such as `2d6+3` and the first row rolls it.

Your players have the search too. It finds only what their own screens already hold, such as their character, the Dice panel and the tokens they can see, so a hidden monster or one of your settings never turns up in it.

## Use what helps your table

The most important rule at any table is that everyone has fun, you included. If a part of the app doesn't help your table, leave it out, for good if you like, not only while you learn the basics. None of the parts below is needed for a good session.

- **The map builder.** A map image is all you need. Build a map when you want walls, doors and heights that the app knows about, so they can block movement and sight.
- **Party vision and light.** Fog that you reveal by hand works on its own. Party vision goes a step further: the app works out everything the party's creatures can see, by their senses and the light, and shows that shared view to every player. It needs walls to block that sight, so it pairs with a built or imported map. Sight for each player goes one step further again, for a table that enjoys keeping secrets from one another, and most tables never need it.
- **The isometric view and hex grids.** The flat map from above is all you need, on squares. Isometric is there for the maps where height matters, and hexes for the maps drawn on them.
- **Several floors.** A scene for each level of a tower works, and you move the players from one to the next. Reach for floors when the party splits between levels or a fight runs up a staircase, since everyone then stays in one tracker.
- **The dungeon generator.** Drawing your own maps, or using a starter map, still works. The generator is there for the night you need a dungeon quickly, and everything it makes you can still change by hand.
- **Weather, music and the clock.** Describing the rain, playing music from your own speaker and keeping the date in your notes all work. In the app, weather and sound reach every screen at once, and the clock counts the hours of a journey, a rest or a spell for you.
- **Encounters.** Placing monsters straight from the Monsters panel works fine. Encounters let you prepare fights ahead of time and check them against the XP budget.
- **Roll requests, the group save and roll options.** Your players can roll their own dice and tell you the total.
- **Uses and class resources.** You can count a dragon's Legendary Actions or a barbarian's Rage on paper, as you always have. The cards that come up at the start of a turn only ask: nothing happens unless someone answers them.
- **Turn alerts.** Players who keep their eyes on the table need no notification, and each player turns them on or leaves them off for their own phone (see [Turn alerts](#turn-alerts)).
- **Areas.** Areas first come up when someone casts Fireball, and you can leave reminders, height and the group save until you need them.
- **Traps.** A hidden monster or a line in your notes can stand in for a trap. The Trap tool is for a pressure plate that goes off by itself when a token walks onto it.
- **Attach.** Until someone rides into battle, you can move a horse and its rider one after the other. Attaching them saves the second drag, and the app then runs the mount's turn by the mounted combat rules.
- **The walking ruler and difficult ground.** Dragging a token already counts the rubble you painted and, while **Walls and ledges block players' moves** is on, walks it around walls. Mark more difficult ground, or measure a walk before anyone moves, when your maps call for it.
- **Opportunity Attack notices.** Watching reach by eye works as it always has. The notices only remind you whose reach a walk leaves, and one switch in Room settings turns them off (see [Opportunity Attacks](#opportunity-attacks)).
- **Map phases, Universal VTT imports, the Outliner, the table display, pins, handouts and companions.** Pick each up whenever you want, once the basics feel familiar.

Once you know which parts your table leaves out, you can take them off your screen as well, and each player can do the same on their own phone (see [Keeping the app simple](#keeping-the-app-simple)).

# Making maps

This part covers everything you do to get a map ready before the players see it: scenes and their floors, the starter art that comes with the app, the grid, the map builder, walls, heights, the isometric view, difficult ground, light, weather, fog and the dungeon generator. Read it while you prepare a session, and come back to a section when you want a map to do something new. Traps are part of preparing a map too, but they matter most once they go off, so they have their own section under [Running fights](#traps).

## Scenes

A scene is one map, together with its image or build, its grid, its fog and the tokens on it. A room can hold up to 50 scenes, and each floor of a scene counts as one. The **Scenes** panel (DM only) lists them, makes new ones, and holds the settings of the scene you are viewing.

![The Scenes panel: the scene list with thumbnails, Players here on the crypt, and three dots beside every scene.](dm-guide/scenes-panel.webp)

Each row tells you whether the scene has a map image, its size and whether its fog is on, such as "Map, 30 × 20, fog on", or "Grid, 30 × 20, fog off" for a scene with no image. The size is in squares, or on a hex scene in the whole hexes it holds, such as "30 × 22 hexes", the same count its **Size and view** settings give.

**Viewing a scene and moving the players.** Tapping a scene's row shows that scene to you alone. The players stay where they are, so you can prepare the next scene while they play this one. When you are ready to bring them along, open the three dots beside the scene and press **Move players here**. Every player is sent there, and the scene's row is then marked **Players here**. If fog is off on that scene, or no one in the party there can see, a question under the row comes first, and **Move anyway** goes ahead.

When you make a scene, copy one or import one, you see it and your players don't. A notice over the map tells you so, such as "Only you see Crypt level 1. Players are on Battle mat." With a co-DM in the room it says "Only DMs see" instead. Press **Move players here** to bring them at once, or **Not now** to go on preparing. The notice doesn't return after that, and **Move players here** is still in the scene's three dots when you are ready.

Moving the players moves their view, not their tokens. Once they arrive, the notice names the characters who have no token on the new scene. Press **Place their tokens** and tap the map, and the whole party stands there side by side, with no wall between any of them and your tap. When the space there is too small for everyone, those left over share the square you tapped. A character too large to fit there at all isn't placed, and a line says so, such as "No room here for Bree." One **Undo** takes them all back. You can also place them one at a time with **Place here** in the party bar, or let the players place their own with **Place my token**, which goes near the middle of what each player looks at, on ground they have seen (see [At the table](#at-the-table)). The tokens on the old scene stay where they were, companions included, so you can go back to it as you left it. Before the move goes through, the app warns you if the players would see the whole map (because fog is off) or nothing at all (because party vision is on and no character there can see).

### Making a scene

Press **New scene…** under the list of scenes, then pick the kind of scene you want:

- **Battle mat**: a blank grid with a background color. On squares, set **Squares across** and **Squares down** (30 × 20 by default, up to 200 each). On hexes, the same numbers are **Across** and **Down** under **Size in 5 ft steps**, with the distance taken from your room's setting. They measure the scene's width and height, and the words beside its name tell you how many whole hexes fit inside, such as "30 × 22 hexes".
- **Map image**: pick an image (JPEG, PNG, WebP, GIF or AVIF, up to 32 MB) and press **Upload and create**. Your browser converts an AVIF to WebP before it uploads it. If you leave the name blank, the scene takes its name from the file. The scene is sized to the whole squares the image covers. To reuse an image already in the room, choose it under **Or use a map already in this room** instead, or press **From starter packs** to start from one of the maps that come with the app (see [Starter art](#starter-art)). On a phone, **New map image** behind **Setup** in the toolbar opens this form with Map image picked.
- **Builder**: an empty 40 × 30 scene that opens the map builder straight away.
- **Dungeon**: a Builder scene that the app draws for you. Name it, choose what players see and its grid, then press **Generate a dungeon** (see [Generating a dungeon](#generating-a-dungeon)).
- **VTT file**: a Universal VTT file from another map tool, with its walls, doors and lights. See [Map phases, imports and exports](#map-phases-imports-and-exports).

What you fill in stays while you look something up in another panel or on the map, and **Scenes** opens on it again until you create the scene or press **Cancel**.

A map's file name can tell the app its scale. Name the file `crypt_30x20.jpg`, for example, and a square scene comes out 30 by 20 squares. A hex scene reads the same name as 30 hexes across and 20 down, but only when the image is cut to the edge of that many hexes, with no margin around them. For hex rows, that means the map is 30 and a half hexes wide, since every other row stands half a hex out, and hex columns work the same way turned on their side. If the counts don't fit your scene's grid, the name sets no scale. A map with extra margin around its hexes is better lined up with **Line up grid** (`G`). Without a usable size in the name, the app guesses about 30 squares along the image's long side and opens **Line up grid** so you can correct the guess, check a grid the app found, or fit one yourself.

Every kind but the VTT file has a **Grid** row: **Squares**, **Hex rows** or **Hex columns**. A Battle mat or a Map image starts on your room's choice (see [Hex grids](#hex-grids)), and the row changes it for the one scene you are making. A Builder scene, a Dungeon and a starter map start on squares whatever the room says, because the builder's tools and the starter art are drawn on squares. You can still pick hexes for them in the row. The line under it says what the builder can do on hexes, and that painted ground needs squares. A starter map on hexes drops its measured square grid and opens **Line up grid**. A VTT file always makes a square scene, and its summary says so when your room starts new scenes on hexes.

### What players see on new scenes

A new scene starts under fog for the party to explore, under fog for you to reveal by hand, or in plain view, and your room makes that choice so you don't have to set up each scene. In the Menu, open **Room settings** and find **New scenes** at the end. **Players see on new scenes** is **Explore**, **Reveal by hand** or **Everything** (see [Light and party vision](#light-and-party-vision) for what each one means), and a new room starts on Explore. A room made before this setting existed shows **As before** until you pick one, which keeps the old starts: maps and builder scenes under fog, battle mats without. Once you pick, As before goes away.

Two kinds of scene start otherwise. A map image or a starter map starts on Reveal by hand even when the room says Explore, because a fresh image has no walls yet, and party vision would show the players the whole picture at once. The line under **Explore** warns you of it before you pick it. And the battle mat a new room comes with starts on Everything, so players who join see the mat rather than darkness.

For one scene, the new scene page has its own **Players see** row under the grid. It starts on the room's choice, and you can pick any of the three. The fourth option, **Like** followed by the name of the scene on your screen, copies that scene's setup instead: its fog, its party vision with the light and Sight, and whether walls stop players' moves. The line under it says what it will copy, such as "Explore, Dark, Per player, players' moves blocked". So when the party goes down a stair to the next level of the same dark dungeon, make the new level with the first one on your screen, pick **Like**, and it starts exactly as dark.

The new scene still gets the automatic walls that suit its kind, so a map image keeps walls around floor only, whatever the scene you copy uses. Like copies the scene as it is when the new one is made, after the upload. If that scene is deleted while your map uploads, the new scene starts on your room's choice instead, and a message says so.

![The New scene page with Map image picked, the image chosen and the name Forest road, the Grid on Squares, and Players see on Reveal by hand under Explore.](dm-guide/scenes-new-map.webp)

### A scene's settings

Below the scene list (**All scenes**) and **New scene**, the panel shows the settings of the scene on your screen, under **This scene**. The **Scene name** comes first, and players can see it, so don't name a scene after a surprise. Everything else sits in groups that fold. **Floors** comes first and picks which floor the groups below it set (see [Several floors](#several-floors)). The rest follow, with the settings you change during play first and the ones you set up once below:

- **Light and weather**: the scene's **Light**, **Light per phase** on a map with phases, and then its weather. They are the two things you are most likely to change in the middle of a session. See [Light and party vision](#light-and-party-vision) and [Weather](#weather).
- **Scene sound**: the music and background sounds the scene starts when you move the players there, with **Play it**, **Use what's playing**, **Use silence** and **Clear**. It shows while your server offers sound files. See [Music and sound](#music-and-sound).
- **Fog and vision**: **Players see**, **Sight** and who lends the party sight, the **Switches** fold with the Fog and Party vision switches, and **Copy to other scenes…**. Everything that decides how much of this scene your players see is here. See [Light and party vision](#light-and-party-vision).
- **Map image**: **Add a map image**, or **Replace map image** and **Remove map image** once the scene has one, and then its **Map phases** (see [Map phases, imports and exports](#map-phases-imports-and-exports)).
- **Grid**: **Grid lines**, **Grid color**, **Opacity** and **Line width**, then **Grid shape** (see [Hex grids](#hex-grids)), plus, on a map image, **Line up the grid**, **Find the grid** and **Square count**.
- **Walls and movement**: **Walls and ledges block players' moves**, which is on for new scenes. While it is on, a player's token walks around walls, closed doors and ledges the party has seen, and stops only where there is no way around. Your own moves are never stopped. See [When walls stop a move](#when-walls-stop-a-move). Then **Automatic walls**, **Open the builder** and **Clear the build**.
- **Size and view**: **Size in squares**, the **Background**, the **Starting view** and the **Suggested view**. **Save current view**, under Starting view, saves the way the map is framed on your screen right now as the view the scene opens with for everyone. **Suggested view** is **Top-down** or **Isometric**: see [The isometric view](#the-isometric-view).
- **Export**: **Export as image…** and **Export as VTT file…**. See [Map phases, imports and exports](#map-phases-imports-and-exports).

Tap a group's name to fold it or open it again. A folded group tells you what it holds at the end of its row, so you can read a scene without opening anything: Light and weather shows the light and the weather, such as "Dim · Heavy rain · Strong wind", Scene sound the names of what it plays, or "Silent", or "None of its own", Fog and vision what players see, such as "Explore", Map image the image's size, Grid its shape and the size of a square, Walls and movement whether walls block players' moves, and Size and view the scene's size. An image on its way, or a square count you typed and haven't applied, shows there too.

Only Light and weather starts open, so the settings you reach for during play sit right under the scene's name. Each group then stays the way you left it on that device, on every scene and the next time you open the room. Folding a group never interrupts anything in it: an image still uploading carries on, and squares you typed but haven't applied are still there when you open it again.

![The forest road's settings: under This scene, the scene's name, then every group, all of them folded by hand, from Floors to Export, each with its icon and what it holds, such as "Reveal by hand" for Fog and vision and "30 × 20 squares" for Size and view.](dm-guide/scene-settings-folded.webp)

![The forest road's Map image group open: a 2100 × 1400 px image with Replace map image, Paste an image and Remove map image, then Map phases with the Day phase showing now and the ways to add another, and the Grid group folded under them.](dm-guide/scene-settings-map.webp)

If you replace the map image of the scene the players are on, they see the new image as soon as it uploads, so the app asks you to confirm first.

**Copying and organizing scenes.** Each scene's **⋯** menu (More for the scene) holds **Duplicate…**, **Move to folder…**, **Update thumbnail** and **Delete scene…**, which asks first. A duplicate always copies the map, its phases and the build, and lets you choose what else comes along: **Monsters, NPCs and objects** (on to begin with), **Player characters**, **Fog**, and **Drawings and placed areas**. Folders fold away with a tap, and players never see your folders or thumbnails. **Rename folder** stands at the end of an open folder. To change the order of the list, press **Reorder** at the top and move scenes and folders up or down.

**Move to folder…** opens a list of your folders with **No folder** and **New folder** at its end. Pick one, or type the new one's name, and press **Move**. Until you have a folder, it asks only for the new one's name.

**Delete scene…** opens a question, such as "Delete The forest road?", with **Cancel** and **Delete scene** under it. The scene's tokens, drawings, build and fog go with it, and a room's last scene cannot be deleted. When your players are on the scene, the question also says so: "The players are on this map. Delete it and leave them with no map?" Neither button is chosen for you as the question opens, so a stray Enter deletes nothing. Say yes and the players wait with no map ("Waiting for the DM to pick a scene.") until you move them, and **Undo setup** brings the scene back with them on it. This is the way to clear a map that is taking up room the table needs, though usually you will simply move the players on first. An **Undo setup** or **Redo setup** that would take away the players' scene is refused and asks you to move them first, a **Redo setup** of that delete after **Undo setup** put them back included. That refused **Redo setup** step is gone, so once you have moved the players, delete the scene again if you still want it gone. If you moved them there yourself and the move is still in your Play history, **Undo setup** names it instead, "Undo the play step first: moving players to the scene Tavern.", since undoing it takes them off the scene.

Feet per square and the rule for diagonals aren't scene settings: they apply to the whole room. You'll find them under **Menu**, **Room settings**, **Grid and distance**.

## Several floors

A tower, a keep or a cellar under an inn is one place on several levels, and a scene can hold it as several floors. These floors are the levels of a building, not the floor the Map builder paints, such as Stone or Wood, which is the ground of one map. Each floor has its own map, build, fog, light, weather, tokens and traps, and all of them share one place in the Scenes list, one grid and one budget of 500 tokens and 200 areas. A scene holds up to 8 floors. Reach for floors when the party splits between levels, or when a fight crosses a staircase and everyone should stay in one tracker. A party that always moves together is simpler as separate scenes.

![The Floors menu open on the DM's screen: Attic and Upper floor not reached yet, Ground floor with the players there, Upper floor marked as the floor on screen, and Floor settings under the list. The party panel says On Ground floor for both characters.](dm-guide/floors-menu.webp)

### Building floors

**Floors** is the first group in the scene's settings, under **This scene**. It lists the floors top first, and each row says where the players stand: **Players here** on the floor they start on and on any floor an unhidden party member stands on, **Reached** on a floor they have been on or you have shown them, and **Not reached yet** on the rest. The floor on your screen wears an **On screen** tag. **Add a floor above** and **Add a floor below** put a new floor beside the floor on your screen. The new floor copies that floor's size, background, grid, light and what players see, and starts with no map, weather or scene sound, so you can build it from nothing. The first floor you add also names the scene's own floor **Ground floor**.

![The Floors group open in the Scenes panel: Attic, Upper floor with its On screen tag, and Ground floor with the players, then the Map row with Blank, VTT file and Dungeon, Add a floor above and Add a floor below, and Light and weather under them.](dm-guide/floors-settings.webp)

Tap a floor to open its page. It sets the floor's **Floor name**, its **Height above the floor below** (5 to 50 ft in steps of 5, and 10 by default, which the cost of a climb on stairs and ladders reads, and not on the lowest floor), **Show to players** or **Hide from players**, **Move up** and **Move down** in the stack, **Go to this floor** to put it on your own screen, and **Remove floor**, which asks for a second tap and takes everything on that floor with it. Every other group in the settings, Light and weather, Fog and vision, Map image and the rest, sets the floor on your screen, and a line under **This scene** says which: "The groups below set Upper floor."

Some buttons stay off, with the reason under them. **Remove floor** is off on the floor the scene was made with ("Tower was made with this floor. Delete Tower from its menu to remove every floor."), on the floor the players start on and while a party member stands on the floor. **Hide from players** is off on the start floor too, and while a party member stands on a floor of the players' scene, since it only exists to close a floor you opened by mistake. A party member on a scene you are preparing in private opens nothing, so there Hide stays on. The scene's grid shape is fixed while it has more than one floor, so every floor stays square for square with the others.

In the Scenes list the tower is one row, "Tower · 3 floors". **Delete scene** asks "Delete Tower and its 3 floors?", **Duplicate** copies them all, and **Move players here** starts the players on the floor you are looking at.

### A floor from a file or a dungeon

A cellar you mean to draw yourself starts well as a blank floor. A level that already exists as a map file, or one you would rather have laid out for you, starts better from its source. **Map**, under the floor rows, picks what **Add a floor above** and **Add a floor below** make: **Blank**, **VTT file** or **Dungeon**. It starts on Blank each time the group opens, so a press meant to add an empty floor never opens a file picker.

![The Floors group of Tower on the DM's screen, with Map on VTT file and its help line under it, above Add a floor above and Add a floor below.](dm-guide/floors-map-choice.webp)

**VTT file** takes a Universal VTT file from Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog. Press an add, choose the file, and "Import a floor above Ground floor" opens on it. **Floor name** starts as the file's name cut to 40 characters, which a long file name may want shortened. **Add the floor** brings in the map at the file's size, its grid, walls, doors and lights, whatever size the floor beside has. The floor keeps the scene's grid shape and suggested view, and the floor beside's setting for walls blocking moves. How it starts lit follows a new scene made from the same file (see [Map phases, imports and exports](#map-phases-imports-and-exports)), so a map with lights of its own starts dark with party vision on, and **Like Ground floor** copies the floor beside's light and what players see instead. A phone takes files up to 40 MB, and a larger one is refused under the adds with the limit.

**Dungeon** opens [Generate a dungeon](#generating-a-dungeon) aimed at the new floor. It opens on Custom at the floor beside's size, 20 to 100 squares a side, with the theme, rooms and other choices you used last. **Make the floor** adds a floor named for its theme, such as "Crypt", numbered when that name is taken, with its walls, doors and traps. The DM key goes to the Journal as a page titled for the floor, such as "Tower · Crypt 2 key". The size you pick here is not remembered, so the next dungeon for a new scene opens as it did before. A dungeon draws stairs up to its raised rooms but none to other floors, so join the new floor to its neighbor yourself with [stairs or a ladder](#stairs-and-ladders).

![Generate a dungeon above Ground floor, open on Custom at 20 by 20 squares, with a preview of two rooms joined by a corridor, Edit rooms over its corner, and Make the floor in the foot.](dm-guide/floors-dungeon-floor.webp)

While the server makes a dungeon floor, **Hide** reads "Making the floor…" and the dialog stays open for up to 30 seconds, so that the floor and its key page land in one step of Setup history. After that one **Undo setup** takes back the floor and everything that came with it, whichever source it had. If the server refuses part of it or the connection drops, the dialog says whether the floor exists and what it may lack, and Undo setup takes back whatever arrived. A dropped connection ends the wait at once and can leave the key page a step of its own, which takes a second Undo setup, while **Remove floor** on the floor's page always takes the whole floor back.

Both sources add a floor the players have not reached, so it stays yours until a party member goes there or you show it (see [What players are sent](#what-players-are-sent)). A floor from a source counts as one of the scene's 8 floors and one of the room's 50 scenes, and it cannot go between two floors that stairs join. **VTT file** is off on a hex scene, since a file's walls lie on squares, while **Dungeon** makes a hex dungeon there (see [Generating a dungeon](#generating-a-dungeon)).

### Which floor each screen shows

**Floor** appears in the top bar once a device holds more than one floor, with the name of the floor on screen. It opens the **Floors** menu, where a tap picks a floor. On a keyboard, `[` shows the floor below and `]` the floor above, and a note says so when there is none. Your screen shows the floor you pick, and it follows a creature you have selected when anyone moves it to another floor, a player or another of your devices included. A switch of floor in the middle of a drag cancels the drag, and the tokens go back where they started. Each player's screen follows their character. When you move Thorn to the upper floor, Ana's screen goes with him and says "Thorn is on Upper floor. Showing Upper floor.", while Bree's stays downstairs with Bree. A player who picks another floor to look at sees **Viewing Ground floor**, with a button, **Back to Thorn**, that takes them back to their character. A table display shows the floor where most of the party stands, the lower one on a tie, or yours while it follows you.

![Ana's phone while she looks at the ground floor: the notice Viewing Ground floor. with its Back to Thorn button under the top bar, and the Floor button in the bar.](dm-guide/floors-viewing.webp)

In a fight, the tracker keeps every creature the players may see, whatever floor it stands on, and a creature off the floor on screen carries its floor's name as a tag. A tap on its row shows that floor and selects the creature, as a tap on its token does. The party panel says "On Upper floor" for a party member who stands there, and when whoever is acting stands on another floor, a screen reader hears that floor in the turn chip's name. The map's **Find my token** goes through your tokens on every floor.

![The Initiative order in a fight across two floors of the Tower, the DM's screen on Ground floor: Thorn acts, his row tagged Upper floor, while the Goblin and Bree, on this floor, carry no floor tag.](dm-guide/floors-tracker.webp)

### Moving between floors

A character who climbs by [stairs or a ladder](#stairs-and-ladders) needs no help from you, but a character who has to cross floors another way asks you. Select the token and open **More** in its action bar and press **Move to floor…**, or find it for a group in the sheet behind the three dots of its bar. Pick the floor, and the creatures move to the same squares there, standing on that floor's ground, with what they carry, drag and their areas. A floor smaller than the one they leave may not reach their squares, and its row then reads "Outside Attic" and stays off. It is one Undo step. A floor row is off over a hole too, since the creature would fall at once ("Over an opening on Upper floor"). A creature moved to another floor of its scene mid-turn keeps its **Moved** count, as a climb does, while a move to another scene starts it again.

![Thorn's action bar on Upper floor in a fight, with Move to floor pressed: the Attic row warns "Players haven't reached Attic. Moving Thorn there opens it to them." and Ground floor waits under it, beside Upper floor's page in the Scenes panel.](dm-guide/floors-move.webp)

The search offers the same move. With one creature selected, open it and type "move" or a floor's name, and **Move to Upper floor** appears near the top of the list, with the creature's name under it. Enter moves the creature at once and shows the floor. Shift+Enter selects and frames the creature instead, with Move to floor in its action bar.

If the move would bring a party member onto a floor the players have not reached, the floor's row warns you first: "Players haven't reached Attic. Moving Thorn there opens it to them." In the search the warning stands under the floor's name as "Thorn · Opens Attic to players". Nothing asks for confirmation, so look before you tap. A floor the players have reached stays reached, and **Hide from players** closes it again if you opened it by mistake.

### Stairs and ladders

Stairs and ladders let a character change floors without asking you. They are not the **Stairs** terrain from [Heights and stairs](#heights-and-stairs), which climbs a ledge on one floor. A pair of these joins two floors that lie next to each other. To get from the ground floor to the attic, one pair joins the ground floor to Upper floor and another joins Upper floor to the attic. Reach for stairs where the party can walk up and for a ladder where a creature has to climb, such as a trapdoor or a rope into a loft.

**Placing a pair.** Open the **Map builder** on the floor where the climb starts and pick **Between floors**, the last mode. It shows only on a scene with more than one floor. Choose **Stairs** or **Ladder** under **Kind** and the floor under **To**, which lists only the floors next to this one, then drag over the squares, up to 4 by 4, or the hexes on a hex scene. A tap places one square. The app writes an end on each floor at the same squares, so a creature that climbs lands on the square above where it stood.

![The Map builder in Between floors on the Tower's ground floor: a box of stairs on the stone floor, named for Upper floor and Not reached yet, with its pane open beside Thorn and a goblin, showing Kind on Stairs and the Locked switch off.](dm-guide/floors-stairs-builder.webp)

The squares must be open, level ground on both floors. A wall through them, two heights under them, a pit trap or the edge of a floor refuses the placement, and the box turns red with the reason under the toolbar. A scene holds 16 pairs. Once a pair is placed, the app keeps the ground under it as it is, so an undo of a climb always lands where the creature stood. A height, a paint stroke, an erase or a generated dungeon over its squares is refused, and so are a wall through them and a pit trap under them, each with "Remove them first." Adding a floor between two linked floors, or moving one there, is off too, with "Stairs join Ground floor and Upper floor. Remove them before putting a floor between." on the floor's page.

Tap an end while **Between floors** is open to open its pane. **Kind** turns stairs into a ladder and back on both ends. **Locked** switches **Go up** and **Go down** off while it is on, which suits a stair you want shut until the party has earned it. **Go to Upper floor** shows the other end, and **Remove both ends** takes the pair away once you confirm it. Removing a floor takes the stairs to it with it, and the floor's undo brings them back.

**Hidden stairs.** A secret stair behind a bookcase needs **Hidden from players** in the pane. While it is on, players receive nothing of the pair, so they see no end, their climb answers "There are no stairs here.", and no ruler names it. The pane's help reads "Players see nothing of these stairs until you turn this off." Switch it off when the party finds the stair. A party member who climbs a hidden stair still opens the far floor to the players, so lock the stairs too if the floor should stay shut.

**Ends that do not line up.** A stair that climbs a steep tower rarely lands on the squares it left. In **Between floors**, press an end and drag to move it, and the other end stays where it is, so the pair now lands a few squares along. The creature lands on the far end's squares, shifted by the offset, and what it carries goes the same distance. A small handle just outside the bottom right corner of the end whose pane is open, 44 px across, resizes: both ends take the new size, since the two ends of a stair are one size. The pane says "On Upper floor at other squares." where the ends differ, and **Line up with Upper floor** moves this floor's end back onto the far end's squares, or is off with the reason where that is refused. On hexes both ends keep the same hexes, and an opening keeps one place, so moving or resizing either end moves both. Creatures standing on the old squares stay where they are, except those an opening drops.

![The Map builder in Between floors on Ground floor, with the pane of stairs up to Upper floor open: Hidden from players off, "On Upper floor at other squares." and Line up with Upper floor, and the stairs' end below the pane.](dm-guide/floors-line-up.webp)

> [!NOTE]
> A party member who climbs onto a floor the players have not reached opens it to them, as walking there would, even if you hid it. Lock the stairs until the party should go up.

**Climbing.** A creature standing on the squares gets **Go up** or **Go down** first in its action bar, ahead of Undo move and the door. On a phone held upright it takes Roll's place in the strip, with its words where they fit, and stands in the strip's header as a stairwell icon where they do not. On a keyboard, `}` goes up and `{` goes down for the one selected creature. A player can climb whenever they could move that creature, and you can climb any creature that stands on its own feet. One that rides or is carried answers "Thorn is carried. Its holder takes the stairs.", so climb its holder instead. The creature lands on the same squares of the other floor, on the ground there, with what rides or is carried on it and its areas. A creature it was dragging is let go, so a drag ends at the stairs.

![Ana's phone on Thorn's turn: Thorn stands on the stairs, named Up to Upper floor, the marker reads Moved 15 ft and 15 ft left, and the stairwell icon, Go up, sits beside Apply and End turn.](dm-guide/floors-climb-strip.webp)

![Ana's phone after the climb: Upper floor's wooden boards, Thorn on the stairs' other end, the marker reading Moved 25 ft and 5 ft left, and the stairwell icon in the strip now Go down.](dm-guide/floors-climb-landed.webp)

A climb is a leg of the turn and costs speed. Stairs cost the height between the two floors, 10 ft unless you set another under the floor's **Height above the floor below**. A ladder costs twice that, unless the creature has a Climb speed, and a prone creature pays one more foot for each foot. **Moved** keeps the feet of the floors a creature left, so after a 15 ft walk and stairs 10 ft high it reads "Moved 25 ft" upstairs. A drag that ends on stairs reads as any walk and never routes through them, and so does a walking ruler until you press **Up the stairs** (see [Measuring up the stairs](#measuring-up-the-stairs)).

Some creatures cannot take the stairs, and the button says why:

- **It's locked.** shows under the row while the pair is locked. You can still use **Move to floor…**.
- **Too big for these stairs.** shows for a creature larger than the squares. Where it stands in a narrow space, such as a corridor or a door frame, and a squeeze would make it fit, the words add **Squeeze to fit.** A creature squeezes only in a narrow space, so a Large creature on stairs 1 square across in the open gets no squeeze offer: make the stairs 2 by 2 where a horse or an ogre should climb. A ladder says "this ladder" instead.
- The button does not show for a creature only partly on the squares, in the air over them, or riding or carried by a creature the player can see, which takes the stairs for it, nor for a group selection.

A player's climb waits for the server before it shows anything, since only your own device works a climb out. The button shows busy and a second press does nothing. The phone then follows the creature ("Thorn is on Upper floor. Showing Upper floor.") and focus moves to the button for the way back. Your own screen follows the climb at once.

A landing sets off the traps and reminders of the floor it lands on, so a snare at the top of the stairs meets the climber who steps onto it (see [Falls](#falls)).

A player's **Undo** takes a climb back down the same stairs, with what rode on the creature and its areas, and **Redo** takes it up again, as long as the stairs stand as they were and the creature has not moved since. Once you lock the stairs, remove them or place them again, the undo answers "Could not undo moving Thorn up the stairs: the stairs changed."

Your own Undo and Redo keep their step when something now stands in the way, and say what it is, so the same Undo works once you clear it:

- Something that stairs now block: "The DM who placed them can remove them." Remove the stairs, then Undo again.
- Removed stairs coming back where a wall, a pit or new ground now lies, such as "A wall crosses those squares on Upper floor."
- A floor coming back to a level another floor now holds: "A floor added or moved since holds Attic's place. Remove or move it, then Undo again." It names no floor, because adding a floor renumbers the others, so the one on that level may be an old floor pushed up.

A backup and an import carry the stairs with the rest of the scene.

**What players see.** A player sees an end only on a floor they hold and on ground they have seen. It reads "Up to Upper floor" where they hold that floor and "Stairs up" or "Ladder down" where they do not, which also tells them a floor lies next to this one. You see "Up to Attic · Not reached yet" on an end whose far floor the players have not reached. Neither the far end nor what stands on the far floor reaches a player, and the climb tells only the climber's owners how far they went. A player who holds both floors of a pair also learns how high it climbs, so that a walking ruler can count it.

### Measuring up the stairs

A chase up a tower takes more than one measure: how far does the rogue get from the cellar door to the landing, with the climb counted? Set the Ruler to **Walking** (see [The Ruler](#the-ruler)), drag from the creature to the stairs or the ladder, and the ruler's row offers **Up the stairs**. It reads **Down the stairs**, **Up the ladder** or **Down the ladder** as the end leads, and shows the stairwell icon alone where the row is short. Press it, and the map shows the other floor while the ruler goes on from the landing. Tap to add stops there as on any floor.

![Ana's phone with her Walking ruler from Thorn to the stairs on Ground floor: the label reads Walking 20 ft, the stairs are named Up to Upper floor, and Up the stairs leads the ruler's row.](dm-guide/floors-ruler-button.webp)

![Ana's phone after the press: Upper floor under the Viewing notice, the ruler running on from the landing to a stop three squares east, and its label reading Walking 45 ft with 30 ft before this floor under it.](dm-guide/floors-ruler-carried.webp)

The total counts the climb. Stairs cost the height of the floor above, 10 ft unless its page sets another, and a ladder costs twice that. The reading is the whole walk, "Walking 45 ft", with "30 ft before this floor" under it for the feet already measured on the floors left, and a terrain line such as "+10 ft for difficult terrain" joins it after a comma. The legs on the new floor are walked by a creature of the same size, squeezed if it landed squeezed, and the 5-10-5 diagonal count goes on across the stairs. A ruler leaves out crawling here as it does everywhere, so a prone creature's extra foot is not counted.

The button is offered only for a climb that could happen. It waits until the walk is worked out, and it is off for locked stairs, for stairs to a floor the device does not hold, and for a creature that would have to squeeze to fit, as **Go up** is. A player's ruler, and yours once **Shared** is on, offers only stairs the players can see and counts no Climb speed. Your own ruler, before you share it, offers every stairs and counts a Climb speed, so a ladder costs once for a creature that climbs, and it stays private after it goes up. Turn **Shared** on before you press if the players should watch the climb.

A ruler over stairs always walks, and it can't be kept. It crosses up to 8 stairs and sits on up to 50 creatures, and one that grows too long to send says "A ruler over stairs can't take more stops. Clear it to measure again." Only the button carries a ruler across floors. `[`, `]`, the Floors menu and following a creature end it, and so does starting a new ruler away from the landing.

Where the players have not seen the landing, a shared ruler walks only the ground they have seen that joins it. A stop on unseen open ground reads as a straight distance, and a stop behind a wall whose way round they have not seen reads "No way through". Your own ruler reads all the ground.

> [!NOTE]
> A ruler carried over stairs reaches only the players who see the creature it started on and hold every floor it crossed. When that creature or those stairs leave a player's view, because you hid the creature, put a light out, closed a door or removed the stairs, the ruler ends on that player's screen at once.

### Openings

A trapdoor in a tavern floor, a collapsed roof over a cellar and a well shaft are all holes from one floor onto the floor below. An opening is the third kind of pair that **Between floors** places, after stairs and ladders. Its upper end is the hole and its lower end lies on the same squares of the floor below, up to 8 by 8 squares, or hexes on a hex scene. Pick **Opening** under **Kind**, choose the floor under **To**, and drag as you would for stairs. The box turns red with its reason where the hole cannot go, such as "Openings are at most 8 squares a side." From the lowest floor, **To** offers the floor above, and the hole opens there. An opening counts among the scene's 16 pairs.

![The Map builder in Between floors on Upper floor with Kind on Opening: a dashed 4 by 4 hole in the boards showing the stone hall below, named Down to Ground floor, with its pane open beside it showing Go to Ground floor and Remove both ends.](dm-guide/floors-opening-builder.webp)

An opening's pane has **Go to Ground floor**, which shows the floor below with the lower end open, and **Remove both ends**, which asks before it takes the opening away. It has no **Locked** switch and no **Kind** choice, so to turn an opening into stairs, remove it and place stairs. Placing an opening, or moving it, drops every creature standing over its new squares (see [Falls](#falls)).

A hole shows what lies under it. On a device that holds the floor below, the hole is a window onto that floor's map, walls and creatures, dimmed, with a "10 ft down" chip over it. Where the players have not reached the floor below, the hole is black and shows nothing of that floor, not even its name. A cellar you are still stocking is safe under a trapdoor until a party member goes down or you show it (see [What players are sent](#what-players-are-sent)).

![Ana's phone on Upper floor with a 4 by 4 hole in the boards as a window onto the stone hall below, two creatures dimmed in it and a chip over the hole reading 10 ft down.](dm-guide/floors-opening-window.webp)

Where players see both floors and both use party vision, light and sight cross the hole. A lamp burning in the cellar lights the squares of the hole upstairs, and a character who sees the cellar floor from above sees the creatures standing in the lit part of it. Each viewer sees through with their own kind of sight. You see with the party's sight on both floors, and a player who sees for themselves sees with their own. A hidden creature shows to no one, and a floor the players have not reached, or a blackout, shuts the hole to black. Distances along the way are measured on the plan, so the drop adds nothing to a range.

An area cast over a hole reaches through it by the same rule, so it works where players see both floors, with party vision on or off. A creature on the far floor is caught by the part of it that lies over the hole, at the height the floors' separation puts it, so a Fireball over the trapdoor can burn the goblin in the cellar and miss the one in the far corner. The Areas panel lists it, and **Save and damage** reaches it. A player can name it as the target of an ask. The area draws only on its own floor, and walking costs and reminders stay there too.

In the [isometric view](#the-isometric-view) each hole draws as a drop. Its walls sink like a pit's and the floor below shows at the bottom, or black where the players have not reached it. A creature standing over the hole is drawn at the floor's own height until it falls.

![The Upper floor in Isometric on the DM's screen: a 4 by 4 hole drawn as a drop with its walls sunk like a pit's, a 10 ft down chip over it and Down to Ground floor under it, a second Down to Ground floor pill by the steps and the Hidden Pit in red, beside the Initiative panel with no fight running.](dm-guide/floors-opening-isometric.webp)

### Falls

A creature that ends a move standing on the ground wholly over a hole falls to the floor below. It lands on the same squares, on that floor's ground, with what it carries, what rides it and its areas, and a creature it was dragging is let go. A fall is the same step down that stairs take, with the damage of the SRD: 1d6 Bludgeoning for each full 10 ft, at most 20d6, and Prone unless the fall hurts nothing. The drop is the floor's height, 10 ft unless its page sets another, adjusted by the ground under each end.

The app does not roll the damage for you. It gives you a card, as it does for a trap. A toast says "Thorn fell 10 ft to Ground floor." with **Show**, and the **Fall** card waits among your alerts under the traps: "Thorn fell 10 ft to Ground floor: 1d6 Bludgeoning, Prone." **Apply** opens the group save on the creature's floor with the dice and Prone filled in and no save, and settling it removes the card. **Dismiss** removes it with no damage, which suits a fall the table agrees was broken. A drop under 10 ft reads "no damage" and offers **Dismiss** alone. When an opening drops a crowd at once, a single toast counts them, "4 creatures fell to Ground floor.", or "10 or more creatures fell to Ground floor." past the 10 cards the room keeps, since the oldest cards make room for new ones. A card also goes when the move that made it is undone.

![The DM's screen on Ground floor after Thorn fell: the Fall card reads "Thorn fell 10 ft to Ground floor: 1d6 Bludgeoning, Prone." over Dismiss and Apply, and Thorn stands in the hall beside a kobold and a goblin.](dm-guide/floors-fall-card.webp)

The card names its creature even when it isn't on your screen. A fall on a scene you aren't looking at reads "Thorn fell 10 ft to Ground floor on Tower.", with **Show** to go there and **Dismiss**. If you move a fallen creature to another scene before you apply its fall, the card reads "Giant fell 10 ft to Ground floor and is not on this scene now." with **Dismiss**, and on the scene the creature now stands on, it offers **Apply** again. The names come with the card, so they hold after a reload.

The creature's player is not given a card. Their screen goes with the creature if it is the one their screen shows, the selected creature or else their character, and says "Thorn fell to Ground floor. Showing Ground floor." A companion that falls while their character is shown leaves their screen where it is. The other players see it leave. They see it land only where they hold the floor below and can see the spot.

A fall happens where a change ends, not where a walk passes. A creature dragged across a hole and out the other side does not fall, so if the table wants it to, drop it on the hole. These count as ending over a hole: a move, a change of elevation, a resize, being set down from a mount or a carrier, an opening placed or moved under the creature, and a trapdoor. A creature in the air does not fall, and a rider does not fall while its mount holds it up. Where a player moves a creature, a mount counts as holding it up only if every player sees the mount.

**Falling together.** A mount that falls takes its rider along, and the rider is named on the mount's card: "Horse and Thorn fell 10 ft to Ground floor: each 1d6 Bludgeoning, Prone.", or "Horse, Thorn, Bree and 2 more fell …" with more than three creatures. A screen reader names its buttons "Apply Horse and Thorn's fall" and "Dismiss Horse and Thorn's fall". **Apply** opens the group save with a row for each creature and one damage roll for all of them. Each row keeps its own defenses and Prone, and you can type a row's own amount. The card goes only when none of the creatures it names is left on the map.

A character you show as two tokens falls as one creature. Say Shade stands as two tokens and you place an opening under them: one toast and one card read "Shade 1 fell 10 ft to Ground floor: 1d6 Bludgeoning, Prone.", the group save gives Shade one row, and **Apply** takes the damage and Prone once and settles both tokens. The same holds for a group move or a trapdoor that drops both tokens, for two tokens that ride down on a falling mount, and for a token that falls alone while the character's other token rides a mount that falls. A card names at most 20 creatures, and a further token of a character it already names is left off, so **Apply** still takes that character once.

Some falls still get a card each:

- A drop under 10 ft does no damage and its card offers **Dismiss** alone, so a damaging fall never joins it: a character whose tokens drop 5 ft and 15 ft gets a no-damage card and a damaging one, and takes the damage once. Tokens that drop different heights of 10 ft or more share the card of the first, and you can type a row's own amount in the group save.
- A creature that falls twice in one step gets a card for each fall, since it did fall twice, as a token does when a trapdoor drops it onto an opening on the floor below.
- A fall in a later step is a new fall with a card of its own, whether or not you applied the earlier card.

While a fall is on a drag, the label beside the distance says "Falls to Ground floor", or "Falls through the opening" where the device does not hold that floor, so you see it before you let go. **Move to floor…** is off over a hole ("Over an opening on Upper floor"), since the creature would fall at once, so move the creature off the hole first or let it fall.

**Undoing a fall.** A player's **Undo** takes their creature's fall back, with its areas. A fall is a step of its own and never merges with the move before it. An undo of a fall you have not applied also removes its card, and **Redo** brings the same card back. A card you already applied never comes back, so damage is never asked for twice. Your own **Undo** restores every card the step made or removed.

An undo takes a creature off a card only where it moves back every token of that creature the card names, since a creature left below still owes its fall:

- A rider you hid after the fall, or took off its mount since, stays on the card, and so does a character whose other token the undo did not move. The card goes once it names no creature.
- **Redo** puts back only the names the undo took off. If you applied or dismissed the rest in the meantime, it writes them as a card of their own.
- A rider's token that joined its character's card, rather than its mount's, stays on that card when the mount's fall is undone, so you may dismiss a card that now names only creatures back upstairs.

**Landing.** Any landing, whether a climb, a flight, a fall or a trapdoor, sets off the traps and reminders of the floor it lands on. A creature that lands on a snare whose trap goes off when a creature enters, or inside an aura that reminds on entering, meets it as if it had walked in. A creature that lands in the air sets off no trap on the floor, and a creature never enters its own aura by landing. A creature that falls through two floors in one move meets only what lies where it ends. Move to floor places a creature and sets off neither.

### Flying through

A flier goes through a hole as a climber takes stairs. A creature in the air with its space inside the hole's squares gets **Fly up** or **Fly down** in its action bar's passing row, where **Go up** and **Go down** stand at stairs, and on a phone in the strip. The keys are the same ones, `}` for up and `{` for down, so the selected creature takes whichever way is there. It lands 5 ft above the far floor's ground, and the flight costs the floor's height, with no extra for a ladder or a prone creature. Riders and areas come along. A creature too big reads "Too big for this opening. Squeeze to fit." where squeezing would help.

The app keeps no record of who can fly. A creature stays in the air where you lifted it with **Elevation**, so when a flier should drop, lower it. On the ground, `}` and `{` answer "Only a creature in the air goes through an opening." A walking ruler is not carried through a hole, so measure a flight in two rulers.

![Ana's phone with Thorn selected, flying 5 ft over the hole: the top of his bar shows his height and the arrow for Fly down, and the hole's chip reads 10 ft down.](dm-guide/floors-fly-strip.webp)

![Ana's phone on Ground floor with Thorn selected, flying 5 ft under the hole: the hole's lower end is outlined and named Up to Upper floor, and the top of his bar shows his height and the arrow for Fly up.](dm-guide/floors-fly-up.webp)

### Trapdoors

A trap on squares can drop its victims a floor instead of sinking them. In the trap's pane, under **Aftermath**, turn on **Opens a pit**. Where the floor has a floor below, **Into** appears with **A pit** and the floor's name, such as **Ground floor**. Pick the floor and every creature standing wholly on the trap when it goes off falls there, onto the same squares, with a card for each creature that falls on its own, its riders named on it, and one card for the tokens of a single character (see [Falls](#falls)). The floor itself does not change, so an armed trap can drop the next creature too. The help under **Into** reads "Creatures standing on it fall to Ground floor, onto the same squares." On the lowest floor **Into** does not appear, and a trapdoor whose floor below you later remove says "There is no floor below Cellar." in its pane.

![A trap's pane on Upper floor with Aftermath open: Opens a pit on, Into on Ground floor, and the help line under it.](dm-guide/floors-trapdoor-pane.webp)

A trap that goes off in private drops no one. A walking creature stops over a trapdoor where it would stop over a pit, so it falls with the trap. The fall card asks the drop's damage, so when you pick the floor under **Into** on a trap made from **Hidden Pit** or **Spiked Pit**, the pit's falling damage and its description leave the trap, as long as you have changed neither. If you changed the damage or the description, the trap keeps both as you wrote them. A plain Hidden Pit trapdoor's public springing then makes no trap card, only the fall card. One that goes off out of the players' sight in a player's move still waits on a card for you, as any trap does. A spiked pit's spikes still hurt, and damage you add afterward stays as you wrote it. Picking **A pit** again, or turning **Opens a pit** off and on, makes a 10 ft pit with the 1d6 falling damage of a 10 ft drop, whatever level the pit was made at. A trapdoor you made before v0.4.0 still holds the pit's damage, so remove it in the pane. A trapdoor is never placed over an opening's end, and a drop onto a second trapdoor on the floor below sets that one off, so one trap's drop can set off another's.

### What players are sent

A player's device receives only the floors it holds: the floors of the players' scene that the party has reached, and any floor where a creature the player owns stands. A floor the players have not reached sends nothing, not its name, its map or what stands on it, so an attic you are still building is safe to prepare while the party fights downstairs. The players see their floors numbered among themselves, so an unreached floor leaves no gap. Traps go off by themselves only on floors the players have reached.

The DM menu knows floors too. **Move players here** and **Show players** name the floor on your screen, such as "Tower · Upper floor". On another floor of the players' scene, **Bring everyone here** sits beside **Move players here**. It is off on a floor the players have not reached, with "Players haven't reached Attic, so their maps stay." under it. Each floor has its own fog, so the fog tools work on the floor on your screen. In the isometric view, the floor on screen shows alone, with each opening as a drop to the floor below. **Export as image** names the file for it, such as `tower-upper-floor-30x20-70px.png`, or saves every floor at once, and **Export as VTT file** does the same for another VTT (see [Map phases, imports and exports](#map-phases-imports-and-exports)).

> [!NOTE]
> Sight and light stay on their floor except through an opening, and only while the players see both floors (see [Openings](#openings)). A party cannot see down a stairwell, and a light on one floor does not reach the floor above it.

## Starter art

The app comes with **starter packs**, so you can start without any art of your own. Each is a set of openly licensed art made by one artist or project in one style, with maps to play on, tokens and portraits for monsters and characters, pictures to show as handouts, and props for the map builder. Every work in them was released by its author under a license that lets your table use it, and the app keeps each work's credit with it.

- **Maps**: Dyson Logos maps (29 hand-inked maps of inns, caves, dungeons, temples, castles, towns and more), Scarlet Heroes maps (5), Index Card Dungeons (10 small dungeons, each drawn on an index card) and a painted Cavern Battlemap.
- **Tokens and portraits**: Illustrated Bestiary (60 monsters in color), Cute Heroes and Monsters (64), Dungeon Crawl Stone Soup monsters (61, in pixel art), Lemurs Fantasy Portraits (58), Fantasy RPG Portraits (25), Flare Hero Portraits (10), and Historical art's people and creatures.
- **Handouts**: the Illustrated Bestiary, the three portrait packs, and Historical art (47 museum pictures of people, creatures, places, items and documents).
- **Map builder stamps**: Warlock's Gauntlet (40 ruins, wrecks, bones and trees), Poly Haven props (41 pieces of furniture and gear seen from above) and Flat greyscale props (50).

**Where to find it.** Starter art has a place of its own wherever you choose art, so it never gets mixed up with the images you have uploaded yourself:

- In the image picker, for a token, a character's portrait or a monster's token image, open the **Starter** tab.
- In the **Scenes** panel, under **New scene** and **Map image**, press **From starter packs**.
- In the **DM** panel, under **Show a handout**, press **From starter packs**.
- In the map builder's **Stamp** mode, press **Choose a stamp** and open the **Starter** tab.

![Starter maps under New scene: Dyson's maps sorted by category, and the tapped coaching inn with its pack, author, license and Use.](dm-guide/starter-maps.webp)

Each place shows only the packs that suit it, sorted by pack and then by category inside the pack: Dyson's maps by Taverns and inns, Caves or Crypts and tombs, for example, and the Bestiary by Dragons, Undead and so on. The search box looks through names, categories and tags across all the packs on show, so `owlbear`, `crypt` or `elf` takes you straight to what you're after. Tap a picture to see its name, its pack, its author and its license, then press **Use**.

![The image picker's Starter tab: a search for goblin across the packs, and the tapped Goblin with its pack, author, license and Use.](dm-guide/starter-token.webp)

**How a pick joins the room.** When you use a map, a token or a handout, the app copies that picture into your room's library together with its credit, and then carries on as it would after an upload of your own: a token picture opens in the crop editor, a map becomes a new scene, and a handout is ready to show. From then on it is one of the room's images like any other. It goes into your backups, and it travels with the room if you move it to another server.

Stamps work differently. A starter stamp isn't copied into the room at all: the builder places it straight from the app, the same way it places the stamps that come with the app.

**It doesn't use your storage.** Each room stores up to 1,024 MB unless the server sets another limit, and pictures from the starter packs don't count toward that limit, however many you pick. In the **Library**, they sit after your own images in a folded group called **Starter packs**, so your own maps and tokens stay easy to find. The list of maps under **New scene** and the pictures in **Show a handout** work the same way: your own come first, and the picks follow under their own heading. You can delete a pick you no longer need, like any other image, and pick it again later if you want it back.

**Maps with a grid.** Most of Dyson's maps and the painted cavern have a grid drawn on them, and for 22 of them the app already knows exactly where it lies. A scene made from one of those starts lined up on its grid, so you can skip [Lining up the grid](#lining-up-the-grid) entirely. For a few more, the app knows how big the squares are but not where they start, so the scene opens on **Line up grid** with the box already the right size, and you only move it onto the drawn squares. The Scarlet Heroes maps, the Index Card Dungeons and three of Dyson's maps have no drawn grid, so they open on **Line up grid**, as a map of your own would. Ink maps are black lines on white paper, where the app's usual white grid lines would disappear, so their scenes start with a dark grid instead. The Index Card Dungeons are meant for exploring rather than for fighting square by square, so they work best as a map the party moves across.

**Credits.** A picked image keeps its credit, which you can read in the Library's viewer and in the token panel: who made it, its license, the credit line its author asks for where there is one (such as "Cartography by Dyson Logos"), and what was changed. That is usually only its size and file format, or for the ink maps, a reduction to four shades of gray that keeps every line sharp. The About page credits every pack. If you share a starter map or picture beyond your table, keep its credit with it, since that is what its license asks of you.

Players get the **Starter** tab too, in the image picker for their own characters' tokens, so a player without a portrait can pick one. Maps, handouts and stamps stay yours.

## Pasting a picture

A picture you have copied pastes wherever the app asks for an image, so you don't need to save it to your computer first: in the image picker, in **New scene**, a scene's **Map image** and phases, **Show a handout** and the stamp picker. Press Ctrl+V (Cmd+V on a Mac), or press **Paste an image** (**Paste from the clipboard** in the image picker). A pasted picture goes exactly where a chosen file would: a map is searched for its grid, a token picture opens in the crop editor, and a handout is ready to show.

A phone may ask your permission the first time, or show its own small **Paste** button for you to tap. If it won't let the app read the clipboard, press and hold in the box that appears and tap **Paste** there.

On a computer you can also press Ctrl+V over the map, and the app asks what the picture is for: a new scene, the selected token's picture, a stamp or a handout. Nothing uploads until you choose. If you pick a new scene, **New scene** opens with the picture in it. If you pick a handout, **Show a handout** opens with it. A scene's **Map image** and **Add a phase** take Ctrl+V only while one of their own buttons has focus. On the players' scene the app also asks before a pasted picture replaces the map image, so a stray Ctrl+V never changes the map your players are looking at. A pasted phase goes in without a question, since players don't see it until you show it. The **Paste an image** buttons work whenever the buttons beside them do.

![Use the pasted image, over a cave map: an owlbear picture pasted with the Owlbear token selected, offered first as its picture, then as a new scene, a stamp or a handout.](dm-guide/paste-offer.webp)

## Lining up the grid

Lining up the grid makes the app's squares match a grid drawn on a map image, so that tokens, rulers and areas land where the art says they should.

![Line up grid after an upload that found the map's grid: "Found a grid of 70 px squares. Lined up.", the box on 3 by 3 of those squares, the grid drawn over the whole map, and Done, Nudge, Use default and Find the grid in the options row.](dm-guide/grid-line-up.webp)

This section is about squares. On a hex scene the box and a few of the options differ, and the last paragraphs of [Hex grids](#hex-grids) cover them.

1. Pick **Line up grid** (`G`) in the toolbar (behind **Setup** on a phone), or press **Line up the grid** in the scene's **Grid** settings. When you create a map scene whose file name doesn't give its size, the tool opens on its own.
2. Drag a box over 3 by 3 squares of the art. To adjust it, drag inside the box to move it, or drag a corner to resize it. You can also tap elsewhere on the map to move the box to the squares you tapped. As you work, the app draws the grid the box would make across the whole map, so you can check that it lines up everywhere, not only inside the box. While the tool is open, the app hides its own grid lines, so the only lines on the map are the ones drawn in the art and the grid your box would make. They come back as soon as you pick another tool, and your players' view doesn't change at all.
3. For the last pixel of accuracy, use **Nudge**. It moves the box, or makes its squares smaller or larger, one pixel at a time.
4. Press **Apply**. The app saves the grid and confirms it with a message such as "Grid saved at 70 px per square."
5. Once the line says the grid is lined up or saved, press **Done**.

**Apply** shows while there is something to save: either the box differs from the grid the scene already has, or **Resize scene** (below) would change the scene's size. When there is nothing left to apply, **Done** takes its place. It closes the tool and leaves the grid as it is. A new scene starts with the app's guess already saved and sized to fit, so if that guess lines up with the art, press **Done** and carry on.

Two more options wait under **⋯**. **Resize scene** (on by default) makes Apply also resize the scene to the squares the map covers. **Grid lines** turns the app's own grid lines on or off. Turn them off for art that has a grid of its own. Tokens and rulers still follow the squares either way. Since the lines stay hidden while you line up the grid, you'll see the effect of this switch once you pick another tool.

**Counting the squares instead.** If the art's squares run all the way to the edges of the image, you can skip the box and type the count. In the scene's **Grid** settings, under **Square count**, enter how many squares the image has across and down, then press **Apply**.

> [!NOTE]
> When applying a grid also changes the scene's size, the app saves the two changes as separate steps in **Setup history** (Menu), since a scene's size and grid are settings. The first **Undo setup** takes back the resize, and a second one takes back the grid.

**Letting the app find the grid.** Often you won't need the box at all. Whenever a map's file name gives no size that fits the scene's grid, the app looks for a grid drawn on the map while it uploads. If it's sure of what it found, the scene starts lined up, and Line up grid opens to tell you so, such as "Found a grid of 70 px squares. Lined up.", with **Use default** to go back to the first guess and the scene's earlier size. If it's less sure, it only places the box on those squares for you to check and **Apply**. **Find the grid**, in the tool's options or the scene's **Grid** settings, looks again whenever you like, and **Undo setup** in **Setup history** (Menu) takes back a grid it applied.

- On a phone, a large map can take a little longer: the scene opens, and Line up grid says it's still looking until it has an answer.
- If you'd rather not wait for it, carry on: pressing **Apply** or moving the box stops the search, so it never overwrites what you've done.
- If the scene itself changes while it's looking, say someone sets its grid on another device, a grid it then finds isn't applied, and Line up grid tells you so.

**Squares or hexes.** You never have to tell the app which kind of grid a map has, because every search looks for squares, hex rows and hex columns at once. Hexes drawn with heavy lines are found too, even on very large maps. When the app is sure of a grid of the other shape, the scene changes shape to match in the same step. Upload a hex map in a room that starts new scenes on squares, for example, and its scene starts on hexes, lined up, with a line such as "Found hex rows of 70.4 px. The grid is hex rows now." **Undo setup** in **Setup history** takes the find back, shape and all, and right after an upload **Use default** puts back both the first guess and the shape the scene started with. Once something stands on the new grid that the old one can't keep, such as heights painted on its hexes, Use default leaves the scene as it is and says why.

![A forest map drawn with hex lines after the grid search: the app's hexes over the art, "Found hex rows of 70 px. The grid is hex rows now." with Use default and Find the grid, and Grid shape on Hex rows in the scene's settings.](dm-guide/hex-find.webp)

Sometimes the scene can't change shape at all, because painted ground, walls or traps already stand on its squares, or because it came with its own grid from a Universal VTT file. Line up grid then tells you what it found and why the scene kept its shape. When the app is less sure, the box only goes on the scene's own grid, and if the other shape looks more likely, the line says so ("These lines may be hex columns of 70.4 px. Change Grid shape to use them."). Change **Grid shape**, and the box moves onto those lines. A map that shows both shapes, such as a square grid drawn over hexagonal floor tiles, never changes shape by itself: the box goes on the scene's own grid, and the line names both sizes.

**A new image for a scene.** When you replace a scene's map image, the new one is searched too. If it has the same proportions as the old one, the scene keeps its grid, scaled to the new image, since you may have lined the old grid up by hand. A grid found on it that differs is only placed as the box in Line up grid, for you to check and **Apply**. Even a grid of the other shape doesn't change the scene's shape here: the line names it, and changing **Grid shape** brings its box. A map that also shows the other shape gets a line naming both sizes, as described above.

A size in the new image's file name wins over the kept grid, as it does for a new scene: name it `crypt_40x30.jpg`, and the scene takes that scale. If the scene's size still followed the old image, it is resized to fit the new one, and the new image and the new size are one step in **Setup history**. Uploading the same file again changes nothing. On a scene from a Universal VTT file, which came with an exact grid of its own, any search only places the box, so you can compare the two before you **Apply**.

## Hex grids

A scene's grid is **Squares**, **Hex rows** or **Hex columns**. A new room starts on squares, and if your maps are drawn on hexes, a scene can use them instead. Hex rows have pointed tops, so each row of hexes runs straight across the map. Hex columns have flat tops, so each column runs straight down. Pick the one that matches the art, since the two don't line up with each other.

Nearly everything in this guide works on a hex scene too, from walls, stairs and the walking ruler to traps and mounts, counted in hexes instead of squares. Where a tool works differently on hexes, its own section says how, and the few things that stay on squares are listed under **What stays square** below.

![A battle mat on hex rows: a goblin, an ogre standing on three hexes, an imp, Thorn and Bree, with the hex lines drawn over the grid.](dm-guide/hex-grid.webp)

**Choosing a shape.** There are three places, from the widest to the narrowest:

- **Grid on new scenes**, in **Menu**, **Room settings**, **Grid and distance**, is the shape a new Battle mat or Map image starts with. It is **Squares** in every room until you change it. Set it once if you prefer hexes, and you won't have to change each new scene. It looks and works like a scene's own Grid shape.
- The **Grid** row in **New scene** changes the shape for the one scene you are making.
- **Grid shape**, in a scene's **Grid** settings, changes a scene that already exists. A map scene that changes shape opens **Line up grid**, because the art's cells are another shape now.

For a map image you often don't need to choose at all. The app looks for squares and hexes alike when you upload one, and a map drawn on hexes starts its scene on hexes by itself (see [Lining up the grid](#lining-up-the-grid)). Scenes you made before hex grids came to the app stay squares, and a duplicate keeps the shape of the scene it copies.

A scene won't change shape while it holds something laid out on its own cells, which the other grid can't keep: painted ground, walls and doors on squares, heights, stairs, difficult ground, traps, a squeezing creature, a creature attached to another, or a Builder room reveal waiting in the fog draft. The choice is off, and the reason sits right under it. Remove those first, or leave the scene as it is. Walls and doors drawn on a hex scene don't hold it back, since they keep their place on any grid. A scene made from a Universal VTT file came with its own square grid, so its shape can't change either.

**How a hex scene plays.** The distance from one hex center to the next is the room's feet per square, so a hex is one cell across its flat sides and nothing else about the scene's size or units changes. Everything snaps to a hex, and the rules count in hexes:

- **Every hex is one step.** Hexes have no diagonals, so **Diagonal moves** in Room settings counts only height on a hex scene. Moving 4 hexes is 20 ft at 5 ft per hex. The ruler's line reads "every hex 5 ft". It adds "height 5-10-5" or "height by true distance" when you choose one of those rules instead of the default. Range rings outline the hexes within reach.
- **Sizes take hexes.** Tiny, Small and Medium creatures take 1 hex. A Large creature takes 3 hexes, a Huge creature 7 and a Gargantuan creature 12, as the Dungeon Master's Guide's table for hexes says. A selected token shows the outline of all its hexes, and the distance between two creatures is the fewest steps between any hex of one and any hex of the other.
- **Placing and moving** work as they do on squares. A token dropped between hexes lands on the nearest one, and **Add token**, a duplicate and a companion look for a free hex nearby. The arrow keys move the selected token one hex. On hex rows, Left and Right go along the row, and Up and Down zigzag so a run of presses keeps to one column. On hex columns it is the other way around.
- **Areas** keep their true shape and count each hex they cover by the room's rule under **Which squares an area covers**. Room settings say "square or hex" while your room has a hex scene or starts new ones on hexes. An **Emanation** is the one exception. It covers every hex within its size in steps of the creature's hexes, so a 15 ft emanation reaches 3 hexes out from a Medium creature, and it always agrees with the ruler. A free point snaps to a hex corner or center, a placed area moves by whole hex steps, and its rotation snaps to 30° instead of 45°.
- **Fog and party vision** work as they do on squares. A creature stays hidden while every part of its hexes is under fog, and appears as soon as any part of one is revealed. Walls, closed doors and raised ground block sight on a hex scene as they do on squares, and a creature standing across a wall shows only on the side where its middle is, so nobody spots it from the far side. That goes by the walls a player's own map shows, so a wall they have never seen, or one you moved out of their sight, doesn't hide a creature from them.
- **Export as image** draws the hex lines at a whole number of pixels per hex, and names the file for hexes (see [Map phases, imports and exports](#map-phases-imports-and-exports)).

**Building and moving on hexes.** Everything you build on squares works on hexes too, hex by hex, except painted ground. In the builder, **Walls/doors** draws wall lines from corner to corner, which [Walls and doors](#walls-and-doors) describes. **Difficult ground**, **Erase** and **Heights/stairs** work by whole hexes, and a stair points up toward one of its hex's six sides (see [Heights and stairs](#heights-and-stairs)). Lights, stamps and labels go anywhere, as they do on squares. While **Walls and ledges block players' moves** is on, creatures walk around walls and use stairs to cross ledges. They can squeeze through narrow corridors, ride, carry and drag, and set off traps drawn in hexes, pits included. The **Walking** ruler counts hexes, and **Builder room** in the Fog tool reveals a room closed in by wall lines, and [Generate a dungeon](#generating-a-dungeon) draws a whole dungeon in wall lines. Each of these has a few lines for hexes in its own section.

**What stays square.** A few things stay on squares for good: painted ground and rooms, pillars, automatic walls, **Square count**, Universal VTT files, which come in and go out on squares, and the `WxH` file name of an export. Wherever you would reach for one of them on a hex scene, the app says so. In the builder, the line above the options reads "On hexes the builder draws wall lines, paints heights and stairs, marks difficult ground, and places lights, stamps and labels. Painted ground needs squares." If a map needs those, make it on squares.

**Lining up a hex map.** The box in **Line up grid** is made for hexes. Drag a box over 3 hexes across, which holds 7 hexes, and fine-tune it by its corners. The box keeps the shape of 7 hexes as you drag, resize or nudge it. The app draws the hexes it would make across the whole map, so you can check that they line up everywhere, and as on squares its own hex lines stay hidden while you line up, so only the art's lines and the proposed hexes show. The option reads **px per hex**, and **Square count** gives way to a line saying counting works on squares, so use the box. **Find the grid** works on a hex scene as on any other: it looks for squares and hexes alike, and when it finds the other shape it can change the scene's shape to match, as [Lining up the grid](#lining-up-the-grid) describes.

![Line up grid on a hex map: a forest map drawn with hex lines, which the upload's search found, the app's hexes over the art, the box on 3 hexes across with a handle at each corner, and "Found a grid of 70 px hexes. Lined up." with Use default, Find the grid and 70.00 px per hex.](dm-guide/hex-line-up.webp)

**The size of a hex scene.** In a hex scene's **Size and view** settings, **Size in 5 ft steps** takes **Across** and **Down**, and a line under them says how many hexes that holds, such as 30 hexes across and 22 rows down, the same count the folded group and the scene's row in the scene list give.

## The map builder

The **Map builder** tool (`B`, behind **Setup** on a phone) lets you paint a map square by square: floors, walls and doors, heights, labels, lights and stamps. What sets a built map apart from a picture is that the app knows what each part of it is. Walls block movement, sight and areas, doors can be opened, closed and locked, and raised ground counts for movement, sight and areas. You can build a whole map from scratch, or build over a map image to show the app where the walls and cliffs in the art are.

![The map builder on a crypt of stone rooms with doors, pillars, lights and stamps: the Builder mode menu open over the options row, its twelve modes from Brush to Add a wing, and the Skeleton's page in the Monsters panel beside the map.](dm-guide/builder.webp)

Open the builder from the toolbar, or with **Open the builder** in the scene's **Walls and movement** settings. Then use **Builder mode** to choose what a tap or a drag does:

- **Brush**: drag to paint. **Terrain** picks a floor (Stone, Wood, Grass, Dirt or Cave) or a terrain (Water, Difficult, Rubble, Pit, Pillar or Stairs), and **Brush size** sets the brush from 1 to 10 squares across, with − and +.
- **Rectangle room**: drag from one corner of the room to the opposite one.
- **Shape room**: tap each corner in turn, then tap the first corner again (or press **Close room**) to finish the room. **Undo corner** takes back the last corner you placed.
- **Erase**: drag across squares to clear them completely, along with any floor, walls, doors, windows, heights, stairs, labels, stamps and lights on them. **Brush size** sets how wide it clears, as for the Brush. **Erase area** clears a whole rectangle at once.
- **Walls/doors**: see [Walls and doors](#walls-and-doors).
- **Heights/stairs**: see [Heights and stairs](#heights-and-stairs).
- **Difficult ground**: see [Difficult ground](#difficult-ground).
- **Label**: type the text, then tap the map to place it. **Label size** is S, M or L. To change a label later, tap it in this mode to edit or delete it, or drag it to move it. Tapping a label with the Select tool opens it too.
- **Lights**: see [Light and party vision](#light-and-party-vision).
- **Stamp**: press **Choose a stamp** to pick one of the 46 pictures that come with the app (trees, bushes, rocks, campfires, furniture, barrels and more) or any token image in the room's library, then tap the map to place it. The picker's **Starter** tab holds 131 more props from the starter packs, such as ruins, boats, benches, tables, crates and treasure (see [Starter art](#starter-art)). Drag a placed stamp to move it, and use its handles to turn and resize it. While a stamp is picked, the row offers **Tint**, **Flip**, **Bring to front**, **Duplicate**, **DM only** (to hide it from players), **Delete** and **Done**. With **Snap** on, a stamp turns in 15° steps and moves in half squares, and with it off, it follows your finger freely.
- **Add a wing**: see [Adding a wing](#adding-a-wing).
- **Between floors**, the last mode, which shows only on a scene of several floors: see [Stairs and ladders](#stairs-and-ladders).

The **Undo** and **Redo** buttons in the builder's row are the same undo as everywhere else, with one step for each stroke or room. **Clear build**, under **⋯**, removes the whole build, including any walls and lights that came from an import.

**On a hex scene** the builder works by hexes, with one exception: painted ground needs squares. Pick **Brush**, **Rectangle room** or **Shape room** there, and the line above the options says so instead of painting. **Erase** clears whole hexes. A brush of 1 clears one hex, each step up adds a ring of hexes around it, and **Erase area** takes every hex whose middle lies in the box you drag. Walls, doors and windows go with a hex when their middle lies in it.

**Rooms that touch merge** into one floor, with no wall between them. To keep two rooms apart, leave a gap between them and join them with a corridor, or draw a wall or a door along the edge they share.

A scene can hold up to 100 lights, 500 stamps and 500 labels, and it can be at most 200 by 200 squares.

## Walls and doors

**Automatic walls.** As you paint, walls go up on their own around what you have painted, so you rarely need to draw walls by hand. The scene's **Automatic walls** setting (in **Scenes**, under **Walls and movement**) decides where they go:

- **Around every painted cell**: a wall wherever painted ground meets unpainted ground. This is the default for battle mats and builder scenes.
- **Around floor only**: only floors (stone, wood, grass, dirt and cave) get walls. Use it when you paint water, rubble or pits over a map image and don't want them walled in. This is the default for map image scenes.
- **Off**: no automatic walls, only the walls and doors you draw yourself. This is the default for a Universal VTT import, which brings its own walls.

**Drawing walls, doors and windows.** Pick **Walls/doors**, then choose what to draw under **Edge**:

- **Wall** or **Window**: tap the edge of a square, or drag along a grid line to draw a run of them. Tap one again to take it off. Windows block movement and areas but not sight, so creatures can see through them.
- **Door**: tap an edge for a closed door, or drag along several edges for a wide one. Tapping a door steps it through closed, open and locked.
- **Secret door**: pick **Hidden** (players see a wall) or **Found** (players see a door), then tap an edge. A hidden secret door looks like the walls on either side of it, an automatic wall in a line of automatic walls and a drawn wall in a line you drew. A secret door drawn with an older version of the app keeps its old look until you draw it again.
- **No wall**: tap or drag along an automatic wall to take it away and leave an opening.
- **Remove**: takes off the walls, doors, windows and No wall marks you drew. Where an automatic wall belongs, it comes back once you remove what you drew there.

**Wall lines on a hex scene.** A hex scene has no square edges to follow and no automatic walls, so every wall there is one you draw as a wall line. Pick **Walls/doors** and choose **Wall**, **Door**, **Secret door** or **Window** under **Edge**, then tap the points of the wall one after another. Each tap lands on the nearest hex corner. Press **Done** to put the line down, or tap its first point again to close it into a room. **Undo point** takes back the last point, and **Cancel** drops the line. For one straight wall, drag from one end to the other instead. A long run is cut into pieces for you, at most 8 hexes each. To trace walls in the art that don't follow the hexes, turn off **Snap**, and the points go exactly where you tap. With **Door** chosen and no line started, a tap on a door steps it through closed, open and locked, and **Remove** takes a wall, door or window off with a tap. Players open a door from a hex beside it, as they do from a square beside one.

![The Hex keep, a battle mat on hex rows walled with wall lines: a hall with a terrace and a stair, an open door into a corridor one hex wide, and a chamber. Walls/doors is on Wall, and a new line zigzags down the chamber along hex sides, with Done, Undo point and Cancel in the row.](dm-guide/hex-walls.webp)

**During play**, you open and lock doors with the **Select** tool (`V`). Tap a door, and a small pill names it ("Locked door", "Closed secret door, hidden") and offers **Open** or **Close**, **Lock** or **Unlock**, and on a secret door, **Mark found** or **Hide**.

Escape puts the pill away, and so does Android's Back button or a tap elsewhere on the map. Without a mouse, choose the door's row in the [Outliner](#outliner). The pill opens with its first button ready, and the token you had selected is the one that opens the door.

![A tap on a secret door with the Select tool: "Closed secret door, hidden" with Open, Lock and Mark found.](dm-guide/doors.webp)

Players can open and close unlocked doors themselves, as long as their token can reach the door: within 5 ft, with a clear line to it. They tap the door, or press **Open door** in their token's action bar. A locked door answers "It's locked."

Who opens a door matters when a trap is set on it. A door opened from a token's action bar is opened by that token. When you tap a door, the token you had selected opens it, so to have the goblin open it, select the goblin and then tap the door. With nothing selected, you open it from afar and set off no trap. A player's tap opens it with their selected token when it can reach the door, or else with their nearest token that can.

Here is what blocks what:

- Walls, and closed or locked doors, block movement, sight and areas.
- Windows block movement and areas, but not sight.
- Pillars block movement and sight, but not areas.
- A secret door that hasn't been found is a wall to players, even when it stands open.

Walls and doors shape movement while the scene's **Walls and ledges block players' moves** setting is on. Drop a token on the far side of a wall, and it looks for a way around, through an open door if there is one. With that setting off, walks ignore walls, closed doors and ledges. With it on, a player's token can't pass through a wall at all. [When walls stop a move](#when-walls-stop-a-move) explains what happens then, and what a player can do about it.

## Heights and stairs

Heights let you raise or lower the ground, for a hill, a watchtower or a pit, and stairs are how walking creatures get from one level of the ground to another. Stairs to another floor of a building are a different tool, described under [Stairs and ladders](#stairs-and-ladders). To paint heights and stairs, pick **Heights/stairs** in the builder. **Paint** chooses between **Height** and **Stairs**, and **Brush** paints 1, 2 or 3 squares at a time, or a rectangle with **Area**.

- **Height**: set the height with **5 ft lower** and **5 ft higher** (hold a button to step quickly), anywhere from 20 ft down to 100 ft up, then drag to paint it. **Ground (clears)** paints the ground back to 0. Tokens standing on ground you repaint rise or sink with it.
- **Stairs**: **Stairs point** sets which way the stairs climb. **Auto** points each stair toward its one higher neighbor, or you can pick an arrow yourself. Where Auto can't tell which way is up, a "?" shows when you zoom in: pick an arrow and paint over that stair again. The Stairs terrain from the Brush counts as a stair too.

**On a hex scene** heights and stairs work as they do on squares, painted by hexes. The brush covers 1 hex, a hex and the six around it, or two hexes out, and **Area** takes the hexes in a box you drag. **Stairs point** offers **Auto** and six arrows, one for each side of a hex: on hex rows they run from east round to north-east, and on hex columns from south round to south-west. A stair climbs toward the side its arrow points to and comes down through the side straight across from it, while its other four sides are ledges, as a square stair's sides are.

![Heights/stairs on the Hex keep, marking stairs: Mara on the terrace 10 ft up, the stair beside it 5 ft up, each height in a pill, and Stairs point's Auto and its six arrows, from east round to north-east, in the row.](dm-guide/hex-stairs.webp)

While this mode is open, each raised or lowered area shows its height in a pill, such as "↑10 ft". During play, tap the ground with **Select** to see its height for a few seconds ("↑10 ft", or "Stairs · ↑5 ft" on a stair). Raised ground is also drawn lighter and casts a shadow, so the shape of the land shows without a tap.

![Heights and stairs: a rise 10 ft above a field, a watchtower 30 ft up on it with stairs up its side, and each height in a pill.](dm-guide/heights.webp)

Heights change play in several ways:

- With **Walls and ledges block players' moves** on, a walking token can cross a ledge only by a stair. A token dropped on top of a rise walks up by the stairs on its own, as long as the party has seen them. A flying token above the ledge passes over it.
- A creature can see over a ledge that is no higher than its eyes. A creature in a pit can't see out.
- A token you place, drop or duplicate on raised ground stands on top of it.
- Rulers, distances and areas all count the height.

You can paint heights over a map image too, so the cliff drawn in the art can become a real cliff. A light you place stands 5 ft above the ground under it, raised ground included, on squares and hexes alike, so a lantern set on a watchtower shines from the tower's top. A pit trap opens on hexes as it does on squares (see [Pits](#pits)).

## The isometric view

The isometric view tilts the map so that the ground runs away from you at an angle and everything on it stands up, which makes heights easy to read. Creatures become standees on their rings, walls rise in stone, doors in wood and windows as panes, and raised ground stands up with the builder's textures while pits sink into the floor. A flier hangs at its height over a shadow on the ground beneath it. Nothing about the game changes: distances, moves, areas and what each player can see are exactly what they are in the ordinary top-down view, so you and your players can each use whichever view suits you.

![The isometric view: the hall's raised dais with Thorn and Bree on it, the wide stair climbing to it in steps, a goblin by the pit in the floor, an imp flying 20 ft up over its shadow, and the View menu open beside Fit.](dm-guide/isometric-menu.webp)

**Choosing a view.** Press the **View** button in the top bar, beside **Fit**. Its menu offers **Follow the scene**, **Top-down** and **Isometric**. A choice holds for the whole room, every scene, until you pick **Follow the scene** again, and it is kept on that device alone, so choosing Isometric on your laptop changes nothing on your players' phones. On a narrow phone, or when a wide top bar is crowded, the View button makes way, and **View** is then a row in the DM menu (a player's own menu, for them) and in the **Menu**. With a keyboard, `I` switches between Top-down and Isometric. A map still fitted to the screen fits itself again as you switch, either way, wherever keeping the zoom would cut off its corners, while a map you have panned or zoomed keeps its zoom.

**Turning the map.** In Isometric, **Turn left** (`Q`) and **Turn right** (`E`) in the same menu turn the map a quarter at a time, so a wall or a tall creature never hides what stands behind it for long. Each scene remembers its own turn. A creature hidden behind another can still be picked: tap the selected one again and the one behind it is selected instead. In Top-down, `Q` and `E` say that turning needs the isometric view. The arrow keys move the selection one square by the screen, whichever way the map is turned: Up moves it toward the map's edge that faces up and to the right.

**Suggesting a view for a scene.** In the Scenes panel, in the scene's **Size and view** settings, **Suggested view** sets the view that devices following the scene show. A cliff-side ambush might suggest Isometric, while a sprawling town map stays Top-down. Every device starts out following the scene, so a player who has never chosen sees what you suggest. A device that is in the middle of a drag, a pinch or a held ruler switches once the finger lifts, so the map never moves under anyone's hand.

**Tools that work top-down.** Four of your tools need the flat map, so while you use them your device shows Top-down and says why, and Isometric comes back as soon as you pick another tool: the **Map builder** (`B`), **Fog** (`F`), **Line up grid** (`G`) and **Trap** (`X`). Everything else, from Select and the Ruler to Areas and Ping, works in either view.

**Floors and doors.** On squares, at any zoom, a raised floor draws as one solid surface rather than a stack of squares. Its side shows a line only at its ends and wherever its height or its floor changes, and a faint line on top still marks each square, grid or no grid, so you can count the squares across a dais as you would on the floor below it. Doors wear a darker stain than a wood floor, so they stand out even in a timber hall.

**Floors below.** Where a floor has an opening, Isometric draws it as a drop. The squares of the hole sink by the drop, so its sides show as a pit's do, and the floor below appears at the bottom with its creatures flat on it. A hole over a floor the player has not reached is black, 10 ft down. A creature over the hole is drawn at the height of the floor it still stands on, until it falls (see [Openings](#openings)). The names of a floor's stairs, ladders and openings move to a clear spot rather than cover another name, a trap or a creature, so on a small map on a phone a few of them hide until you zoom in.

**Depth up close.** Zoom in to 24 pixels a square or closer, or 48 with **Low power** on, and the view adds the finer shapes. Walls stand as stone slabs, with the stone on every side and end and a lighter stone top, and walls that meet at a corner, a junction or a crossing join as one mass of stone. Doors and windows stand between two posts of the same stone. An open door stands upright on its hinge, swung into the room the way the top-down map shows it, and tapping the door itself opens its buttons, as tapping the doorway does. A straight run of stairs climbs in steps from the floor below it to the floor above, its sides in the floor it is painted on, and a creature on the stairs stands on the step under it. Stairs that turn a corner keep a flat top with their marks. Zoom back out and the simpler shapes return, which keeps a large map quick to draw: an open door lies flat on the floor again with its swing beside it, a closed door or a window stands as a single panel, and stairs keep a flat top. A creature on the stairs is at the same height for the rules at every zoom.

![A close view of the same hall with its door open: the door standing on its hinge between two stone posts, the walls as slabs with lighter tops, and the goblin standing on a step of the wide stair that climbs to the dais, where Bree and Thorn wait.](dm-guide/isometric-detail.webp)

**Hex scenes.** Isometric works on hex rows and hex columns as it does on squares. Each raised hex stands as a six-sided block with its three near sides showing, each side outlined, and each hex pit sinks, so a terrace, a sunken hollow or a stair climbing a ledge is plain to see. A stair keeps its marks on its top rather than climbing in steps, and a wall you draw along a hex side stands on the higher hex beside it, without the slab's thickness. Doors and windows stand in their frames, and open doors on their hinges, as they do on squares. Creatures stand on the hexes they actually cover, so a goblin on a 10 ft terrace stands 10 ft up and an ogre across a ledge stands on its highest hex. A tap or a drag lands on the hex whose top or side you touched.

![A meadow on hex rows in Isometric: a stone terrace of raised hexes round a tall middle hex with a wall on it, a scout and a goblin 10 ft up on the terrace, a track to a stair hex beside an ogre, a 10 ft sphere at the ledge, and a hollow of sunken hexes, where the stream runs on along the floor.](dm-guide/hex-relief.webp)

**What players see.** Isometric shows a player nothing more than Top-down does. Under the fog, nothing stands up: a creature, a wall or a label stands only where every bit of the ground under it is revealed to that player, and anything else lies flat under the fog as it always has. In the same way, an open door stands up only where all the floor under it is revealed, and a run of stairs climbs in steps only once that player has seen every stair in it and the ground at both its ends, so the shape of the stairs never gives away a room the party hasn't found. Raised ground works by the cell: a square or a hex rises once any part of it is revealed, its top still wearing the fog drawn on it, and ground wholly under fog stays flat. On your own device, a creature on ground your map shows as fogged draws dimmed, so you can tell what your map still hides under fog. On a scene where each player sees for themselves, ground the party has explored counts as revealed for this, just as your map draws it.

![The same hall in Isometric, turned once, with the menu closed.](dm-guide/isometric.webp)

The table display has the same View choice in its own menu, kept apart from anyone's choice in the same browser. With **Follow the DM** on, a display follows the part of the map your device shows in either view.

### 3D models

In Isometric a creature can stand as a 3D model rather than a picture on a stand: the figure you printed for your table, one you built in a character maker, or any STL, OBJ or GLB file. Your device reads the file and draws the model from the 8 directions Isometric can show it from, and only those 8 views go to the room, so the file stays with you and nobody else downloads it.

To add one, open the creature's **Image** group in the Token panel and press **3D model…**. The same button sits beside every picture you can change: a character's page, a companion's block and the group edit sheet. On a monster's page it gives the model to every one of that monster you place from then on, and **Apply to N tokens on this scene** gives it to those already there. Press **Choose a file** and pick the file. The sheet says "Reading the file…" and then "Drawing its 8 views…", which takes a second or two, a little longer on a phone, and **Cancel** stops it at once. Adding a model needs Chrome, Edge, Firefox 105 or later or Safari 17 or later, while any browser shows the models others have added.

The preview shows the model on its ring as it will stand on the map. **Turn left** and **Turn right** turn it a view at a time, as do Left and Right once the preview has focus. If the model comes in lying on its back or upside down, press **Stand it up** until it stands, and **Turn its front** turns it a quarter so it faces away up the map at Facing 0°. **Size** makes it larger or smaller than its square, for a dragon whose wings should spread past its space, say. An STL or OBJ has no color of its own, so **Color** paints it **Stone**, like an unpainted miniature, **Bronze**, **Bone**, **Iron** or **Picture's color**. A GLB keeps its own colors and textures. Press **Save** to put the model on the picture. A creature with no picture also takes the model's front view as its picture, so Top-down shows the figure too.

![The 3D model sheet for the Bronze knight on a computer, its file read: the preview of a knight with shield and sword on a round base, in bronze over four squares, Turn left and Turn right, Color on Bronze, Stand it up and Turn its front with their help, Size at 100%, and Cancel and Save.](dm-guide/models-sheet.webp)

![Three knights in Isometric on the DM's screen, each a 3D model with shield and sword on a round base: a Medium one in Stone, another in Bronze facing east, and a Large one in Iron, standing beside a goblin that keeps its pink icon.](dm-guide/models-isometric.webp)

Once a model is in the room, **Or use one from this room**, under Choose a file, reuses it with one tap and no file to find. The room keeps only the views, so to change a model's color, size or which way is up, choose its file again. **Remove model** asks for a second tap, and **Undo setup** brings it back. Your players can add models to their own characters, and a player can't undo removing one, which is why the second tap is there for everyone.

A model belongs to its picture. Changing the picture, cropping it, picking an icon or pasting a new one keeps the model, and **Remove** asks "Remove?" before it takes the picture and its model together. A new picture on a character's page goes on its tokens too, except one you gave another picture, color or crop, and a token you gave a model of its own keeps that model. Each of a creature's other images keeps its own model, so a druid's Wild Shape image can carry the beast's figure, and wearing it swaps both. A disguise's true face and its model reach only you and the creature's players. In the group edit sheet, **3D model** puts a model on every selected token's own picture, and **Picture's color** paints each one in its own picture's color, for up to 6 different pictures at once.

On the map the model stands where its standee would, with the same ring, facing tick, selection and fog, and it grows and shrinks with the creature's size, so Enlarge needs no new file. Turning the view or pressing **Facing** shows the side the creature would show you. A tap on the empty corner beside a model reaches the creature behind it. A creature that is dying, dead or stable stands as its picture with its marks, so its state reads the same in both views. Top-down, Initiative and the panels keep the picture, and the Library lists the models' views under **3D models**, so you can delete one nothing uses.

On the **Features** page, 3D models go with **Isometric view**. If you hide Isometric view on your device, the 3D model button and the Library's 3D models go with it, and **Show Isometric view** waits where the button was. The models already on your creatures still stand in your players' Isometric, since hiding a part changes only your own screen (see [Keeping the app simple](#keeping-the-app-simple)).

## Difficult ground

Some ground is slow going: rubble, thick undergrowth, a slope of loose scree, the furniture of a crowded tavern. Every foot of movement through difficult terrain costs 1 extra foot, and the app counts it for you whenever a token is dragged or moved with the arrow keys, as the walking ruler does (see [Measuring and movement](#measuring-and-movement)).

The **Difficult** and **Rubble** terrains from the Brush are difficult terrain. For anything else, pick **Difficult ground** in the builder and **Mark** squares with the brush (1, 2 or 3 squares) or a dragged **Area**. A mark goes over whatever is there, floor or map art, without changing it, and draws as a thin ochre hatch that lets the map show through. **Clear** takes marks off, and Erase takes them along with everything else. Players see the marks with the rest of the map. On a hex scene the marks go by hexes: the brush marks 1 hex, 7 or 19, and **Area** takes the hexes whose middles lie in the box you drag.

A few other things cost extra too, and the app counts them the same way:

- **Water** costs double for a creature without a Swim Speed.
- **Another creature's space** is difficult terrain, unless the creature is an ally or Tiny. On a scene where walls stop moves, a walk never passes through a creature it couldn't pass in the rules (one that isn't Incapacitated and is less than two sizes apart), but it can end there, and the label warns that it would. Where walls don't stop moves, nothing stops a walk, and such a space counts only as difficult terrain.
- **A Prone creature** crawls, so every foot costs 1 extra.
- **Areas** marked to slow movement, such as Web or Plant Growth (see [Areas that slow movement](#areas-that-slow-movement)).
- **Squeezing** through a space made for a smaller creature counts as difficult terrain, so every foot costs 1 extra, and a squeeze through rubble costs no more than the rubble does (see [When walls stop a move](#when-walls-stop-a-move)).
- **Dragging or carrying a creature** costs 1 extra foot per foot, unless the creature is Tiny or at least two sizes smaller than the one hauling it (see [Mounts, familiars and dragging](#mounts-familiars-and-dragging)).

Difficult terrain isn't cumulative: a square is difficult or it isn't. Plant Growth's 4 ft per foot replaces it rather than adding to it. The other costs do add up, though. Squeezing counts as difficult terrain, so it adds nothing to rubble, but it does add to dragging and crawling: a creature dragging a goblin through rubble pays 3 feet for every foot, and so does one dragging a goblin while it squeezes.

Whenever one of these makes a walk cost more, the label on the drag says what it was, such as "+10 ft for difficult terrain", "+25 ft for squeezing" or "+15 ft for dragging", so nobody has to wonder why a short walk used so much of a turn.

## Light and party vision

Each scene decides what your players see of it with one choice, **Players see**, at the top of the scene's **Fog and vision** settings:

- **Explore**: players see what their characters see. Unseen ground stays dark, walls and all, and what they explored stays on their map as they last saw it (see [What players' maps hold](#what-players-maps-hold)). This is **party vision**: the app works out what the party can see from each creature's senses, the walls and the light.
- **Reveal by hand**: players see what you reveal with **Fog**, and nothing else. See [Fog](#fog).
- **Everything**: players see the whole scene, with no fog at all.

A new scene starts on your room's choice, or on the one you pick as you make it (see [What players see on new scenes](#what-players-see-on-new-scenes)).

Two groups of the scene's settings fine-tune it. **Light** sits first in **Light and weather**, since it is the one you change during play, and the rest sit under Players see in **Fog and vision**:

- **Light**: **Bright** (lit everywhere, as by day), **Dim** or **Dark**. The light level matters only while party vision is on, so on Explore or Custom. While party vision is off, Light says so and points you to Explore in Fog and vision, and the folded group leaves the light out of its summary. On a map with phases, **Light per phase** under it sets the light for each phase (see [Map phases, imports and exports](#map-phases-imports-and-exports)). Once a clock runs, a fourth choice, **Time of day**, lets the scene follow the clock (see [Time of day light](#time-of-day-light)).
- **Sight**: **Whole party**, the default, or **Per player**. On Whole party the party shares its sight and its map: every player sees everything any of the party's creatures can see, so when the rogue scouts ahead, the whole table sees what she finds. Per player lets each player see only through their own creatures' eyes and those of any creature that shares sight with the party and any character in the party that nobody plays yet, and remember only where those creatures have been (see [Sight for each player](#sight-for-each-player)).
- **Sight sources**: the party's creatures on the scene, with their senses and lights. To add an allied NPC, so the party sees what it sees, turn on **Shares sight with the party** in the **Sight** section of its token's panel. A character on the scene that no player plays shows here too, with **Add to the party** if it isn't in the party yet (see [A character nobody plays yet](#a-character-nobody-plays-yet)).
- **Switches**, a fold that holds the two switches Players see sets for you: **Fog** and **Party vision**. While it is folded, it tells you how both stand, such as "Fog on · Party vision on". You rarely need them. The one mix that no choice names, party vision on with fog off, shows as **Custom**: players then see the whole map, dimmed outside what their characters see, and the fold opens so you can see why.

![Fog and vision for the crypt: the group's name with its icon, Players see on Explore, Sight on Whole party, and the Sight sources list starting with Thorn, Bree and Mara, each lending the party its sight.](dm-guide/vision-settings.webp)

**Senses.** Darkvision, Blindsight and Truesight come from each creature's senses (from its stat block, or from **Senses** in its Stats). Darkvision shows darkness in shades of gray.

**Lights** come from two places, the builder and tokens:

- In the **Map builder**'s (`B`) **Lights** mode, pick a light under **Light to place** and tap the map. Each light gives Bright Light out to one distance and Dim Light beyond it: a Candle is bright for 5 ft and dim to 10 ft, a Torch 20 ft and dim to 40, a Lamp 15 and 45, a Hooded Lantern 30 and 60, the Light cantrip 20 and 40, and the Daylight spell 60 and 120. Tap a placed light to change its reach, turn it **Lit** or **Out**, choose whether **Walls cast shadows**, give it a name, or delete it. Drag it to move it. Players see the light it gives, but never the light itself.
- A token can carry a light, which you set with **Light** in its action bar, under **More**, or **Sight** in its panel: a Candle, Torch, Lamp, Hooded Lantern, Light, or a Custom one. A scene lights up to 20 token lights. Past that you can't light another, but a player's torch is never refused: the party's own lights light first, and the scene's light settings say how many carried lights light nothing.

**Checking what players see.** Your own map always stays fully lit, so you never lose track of anything in the dark. To see the scene as one player sees it, use [View as a player](#view-as-a-player). On a scene with party vision, **Party sight** in the DM panel shades what the party can't see on your own map instead, so you can keep working while you check.

The app speaks up in four cases where what players see could surprise you:

- **Leaving Explore.** On Explore, players keep a map of what they explored. If you switch a scene they have explored to Reveal by hand or Everything, or turn off fog or party vision in Switches, the app asks first: "Players will see the build as it is now on everything they explored. Undo setup in Setup history does not bring back what they remembered." Press **Change** to go ahead, or **Cancel** (or Escape) to leave things as they are. Switching **Sight** from **Per player** back to **Whole party** asks the same way when players have maps of their own there, since each player's map then joins the party's for good.
- **A map image with no walls.** When you choose Explore on a map image with nothing yet that blocks sight, the settings warn you: "This map has no walls yet, so party vision shows players all of it at once. Add walls first, or choose Reveal by hand." While Fog and vision is folded, its row says **No walls** as long as the warning holds, so you never miss it. When you move the players to a scene with party vision, the app reminds you of the same thing if that scene is a map image, since it can't check another scene's walls from where you are.
- **A first map image.** When a scene on Everything with nothing built on it yet gets its first map image, it moves to Reveal by hand, so players see only what you reveal of the new picture. A scene you have already built on keeps its setting. On the scene the players are on, you choose as you pick the image: untick **Start it under fog, so they see only what you reveal** to keep it on Everything.
- **Players see only black.** Your own map shows everything, so you may not notice that your players are looking at a black screen. When you are on their scene and nobody who is connected has seen a spot of it for 3 seconds, a notice says so and why, such as "Players can't see any of Crypt: it's dark, and nobody there has a light or Darkvision." On a scene with floors, the notice names the floor. It shows on the floor where the party stands, even while another floor is lit, or on the floor players start on while none of them has a token on any floor. Press **Open Fog and vision** to change the light or check the **Sight sources**, or **Open Fog** where you reveal the map by hand and nothing is revealed yet. The notice stays away while you have any tool but Select out, so the map under it is free to work on, and it comes back 3 seconds after you put the tool away. It goes by itself once a player sees something. If the black is what you want, press **Not now**, and it stays away for that scene until you load the page again, unless the scene turns black for another reason.

### Time of day light

A road, a village or a camp has a sun, and moving the light by hand at every dusk is a chore you will forget. **Time of day**, the fourth choice of **Light** once a clock runs (see [Time and the calendar](#time-and-the-calendar)), makes the scene follow the clock: Bright by day, Dim in the hour from dawn and the hour from dusk, and Dark at night. You choose when dawn and dusk come (see [Dawn and dusk](#dawn-and-dusk)).

![The Light group in the Scenes panel with Time of day chosen beside Bright, Dim and Dark, and its help: it follows the time of day, and it is Dim now.](dm-guide/light-time-of-day.webp)

The level changes in the same step that moves the clock. A step, **Set the date and time…**, a Long Rest, the end of a fight and an **Undo** that moves the clock each work the level out again, so Undo puts the light back with the time. Starting the clock and saving new times for dawn and dusk do the same. A fight's rounds never change it on their own, so a fight that runs past dusk darkens the map when you end it. Opening a door and building never change it.

Picking **Bright**, **Dim** or **Dark** by hand takes the scene off the clock. So does switching to a map phase with a light of its own, since you chose that light on purpose. A phase set to **Leave the light** keeps the scene on Time of day.

Players see the map change and never the setting behind it. With the clock hidden they still see the light change, though not the date or time, and the help under Light says so. **Stop the clock** keeps the choice, and the light follows again once a clock runs. The change writes no log line, since the map changing is the news. **Copy to other scenes…**, and **Like** on a new scene, copy the choice with the rest of the light.

### Using one scene's settings on others

**Copy to other scenes…**, at the end of Fog and vision, gives other scenes this scene's setup in one step. A sheet opens, titled for your scene ("Copy Crypt's settings to…"), listing every other scene by folder. It copies **Players see**, **Light** and **Sight**, and leaves each scene's movement and walls as they are.

Each scene's line says what players see there now, and what the copy would do there: "The players are here. They see the change at once." on the players' scene, "Players' remembered maps here reset." where a scene leaves Explore, and "Each player's own map here joins the party's." where it leaves Per player. Tick the scenes you want, or press **Select all**, then **Copy to 3 scenes**. The sheet says "Copied to 3 scenes." when it's done and clears the ticks, or says which scenes refused and why. One **Undo setup** in **Setup history** puts every scene's settings back, though not the maps players remembered.

![Copy Forest road's settings to…: Battle mat, Crypt and Watchtower ticked, each line saying what players see there now, Crypt's line adding that the players are there and see the change at once, and Copy to 3 scenes at the foot.](dm-guide/copy-settings.webp)

### Sight for each player

Some tables want more mystery than a shared view: the rogue who slips ahead should be the only one who sees the guard post, and it's up to her player what to tell the others. For that, set **Sight** to **Per player**. The row sits just under **Players see** in **Fog and vision**, and shows whenever party vision is on.

On a per-player scene, each player sees what their own creatures see: their character, its companions, and any creature you've given them to play. Every player also sees through the creatures you've marked **Shares sight with the party**, such as a hireling carrying a lantern, and through any character in the party that nobody plays yet. Everything else stays dark for them, even where another player's character is looking. The party's own characters are still visible to everyone, so nobody loses track of their friends. But a goblin standing in Thorn's torchlight shows up only for Thorn's player, and so does its row in the Initiative order. While it acts, the other players see "Another creature's turn". On a hex scene, a creature the whole party can see shows on every player's screen. A player whose own map has a wall beside such a creature may see it from behind that wall, which the other players' screens show anyway.

A creature that shares sight sees by any light, as every creature does, a character's torch included. So if your lantern-carrying hireling stands in the same hall as Thorn, it sees the goblin in Thorn's torchlight too, and so does every player. Keep such a creature somewhere of its own when you want each player's view to stay their own.

![Sight set to Per player in the chapel ruins' Fog and vision settings: Ana and Ben ticked under Who sees for themselves and Cy not, and under Sight sources Thorn lending sight to Ana, Bree to Ben and Pip to every player. On the map, Pip holds a candle in the west room.](dm-guide/vision-per-player.webp)

**Each player keeps their own map.** The ground a player's creatures have seen stays on that player's map, dimmed, just as explored ground does for the whole party, and ground seen by a creature that shares sight, or by a character in the party that nobody plays yet, goes on everyone's map. So when Thorn explores the chapel, the ground stays unexplored on Bree's player's map, and a label or pin you put there reaches only the players whose maps show it. Your fog tools still work on everyone's map at once: a reveal shows ground to every player, **Add fog** makes every player forget the ground under it, and **Fog all** wipes every player's memory of the scene.

![View as a player for Ana, who plays Thorn: the hall in Thorn's torchlight with the goblin and the Old altar label, Pip's candlelit corner of the west room, and the goblin's turn in the strip and the order.](dm-guide/view-as-ana.webp)

![View as a player for Ben, who plays Bree: the east room in Bree's torchlight and Pip's candlelit corner, Thorn shown in the dark, no goblin or altar, and "Another creature's turn" over the order.](dm-guide/view-as-ben.webp)

**Who sees for themselves.** Under the Sight row, the list **Who sees for themselves** names every player in the room. Up to 6 players on a scene can see and remember for themselves, each with a tick. A player gets a place, ticked, the first time they own a creature that can see on the scene, as long as fewer than 6 places are ticked. Anyone without a tick, and the table display, sees only through creatures that share sight and characters in the party that nobody plays yet, and keeps only the map the whole party shares.

- Tick a player to give them a place. With 6 already ticked, the list asks you to untick someone first.
- Untick a player to take their place away. The app asks first, because they forget their map of this scene. Their row then says they see only through creatures that share sight and characters in the party that nobody plays yet.
- Places are sticky. A player keeps theirs when their character falls unconscious or steps off the scene for a while. After that first place, only your ticks change who holds one: exploring never moves a place from one player to another. So at a big table, where more than 6 players could see for themselves, decide who should and tick them yourself.

Under the list, **Sight sources** shows each creature with its senses and light, and whose sight it adds to: "Lends its sight to Ana", "Lends its sight to Ana and Ben", or "Lends its sight to every player" for a creature that shares sight with the party and for a character in the party that nobody plays yet. The table display sees through these shared eyes alone, so once a player takes a character over, the TV goes dark around it. To bring the TV's view back, turn on **Shares sight with the party** in that character's token panel. The other players then see what it sees too.

**Changing your mind.** A new Sight setting takes effect at once, even in the middle of a fight, and while the app works out the new view the row says so, such as "Working out what each player sees…". Switching to **Whole party** asks first when players hold maps of their own (see [Light and party vision](#light-and-party-vision)), since it pools every player's map into the party's shared map for good: if you switch back to **Per player** later, each player starts from that pooled map. Switching the map to another phase, such as from Day to Night, or changing the light leaves Sight as it is.

**Checking what each player sees.** [View as a player](#view-as-a-player) shows you the scene as one player sees it, their own sight and map included, so you can check that a secret stays with the player who found it. The fastest way in is the player's own token: tap it and press **View as Ana**. **Party sight** still shades what no player can see on your own map.

**The table display** sees as a player without a place does, so if you want the TV to show more of a per-player scene, mark a creature that's with the party, such as a torch-bearing hireling, to share its sight.

**What players can still work out.** Per-player sight keeps creatures and ground private, but a few things stay shared, as they do on every scene:

- **Doors open for everyone, but each map shows the change in its own time.** It opens or closes for everyone at once, and it stops everyone's moves the same way. When Thorn opens a door, his player's map and the party's shared map show it open, while another player whose own map remembers that door keeps it as they last saw it until one of their creatures sees it. When you open or close a door yourself, only the players who can see it watch it swing, and every other player's map keeps the door as they last saw it, or shows nothing there at all if they never explored that wall. Secret doors work the same way: once you mark one found, a player sees a door there the next time their creatures look at that wall.
- **Areas and light pass through doors**, as they always do. If an aura reaches through a doorway, or a torch shines through it, a player who can see the far side can tell that the door is open. So can a player who watches a party member walk through it.
- **The room counts its changes.** When one player's creatures see new ground, the room records it as a change of its own. A player who watches the room's change numbers in the browser's developer tools could tell that someone's map just grew. It never says whose map, or where, and your own work out of the players' sight already gives the same small signal.
- **The rules everyone shares use only what everyone can see.** A creature that only some players can see counts as unseen for the rules that must give every player the same answer. A horse you control that a character rides shares no turn with its rider unless every player can see it, a trap your monster sets off goes off without the players noticing, and the corners of its path stay hidden. When that matters, make the creature always visible, or mark it to share its sight. Fog and vision points it out for a mount. Ground counts the same way: a stopping trap that a character walks into on ground only their own player sees stops them as it would in the dark (see [When a trap goes off](#when-a-trap-goes-off)), so light or reveal a trap for everyone when its stop matters.
- **Paths follow each player's own map.** When a player drags their own token, the path finds its way over the ground that player remembers, and past creatures only they can see. Other players see the corners of that path only where they know the ground too. A trap it sets off goes off for everyone, as it does whenever a party member walks into one.
- **Places go by who came first**, then by your ticks, never by what anyone has explored (see **Who sees for themselves** above). A player who doesn't get a place learns only that the places are taken.

## Weather

A scene can have weather: rain, snow, fog, falling leaves, ash or blowing sand, drawn over the map for everyone on that scene, and it stays with the ground when you pan or zoom. It sets a mood, and for a few kinds it also changes how some rolls go. It never changes what anyone can see, so a heavy storm will not hide the map from your players, and anything you want hidden still needs the fog tool.

You set it in the **Light and weather** group of a scene's settings, under Light. Folded, the group tells you how things stand, such as "Dim · Heavy rain · Strong wind", or "Clear" with no weather. Every change reaches your players at once.

![A scene's weather in Light and weather: Rain at its Heavy strength, a Strong wind blowing toward the left, the compass of eight directions, and the Weather rules on rolls switch on, with the rules it applies written under it.](dm-guide/weather-settings.webp)

- **Weather** is Clear, Rain, Snow, Fog, Falling leaves, Ash or Sand. **Strength** picks a light or a heavy version: Light or Heavy for most, **Patchy** or **Heavy** for fog, and **Blowing** or **Sandstorm** for sand.
- **Wind** is Calm, Moderate or Strong, and a wind can blow on a clear day with no weather at all. Pick Clear with a wind for a breezy afternoon. Clear with Calm is no weather.
- **Direction** appears once there is a wind. Its eight buttons are a compass, and the arrow on each points the way the wind goes, as Top-down shows the map's edges. Its help says where the wind blows toward. A wind starts out blowing toward the bottom right.
- Strong wind disperses fog, so a strong wind and fog do not go together. If you pick Fog while the wind is Strong, the app lowers it to Moderate and tells you why under Wind. In the same way, a sandstorm is a strong wind, so picking Sandstorm raises the wind to Strong.

**What it does to rolls.** The rules in the SRD give a few clear effects, and the app applies the ones that need no judgment from you:

- Heavy rain, heavy snow and a sandstorm give Disadvantage on Wisdom (Perception) checks. A creature's roll option shows it ("Dis: Heavy rain"), the roller can change it as they can for a condition, and a roll request's card lists it.
- Strong wind gives Disadvantage on an attack the app knows is made with a ranged weapon, such as a Shortbow or a character's Longbow. A weapon a player imported from D&D Beyond counts by what D&D Beyond says it is, so a magic bow with a name of its own still counts, and one imported before the app read this picks it up at the player's next re-sync. A thrown weapon, or a ranged attack the app cannot tell is a weapon (a spell-like Force Bolt, say), only gets a reminder, so you decide. So does a character's weapon the app cannot place, such as a Longsword, since the app cannot tell how the weapon was used.
- You see all of this on the Dice panel before anyone rolls. A bow's Attack button shows Dis, and the line under the name of the creature's **Actions** says why ("Longbow Dis: Strong wind") along with any reminder, such as the one for a thrown Javelin. When you roll one attack for several creatures at once, the same words appear under it.
- Patchy fog and heavy fog only remind, because seeing through fog depends on what a creature is trying to see, which is a call for you. On the Dice panel their reminder sits under the name of the Skills group, heavy fog's also sits under the name of its **Actions**, and a roll request's card lists it too. Reminders from conditions show the same way, such as Frightened's under Saves and checks and under Skills, and its Initiative reminder under the Initiative button.

![A forest map in a strong wind, Goblin Warrior (4) selected with its action bar open: in the Dice panel, "Shortbow Dis: Strong wind" stands under the name of its Actions, and the Shortbow's Attack carries a Dis tag, while the Scimitar's does not.](dm-guide/weather-dice.webp)

Only creatures whose token stands on that scene are in its weather, so a character with no token there rolls as usual. While the weather has rules, the **Weather rules on rolls** switch says in one sentence what rolls here will do, and under it one line for each part of the weather gives the rule in the SRD's words, so you can see what a roll will do before anyone makes one. Heavy fog's line is in the warning color. When the party is indoors on a stormy scene, turn the switch off: the weather and its lines still show, and the switch says "Rolls here ignore these rules."

Weather is a look and a mood of the moment, so the settings that copy a scene's rules to other scenes ("Like" a scene, and [Using one scene's settings on others](#using-one-scenes-settings-on-others)) leave it alone, a new scene starts clear, and **Duplicate** keeps it. A change of weather is a step in Play history, so Undo puts the old weather back.

**On each device.** Weather moves by default, which costs battery. In **Menu**, **This device**, **Map**, **Weather on the map** is **Moving**, **Still** or **Off**, and the table display's menu has the same three for the display alone. Off only hides the look, and rolls still follow the weather. A phone set to reduce motion, or in Low power, keeps weather still. A device that cannot keep up, by slow frames or by weather taking more than 6% of its time, halves the weather, then holds it still until the page reloads, and says so in the same place once it holds it still. While you use the Builder (`B`), Fog (`F`), Line up grid (`G`) or Trap (`X`) tool, weather stays out of the way on your own device and comes back with the next tool. Players hear a short line from a screen reader when the weather of their scene changes, such as "Weather here: Heavy rain."

## Fog

A scene with fog on, which means one on Explore or Reveal by hand, starts fully covered. You see the fog as a translucent layer over the map, but players see nothing under it. Striped ground is ground none of your players has yet. If your scene's sight is Per player, ground that only some of them have explored is tinted without stripes. The stripes are only on your screen. Tokens, labels and stamps that stand fully under the fog never reach their devices, and neither does anything you built there: floors, walls, doors, heights or stairs. The party's own characters are the exception: players always see those.

![The Fog tool with a draft: dashed outlines of the squares about to be revealed, and Reveal to players in the options row.](dm-guide/fog.webp)

To reveal part of the map, or to cover it again:

1. Pick the **Fog** tool (`F`).
2. Under **Add or remove fog**, choose **Remove fog** to reveal or **Add fog** to hide.
3. Choose a **Shape**: **Rectangle** (drag), **Polygon** (tap the corners, then tap the first one to close it), **Brush** (drag, 5, 10 or 20 ft wide) or **Builder room** (tap a room made with the map builder to reveal all of it).
4. Your edits start as a private draft, drawn as dashed outlines that only you see. When you are ready, publish them with the button in the row: **Reveal to players**, **Fog for players** or **Show players the changes**, depending on whether the draft removes fog, adds it, or does both. Until then, **Undo** takes back your last edit to the draft, and **Discard** throws the whole draft away.

The draft lets you set up a reveal, check it, and show it all at once. If you would rather players see each edit as you make it, switch **When players see edits** from **Draft** (the default) to **Live**. The line above the tool's options tells you whether players see your edits as you make them. If the scene's fog is off, it warns you that players see all of it, or tells you why they can't see the scene. If your connection drops, it says that your edits go out once you're back online. Under **⋯**, **Fog all** and **Remove all fog** cover or uncover the whole scene for the players at once (tap twice to confirm).

**Builder room** fills everything joined to the room you tap, and only walls, windows and closed doors stop it. Close the doors between rooms first, or the reveal spills into the next room. On a hex scene it works the same way with the walls you drew as wall lines: tap inside a room, and the draft takes every hex you could walk to from there without crossing a wall, a window or a closed door. A secret door the players haven't found stops it too, open or shut, and where no wall closes the room in, it runs on to the edge of the map, so check the outline before you reveal it.

The button that publishes the draft counts your edits, such as **Reveal to players (2)**. Each rectangle, polygon, brush stroke or Builder room tap is one edit, however much ground it covers, so one **Undo** takes back a whole Builder room, even one as big as the map.

**With party vision on**, the players' fog also remembers what the party has explored. **Add fog** makes the players forget the ground under its shape, the map the party shares and, on a scene where each player sees for themselves, every player's own map too. The one exception is ground their creatures can see right now, which they explore again at once. **Fog all** makes them forget the whole scene, and what their map remembered of it. Undo brings back your own fog edits, but never the memory they erased: if you undo a Fog all, the ground you had revealed is revealed again, but anything the party had only explored stays fogged until the party sees it again or you reveal it.

### What players' maps hold

On a scene with fog on, a player's device holds only the part of the map the party has discovered: the ground the party has seen, and the ground you have revealed. Nothing of a room nobody has seen reaches their devices. A corridor that runs on into the dark ends where their map ends, with no wall drawn across it. The map image itself still reaches players whole, so on a scene drawn from a picture, the fog is what keeps the picture hidden.

![Ben's phone in the Sunken halls: Bree's torch shows the hall and the start of the corridor, which runs on into the dark with no wall across it. The treasury south of the corridor is not on his map at all.](dm-guide/discovery-player.webp)

**Explored ground shows as the party last saw it.** With party vision on, ground the party has explored but can't see right now stays on their map the way it looked when they last saw it. So if you add a wall, take a door away, or let a monster open a door while the party is elsewhere, their map keeps the old version, and they find the change when they come back and see it. The moment they look again, their map shows the place as it is now. On a scene with fog but no party vision, the ground you have revealed always shows as it is now.

**Building where the party can see.** On ground the party can see, what you build shows on their map as you build it. Rooms you build around them show their outer walls straight away, and their insides stay empty on the players' map, because the party saw that ground empty, until someone looks in. While a stroke of the map builder touches ground the party can see, the builder's row says so: "The party can see where you are building, so they see it as you build. Build before players come here, or tap Fog all when done."

![The map builder on the Open mat, with Bree standing in bright light: a room just dragged out with Rectangle room, and the builder's row warning that the party can see where the DM is building.](dm-guide/builder-in-sight.webp)

**Walking into the dark.** Players can still move their tokens onto ground they haven't seen. If something stops a move there, the token stops at the last spot it could reach, and the note names what stopped it only when the player can see it right now. Otherwise it says only "Something blocks the way.", since their map can't know.

- A wall or a closed door right beside a square they can see is named, even with unexplored ground behind it, so a door in Bree's torchlight still says "A door is in the way. Tap it to open." ("Click it" with a mouse)
- A ledge is named only when they can see the ground on both sides of it, since its height says something about the far side.
- A wall in the dark, or a wall the party only remembers, which may have changed, gets the plain words.
- A wall the party remembers keeps stopping their moves even after you take it away, a one-square step into it as much as a longer drag, until they see that spot again.
- **Teleport here**, which tests no wall, still lands the token where it was dropped, past a remembered wall too. When nothing was named, your log reads "Bree teleported past something they could not see."

**How much a map remembers.** A player's map keeps a copy only of what has changed out of their sight since they saw it, up to a limit. When a change you make would run past it, the app asks first: "Players' remembered map here will be forgotten. Go ahead?" **Go ahead** makes the change, and the ground it runs past goes back under the fog for the players, as if they had never seen it. Undo doesn't bring that back. **Cancel** leaves the change unmade. Undo and Redo ask the same in their own message, with **Forget and undo** or **Forget and redo**.

In the map builder, a rectangle room or a shape is asked about as a whole before any of it is built, so **Cancel** leaves none of it behind. A brush stroke is built as you paint, so the question comes at the point where it would run past, and **Cancel** stops the stroke there. While the app checks, the builder's line says *Checking players' remembered map…*, and the change shows once the answer is in. Until then the builder takes no other change: **Undo** drops the change being checked, while **Redo**, **Forget and undo** and **Forget and redo** do nothing, and their message stays until the check is done. If the connection drops while your **Go ahead** is on its way, the app tells you to check the map, since it can't know whether the change was made.

![The question before a change that would run past what the players' map can keep: "Players' remembered map here will be forgotten. Go ahead?", with Cancel and Go ahead.](dm-guide/forget-question.webp)

**Deleting an image.** If you delete an image from the Library that no stamp on any map uses any more, but that players' maps still show from before, it disappears from their maps too.

**Exporting what players see.** The player view of **Export as image** on a scene with fog on draws what the players' maps hold now, which the app asks the server for: only the ground they have discovered, as they remember it. That works even after you clear the build, since the players may still remember it, and when they have seen none of the scene the app says so instead of making an empty image. The player view of **Export as VTT file** works the same way, so its walls and doors are only those the players' maps hold.

## Generating a dungeon

When you need a dungeon and don't have an evening to paint one, the app can draw it for you from a few choices and a preview: a whole Builder scene, with rooms, corridors, doors, stairs, traps, secret doors, a few lit rooms and some furniture, and a DM-only key to it all. It is an ordinary Builder scene, so you can reshape anything in it with the map builder afterward. Think of it as a floor plan to start from. It can stock rooms with monsters for your party when you ask it to, and it places no treasure, because that depends on your story. The same generator can also add a wing to a scene you already have (see [Adding a wing](#adding-a-wing)).

**Starting.** Open **Scenes**, then **New scene…**, pick **Dungeon** and press **Generate a dungeon**. The name you typed and your **Players see** choice come along into the dialog, so set them first if you want to. The dungeon takes the form's **Grid** too, so pick **Hex rows** or **Hex columns** there for a dungeon on hexes (see **On hexes** below).

![The Generate a dungeon dialog on its default choices: the preview at the left with numbered rooms, the entrance ringed in white and Edit rooms over its corner, Theme, Size, Rooms, Density, Corridors and Corridor width on the right, and "12 rooms, 29 doors (1 locked, 1 secret), 2 traps." in the foot.](dm-guide/dungeon-generator.webp)

**The choices.** Each one redraws the preview a moment after you change it.

- **Theme** is **Dungeon**, **Crypt**, **Cave**, **Mine** or **Sewer**, and each changes more than the floor.
  - A Dungeon has stone and wood rooms, rubble in some corridors, a few pits, and about one door in seven locked.
  - A Crypt is all stone, any room 5 squares across and down or larger has a ring of pillars, and about one door in four is locked.
  - A Cave has rough caverns joined by tunnels that bulge here and there, rock columns in the larger caverns, and no doors at all. Since nothing in a cave closes, one tap of the **Fog** tool's **Builder room** shape reveals every cave the tunnels join, so reveal it a tunnel at a time with a rectangle when you want the party to find its way.
  - A Mine has dirt chambers and tunnels with wooden doors, rubble where the old workings fell in, and open shafts one square across that work as pits.
  - A Sewer has stone halls and corridors that run with water. Water costs double to cross but never closes a way, and a Wide sewer keeps a dry walkway beside its channel. Some larger rooms hold a cistern crossed by dry walkways to their doors.
- **Size** is **Small**, **Medium** or **Large**, which are 30, 50 and 80 squares on a side, or **Custom**, where you type how many squares **Across** and **Down**, from 20 to 100. The line under the choice says what that comes to in feet.
- **Rooms** is how many rooms you want. The line under it says how many the size can hold, which is one for every 90 squares of the map, and no more than 40. It starts at 6, 12 or 20 for the three sizes, and a number you type stays when you change the size, unless the new size holds fewer.
- **Density** is **Sparse**, **Normal** or **Dense**, which sets how much of the map the rooms fill. Sparse makes smaller rooms with plenty of rock between them, and Dense makes larger rooms packed closer together.
- **Corridors** are **Straight**, **Bending** or **Winding**. Straight corridors take the shortest way, with doorways that face each other and a turn only where one is needed. Bending corridors take a few deliberate turns, jogging aside and back, and their doorways sit off the line between the rooms. Winding corridors snake from side to side and, where two rooms stand close, wind around one of them, so they are the longest way round. The rooms stay where they are when you change this choice, so you can flip between the three and compare.
- **Corridor width** is **Narrow** or **Wide**. A Wide corridor and its doorways are 2 squares across, with double doors, so Large creatures can walk through without squeezing once the doors are open.
- **Extra ways around** adds loops, so the way back is not always the way you came in.
- **Dead ends** adds straight corridors 3 to 8 squares long that end in rock, one for about every four rooms and at most 10. With it on, a dead end is not always a sign of a secret door, which keeps your players from searching every one.
- **Heights** is a slider for how many rooms are raised or sunk by 5 or 10 feet, from none at all up to three rooms in four. Its marks are **Flat**, **Few**, **Some**, **Many** and **Most**, and beside its name it counts the rooms, such as "About 3 rooms of 12 off flat ground". You reach each raised or sunk room by a straight flight of stairs from its doors, and the entrance room always stays flat. On a small, crowded map a room may have no space for its stairs, so you can get a room or two fewer than it says.
- **Traps** is a slider too, with the marks **None**, **Few** (about one trap for every six rooms), **Some** (one for every three) and **Many** (one for every two), and a step between each. Beside its name it counts them, such as "About 4 traps". When it is above None, **Party level** picks how strong they are: their save DCs, their damage and the depth of their pits follow the SRD for a party of levels 1 to 4, 5 to 10, 11 to 16 or 17 to 20. The generator uses four of the SRD's example traps: the Hidden Pit, the Spiked Pit, the Falling Net and the Poisoned Needle. They start hidden and never sit in the entrance room. A generated dungeon can also hold a Collapsing Roof across a straight corridor, Poisoned Darts along a long Narrow one, and a Fire-Casting Statue against the wall of a Dungeon or Crypt room, which is placed only where its fire reaches its plate under every area rule, so changing the room's area rules later never leaves it harmless. At party levels 11 and up, a Wide corridor may hold a Rolling Stone: its stone is a hidden Large object token that the trap shows when it goes off.

- **Secret doors** is a slider with the marks **None**, **Few**, **Some** and **Many**, and beside its name it counts them, such as "About 2 secret doors". They sit on extra ways around and on the only door of some rooms, which become secret rooms. A secret door is never locked and never at the top of a stair, and every room but a secret room can still be reached without finding one. A Cave has none, so the row is held at **None** there, and your pick comes back when you change the theme.
- **Lit rooms** is a slider with the marks **None**, **Few**, **Half** and **All**, and beside its name it counts the rooms, such as "About 3 of 12 rooms lit". Each lit room gets the theme's light: a fire pit in a Dungeon, a candelabra in a Crypt, a campfire in a Cave, a lantern in a Mine or a Sewer. Each one is a real light with its SRD radii, so it lights the room for the party.
- **The light line** shows under Lit rooms while it is above **None**. By default the scene starts dark with party vision on, so only its lights and the party's own sight show the party the way. If you would rather start from a lit scene, press **Keep it lit**, and the scene keeps the form's **Players see** choice with the light on **Bright**. The line then offers **Start it dark** to go back. The dialog remembers the tap until it closes.
- **Dressing** is **None**, **Some** or **Full**, and starts on **Some**. It places furniture, bones and clutter from the stamps the app ships, kept off the ways through each room, so a table never blocks a door. **Some** furnishes about two rooms in three, and **Full** furnishes every room.
- **Monsters** is a slider with the marks **None**, **Few**, **Half** and **All**, and beside its name it counts the rooms, such as "About 3 rooms of 12 get monsters". It starts at **None**. Above it, each of those rooms, never the entrance, holds one fight for your party, drawn from the SRD monsters that suit the theme: goblins, bandits, cultists, oozes and constructs in a Dungeon, the undead in a Crypt, beasts, swarms and fungi in a Cave, elementals, constructs, goblins and kobolds in a Mine, and rats, snakes, crocodiles, oozes and wererats in a Sewer. The creatures stand hidden from players until you show them.
- **Difficulty** is **Low**, **Moderate** or **High**, the SRD's encounter difficulties. Each fight spends as much of that budget as it can without going over, and the line under the choice says what that is, such as "Moderate: 900 XP a room for 4 characters at level 3." A room holds up to six creatures, and fewer in a dungeon of many rooms, so there each fight has fewer, stronger creatures.
- **Party** is the party the budget is for, the same editor as in the **Encounters** panel. It starts as the room's characters by level and follows them, so a level-up redraws the fights. Press **Edit the party** to plan for another table size or a level to come, and the dialog keeps that party until it closes. Without a character who has a level, **Monsters** is held at **None** until you set one on a character's card or edit the party here. While both **Monsters** and **Traps** are on, **Party level** follows the party, "Set from the party: levels 1 to 4.", so the traps and the fights are for the same characters.
- **DM key** starts on. It adds a page to the Journal and a numbered pin in each room, both for you alone (see **The key** below). When the Journal has no room for another page, the switch turns off with "The journal is full, so there is no room for a key."

To move a slider, drag it or tap one of the marks under it. With a keyboard, the arrow keys move it a step at a time, **Page Up** and **Page Down** jump to the next mark, and **Home** and **End** go to either end.

The words beside **Monsters**, **Heights**, **Lit rooms**, **Traps** and **Secret doors** are worked out from the rooms of the dungeon you see on screen, the same rooms the line at the foot of the preview counts. When fewer rooms fit than **Rooms** asks for, they follow the smaller number: with 19 rooms drawn, **Monsters** reads "About 9 rooms of 19 get monsters". Until a dungeon drawn for that many rooms stands, such as while a new size is still drawing, they count the rooms you asked for.

Whatever you choose, a room 6 squares across and down or larger may have a dais, a platform 5 feet up with a stair onto it, so you can have raised ground even with **Heights** at **Flat**.

![The dialog scrolled to its last choices, beside the preview with Edit rooms over its corner: Secret doors on Few, Lit rooms on Few with its line and the Keep it lit button, Dressing on Some, and Monsters held at None in a room with no characters yet.](dm-guide/dungeon-generator-rows.webp)

**On hexes.** On **Hex rows** or **Hex columns** the generator draws each room and corridor with wall lines instead of painted floor, much as you would build it yourself on hexes: a wall or a door on every hex side between a room, a corridor, a flight of stairs and the rock. It plays like any generated dungeon. Doors open and lock, **Builder room** in the **Fog** tool reveals one room at a time, and a secret door is a plain piece of wall to your players until you mark it found. A few things change on hexes:

- Rubble and water are difficult ground, pits and a Mine's shafts are hexes 10 feet below the room's floor, and a Crypt's pillars and a Cave's rock columns are walled hexes. The line under **Theme** reminds you.
- **Size** counts hexes as a hex scene's own size does, such as "250 by 250 ft: 50 hexes across and 57 rows down".
- A Wide doorway is three hex sides with a door on each, all in the same state, so a Large creature walks through the middle once they stand open.
- The traps are pits, Poisoned Needles on locked doors, and Falling Nets, Collapsing Roofs and Poisoned Darts in Narrow corridors. A Fire-Casting Statue or a Rolling Stone never appears on hexes.
- A scene holds 4,000 pieces of wall, so a hex dungeon keeps to 3,200 of them and to 24 rooms. When the rooms you ask for would need more, the generator tries one room fewer at a time and says what fit: "Fit 18 of 24 rooms. On hexes every wall is a wall line, so fewer fit: Sparse or Narrow fits more." Sparse rooms and Narrow corridors take fewer walls, so pick them to get closer to the count you asked for.

![Generate a dungeon on Hex rows: the preview of a dungeon drawn in wall lines on the dark board, its rooms numbered and the entrance ringed, and beside it Theme with the line about wall lines and difficult ground, Size with its count of hexes and rows, Rooms, Density, Corridors and Corridor width.](dm-guide/dungeon-hex.webp)

**The preview.** The picture shows exactly what **Make the scene** will build, drawn the way Export as image draws a DM view, with each trap's zone hatched in red, a white ring round the entrance room, a small ring for each light, a red ring on each creature and, with **DM key** on, the number of each room. In the foot, a line counts the rooms, doors and traps, such as "12 rooms, 29 doors (1 locked, 1 secret), 2 traps.", and with **Monsters** on the creatures and the rooms that hold them, such as "12 monsters in 6 rooms". A Cave counts "no doors". After every change, **Make the scene** waits until the new picture is drawn, with "Drawing the dungeon…" in the corner of the preview meanwhile, so the dungeon you make is always the one in the picture.

- If the size can't hold all the rooms you asked for, the line says so, for example "Fit 9 of 12 rooms. A larger size or fewer rooms fits them all."
- When not even two rooms fit, the dialog says so and turns **Make the scene** off until you pick a larger size, fewer rooms or Sparse.
- If your device can't draw the picture, the dialog says so and keeps **Make the scene** off. Press **Reroll** or change a choice to try again.
- With **Monsters** on, the dialog first loads the SRD's monsters, which takes a moment the first time, and says "Loading monsters…" with **Make the scene** off meanwhile.
- A scene holds 500 tokens across its floors, and a dungeon stocks at most 40 creatures. When the rooms you stock would pass that, a line under **Monsters** says by how many, such as "Over the creature limit by 3. Turn a room's monsters off, or lower Monsters.", and **Make the scene** waits until they fit. That only happens on a scene that is nearly full already.

![Generate a dungeon with Monsters on Half: red rings mark the hidden creatures in six rooms of the preview, and beside it Monsters with its help, Difficulty on Moderate at 900 XP a room, and the party edited to 4 at level 3, with "12 monsters in 6 rooms" in the foot.](dm-guide/dungeon-monsters.webp)

**Look closer.** The preview is small on a phone, so **Look closer**, in its bottom left corner, opens the same DM view large. It says "Drawing the dungeon…" at once and then shows the picture in the same viewer a handout opens in, titled with the dungeon's name. Secret doors show as an "S", and traps, secret rooms and room numbers show there too, so it is the place to check a dungeon before you make it. Pinch, double tap, the wheel, **+**, **−** and **0** zoom it, and closing it puts you back on **Look closer**.

![Look closer: the whole dungeon in the viewer, titled "Sunken halls", with its room numbers and the line "The DM view: secret doors, traps and room numbers show only here."](dm-guide/dungeon-generator-closer.webp)

**Reroll and the seed.** **Reroll**, in the corner of the preview, draws another dungeon from the same choices. Every dungeon comes from a seed, a code of 16 letters and digits such as `5K7Q-H2MX-A9F3-TWQ5`, shown in the **Seed** field at the bottom of the choices. The same seed with the same choices makes the same dungeon again on this version of the app at the same feet per square, and with **Monsters** on, for the same party, so press **Copy seed** to keep one you like, or to share it with another DM. It copies the seed in that usual form, however you typed it. You can type a seed in as well, and capitals, spaces and dashes don't matter. A seed from another version of the generator says that it makes a different dungeon now. The dialog remembers your last choices for the room, but never the seed, and the seed is never saved in the scene, so copy it before you make the scene if you will want it later.

**Changing one room.** Sometimes a dungeon is nearly right: the room you picked for the shrine sits flat, or the door you want the party to find first is locked. Rather than reroll and lose the rest, change that one room. Turn on **Edit rooms**, over the top right corner of the preview, and the choices give way to room 1's panel while every room shows its number. Tap or click a room in the preview to open its panel instead, step through the rooms with the two arrows beside its name, and press **Done** to go back to the choices.

The panel sets the room's **Height**, from Sunk 10 ft to Raised 10 ft, each of its doors as **Closed**, **Locked** or **Secret** (each named for its wall and where it leads, such as "West, to room 1"), its **Trap**, its **Dressing**, with **Other props** for a different set of furniture, whether it is **Lit**, and while **Monsters** is on, whether it holds **Monsters**, with its fight under the row, such as "Goblin Boss, Goblin Warrior × 3 · 350 XP", and **Other monsters** for a different fight. The entrance starts without monsters, and you can turn them on there too. Each change draws the dungeon again with the room as you set it. A Trap, Dressing, Lit or Monsters change touches nothing outside the room, while a new height or door can shift the corridors and what lies along them, since stairs need space and doors change the ways through. When an edit can't hold, the panel says why under its row, such as "No room for its stairs, so it stays flat.", and **Reset room** drops the room's edits.

![The Generate a dungeon dialog with room 2 picked: the preview numbers every room and rings room 2, now raised with stairs at its doors, and in place of the choices its panel, Room 2, with Height on Raised 5 ft, its east and west doors with Secret off at the top of the stairs, Trap and Dressing.](dm-guide/dungeon-room-panel.webp)

Your edits hold the dungeon's layout, so the rooms stay where they are while you work. Under the seed a line counts the rooms you changed, "Edited: 3 rooms. The seed alone makes this dungeon without your edits.", a reminder that a copied seed makes the dungeon without them, and **Drop edits** beside it goes back to the seed alone. It asks for a second tap, since nothing brings those edits back. A changed choice, a Reroll or a new seed drops your edits too, and then "Room edits dropped." offers **Bring them back**, which puts the choices, the seed and the edits back as they were. The offer stays while you reroll, and ends once you edit a room of the new dungeon. Edits stay on your device, and **Make the scene** builds the dungeon as you edited it. Changing **Monsters**, **Difficulty** or the party keeps your edits, unless it moves **Party level**.

**Making the scene.** Press **Make the scene**. A dungeon goes out as up to 100 changes, plus one for each creature. The server takes 60 at once, and the rest follow at a steady pace. The foot counts the pieces as the server takes them ("Making the dungeon… 18 of 30"), and **Cancel** becomes **Hide**, which lets you close the dialog while it finishes. The choices, **Reroll** and the seed wait meanwhile, so nothing you touch can change a dungeon already on its way, though **Copy seed** still works. Once you close the dialog on a dungeon that was sent, the **New scene** form starts over, just as it does after **Create**, so you can't make an empty second scene with the same name by mistake. When it is done, the app opens the new scene on your screen with the **Map builder** picked, zoomed on the entrance room so you can see where the party comes in. Only your screen is framed that way: every other device opens it as it would open any Builder scene, so players never learn from it where the entrance is.

![The new scene, opened on the entrance room with the Map builder picked: stairs at its west end lead to the map's edge, a door in its east wall leads on toward room 2, and each room carries a gold numbered pin. In the Scenes panel its Light is on Dark.](dm-guide/dungeon-generator-made.webp)

If the connection is down when you press it, the foot says "Waiting for the server…", and the dungeon is sent when you are back online.

**What players see.** The new scene starts on the **Players see** choice the form had, or on **Explore** with the light on **Dark** when Lit rooms is above **None** and you did not press **Keep it lit**. Nothing of it reaches a player while the players are on another scene. On **Explore** or **Reveal by hand**, they get only the ground the party has seen or you have revealed once you move them there, the furniture only on ground they have seen, and a light only as what their characters see lit. A locked door reads as closed to them, and they see a trap only once they find it. They never get the key, the pins, a Rolling Stone's hidden stone or a secret door, which looks like the wall beside it until you find it for them. The monsters stay hidden from them, even in a room their characters can see, until you show them. If the form's choice leaves fog off, such as **Everything**, a line above the dialog's foot warns you that "Players see this scene without fog, so every room shows at once", so you can change your mind before you make it, and it adds "secret rooms too" when the dungeon has one. On a generated dungeon, one tap of the **Fog** tool's **Builder room** shape reveals exactly one room, since every doorway has a closed or locked door that stops it.

**Secret doors.** A secret door is closed and hidden, and players see plain wall there. A secret room has one door only, and it is secret, so the party meets a blank end of corridor against a room's wall, which is a clue players can reason from, while a dead end stops a square short of any room. When someone searches and finds one, tap it with **Select** and press **Mark found** (see [Walls and doors](#walls-and-doors)). A secret door in a Wide corridor is two edges on squares and three wall pieces on hexes, and you mark each one found.

**The key.** With **DM key** on, the Journal gains a page named for the scene and ending in "key", in a folder called "Dungeon keys", and each room gets a numbered pin in your color, linked to that page. Only you see either. The page opens with how the dungeon was made, the choices and the size in feet, then gives one paragraph for each room, numbered from the entrance outward: its size, its height, its doors with where each leads and whether it is locked or secret, its dais, its light, its traps, its monsters and a trinket from the SRD's Trinkets table, each used once. A stocked room's line reads, for example, "Monsters (Moderate, 350 of 900 XP): Goblin Boss, Goblin Warrior × 3.", the fight's XP against the room's budget. Tap a pin with **Select** to open its page.

**Running the fights.** When the party walks into a stocked room, select its monsters with the **Select** tool, where a box drag takes a whole room's at once, and press **Show to players**. Start the fight from the same selection. The key page says this too, so it is at hand when you need it.

![The key in the Journal: "Sunken halls key", for the DM only, in Dungeon keys, open to its lines about how the dungeon was made, then rooms 1 to 4 with their sizes, doors and trinkets, beside the new scene and its numbered pins.](dm-guide/dungeon-generator-journal.webp)

**Editing it.** Every builder mode edits a generated dungeon, **Fog** reveals it, and **Duplicate** and **Export as image** work as on any scene. On squares all of its walls are automatic, rising around the floor on their own rather than drawn, so a player's map never shows a wall that gives away a room they have not found yet. On hexes they are wall lines, one on each hex side, which **Walls/doors** edits as it does any wall you draw. Its furniture and lights are ordinary stamps and lights, so move or delete them as you would your own, and add more monsters, lights, stamps and labels as you would on a map you built yourself.

**Taking it back.** The whole dungeon goes in as one step in **Setup history**, so one **Undo setup** usually takes all of it back, key page, pins and monsters included, and **Redo setup** puts it back. The app tells you where to find it: "Saved. To undo it, open Setup history in the Menu." It takes more than one step when you used another device as the same DM while the dungeon was being sent, when a co-DM's edit on the new scene stops the steps from merging, or when the server was restarted, which empties the histories.

**Delete scene** in the scene's menu in the **Scenes** panel is the sure way back, since it takes away the scene and everything in it however many steps it made. The key page is the one thing it leaves, in the Journal, so delete that page there. On the scene the players are on, it asks whether to leave them with no map (see [Scenes](#scenes)), and **Undo setup** is refused when it would take that scene away, so if you moved the players to the new scene, move them to another scene before you undo.

If the connection drops during **Make the scene**, the app opens the new scene and compares it with the preview. When everything arrived, it says the dungeon is complete. When it cannot confirm that, it says so, and **Delete scene** in the scene's menu removes the scene. If the server refuses part of the dungeon, which only happens when the room is close to its limits, the scene may be missing rooms, doors, traps, lights, stamps or its key, and the dialog says so with the same two ways back.

### Adding a wing

When the party breaks through a wall you never meant to open, or a dungeon you drew needs a few more rooms, **Add a wing** generates new rooms into an empty part of a scene you already have, joined to one of its rooms. In the **Map builder** (`B`), pick **Add a wing** under **Builder mode** (its chip reads **Wing**), and drag a box over empty ground for the wing's area, from 12 to 100 squares on a side, since a smaller box grows to 12. Then tap the wall or door the wing should open from, and a ring marks it. The line in the builder's row says what it needs next, and once both are set it reads, for example, "Area 30 by 44 squares, joined at the ringed wall." Press **Generate a wing**.

The wall you tap needs empty ground beyond it. On squares that is a wall or door on the grid lines between floor and empty ground, and the wing keeps clear of anything else built in the area. A wall becomes a closed door, and a door keeps its state. On hexes it is a wall or door one hex side long on a room closed all round, and the area must not cover walls or other build. A Wide wing needs a wider opening: a wall two squares long, or three hex sides that open two hexes onto two. When a wall can't be joined, the row says why, such as "Tap a wall or door between floor and empty ground." The row judges only the wall itself, though. When something stands too near the wall for a doorway, the ring stays and the row still reads "joined at the ringed wall", and the pane's foot says why once you press **Generate a wing**: "Something stands too near that wall for a doorway. Tap another wall."

A wing needs a wall to join, so on a map with nothing built the row offers **Generate a dungeon** in place of **Generate a wing**, for when you came here wanting a whole dungeon. It opens the dialog described under [Generating a dungeon](#generating-a-dungeon), and **Make the scene** adds the dungeon as a new scene, on the same grid as the map you were on, which stays as it was. If you want a wing instead, draw a room first. On hexes that means a closed room of wall lines, tapped from corner to corner in **Walls/doors**, since **Rectangle room** and **Shape room** paint ground only on squares. The row offers the same on a scene whose **Automatic walls** are **Off**, as on a Universal VTT map, since a wing there would stand without walls.

The wing keeps to the area you drag. Its rooms and corridors stay inside it, and the corridor to the wall you tapped runs only over the ground between the area and that wall, so drag the area out from the wall, or close to it. When no way fits there, the foot says so, and **Reroll** often finds one. If the party can see part of the area or the wall, or you have revealed it to them, the row warns you that they will see the wing appear there. Ground they only explored doesn't count, because their remembered map keeps the old ground there until they see it again.

The wing pane opens beside the map, on the side away from the area, and the planned wing shows on your map as a faded ghost that only you see. The pane holds **Reroll** for another layout, **Edit rooms**, and the dialog's choices from **Theme** to **DM key**, **Monsters** starting at **None** each time, less **Size**, since the area you dragged is the wing's size, and less the seed and **Keep it lit**. With **Edit rooms** on, the ghost's rooms show their numbers, W1 and on, and a tap on one opens its panel in the pane, named the same way ("Room W3"), to change it as in the dialog. On a phone the pane is a sheet over the lower part of the map. The foot counts the rooms, doors, traps and monsters beside **Add the wing**, or says why no wing fits, such as "Could not fit two rooms." Close the pane, or press `Escape`, to look at the map, and the area and the ringed wall wait for you.

![Add a wing on the Keep: the wing pane docked at the left with Reroll, Edit rooms, the area's size and the choices from Theme to Density above Add the wing, and on the map the hall, its ringed south wall and the faded ghost of a Crypt wing inside the dashed area.](dm-guide/dungeon-wing.webp)

When you press **Add the wing**, the app first checks the new rooms against the map your players remember. If the wing would push their memory past what it can hold, the pane asks before anything is forgotten. If the wall you tapped has changed meanwhile, the pane closes so you can tap it again, and if a token or anything else has moved into the area, the pane plans the wing again for you to check. Nothing lands in either case. The wing then goes in as one step in **Setup history**, "adding a wing to the scene Keep", so **Undo setup** takes it back, on the players' scene too, as long as someone stays in the room: Setup history empties once everyone has left it (see [Undo, Redo and Setup history](#undo-redo-and-setup-history)). With **DM key** on, its key is a page of its own in "Dungeon keys", named for the scene, such as "Keep wing key", and its pins carry W numbers that follow any the scene already has, so a second wing's rooms never share a number with the first's.

On a scene whose **Automatic walls** go **Around floor only**, as on a map image, a stair makes no walls, so a wing there stays flat: **Heights** is off, and the wall it joins must have its floor at ground level.

## Map phases, imports and exports

**Map phases** are other images of the same map, such as the village at night, or the same village on fire. When you switch phases, the tokens, fog and build stay exactly where they are, and only the picture changes. Players only ever receive the phase that is showing. A map scene can have up to 8 phases, its first image included.

1. In the scene's **Map phases** section, press **Add a phase** and pick an image with the same shape as the map. The current image becomes the first phase, named "Day".
2. Once there are two or more phases, their names stand in a row under **Map phases**, and a tap on one shows it. On a computer, the **Phase** menu in the top bar does the same.
3. **Edit** lets you rename a phase, move it up or down the list, or remove it.

A phase can also set the scene's light. Under **Light and weather**, **Light per phase** picks Bright, Dim, Dark or **Leave the light** for each phase, so switching to Night can make the scene dark. It won't turn party vision on by itself, though, and light matters only while party vision is on. A phase with its own light also takes the scene off Time of day (see [Time of day light](#time-of-day-light)).

You and a co-DM can prepare one map together. While you rename Day, your co-DM can make Night dark, and both changes stay. A new image goes to the phase you picked it for, even if the map has switched to another one by the time it is uploaded, and the app tells you which phase still shows. If your co-DM has removed the phase you are changing, or moved the one beside it, the app says so and leaves the list as it is.

**Universal VTT files.** If you make maps in Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog, you can bring in a whole map, walls, doors and lights included. Press **New scene…** in the Scenes panel, pick **VTT file**, then press **Choose files** and choose a `.dd2vtt`, `.uvtt` or `.df2vtt` file. The app reads the file and shows you what it found ("412 walls (380 on the grid, 32 free), 14 doors, 3 windows, 9 lights") before it makes anything. Then choose:

- **Objects block sight and movement** (offered when the file has objects).
- **Portals that don't block light import as** **Windows** or **Open doors**.
- **Players see**: **Explore**, **Reveal by hand**, **Everything** or **Like** the scene on your screen, starting on your room's choice for new scenes. An imported map brings its walls, so Explore works on it from the start.
- **Light, for party vision**: the app suggests Bright, Dim or Dark from the file and says why. Like sets it to the copied scene's light, and you can still change it.

**Maps that bring their own lights.** Some files carry lights with the map: torches, lamps, glowing crystals. When yours does, the import starts the scene dark on **Explore**, so those lights show the party what they reach and the rest stays in shadow, and the summary opens by telling you how many lights the map brings. If you'd rather keep the map lit, press **Keep it lit** beside that line. The scene then starts Bright, and **Players see** goes back to your room's choice. **Start it dark** changes your mind again. A daylit map, one whose file sets its ambient light at 70% or brighter, keeps its daylight, and a map whose art is already lit but brings no lights starts Bright.

![Import a Universal VTT map for Lantern road: "This map brings 4 lights. The scene starts dark with party vision on, so they light it for the party." with Keep it lit beside it, then the map, 100 walls and 4 lights found, and Players see on Explore.](dm-guide/uvtt-lights.webp)

Press **Create scene** to make it, and keep the page open until the walls have been added. One **Undo setup** in **Setup history** takes the whole import back. An imported scene has **Automatic walls** off, since the file brings its own walls, and it is always on squares, since the file states its own square grid (see [Hex grids](#hex-grids)). Arkenforge draws each door as an outline, and the app brings it in as the one door on the wall. A light placed far outside the map is left out, and the summary says so, so the rest of the map still comes in. A phone can only take files up to 40 MB, so import large maps on a computer.

**A scene from several files.** A tower drawn as one file a level can come in as one scene. In the file picker, choose several files at once and "New scene from 3 files" opens. It lists them lowest floor first, in file-name order with numbers read as numbers, so `Level 2` comes before `Level 10`, and the line at its foot says "Each file becomes a floor, the first the lowest." Each row has a **Floor name**, which starts as the file's name cut to 40 characters, and **Move up** and **Move down** buttons, such as "Move Level 2 up", for when the order is wrong. Since the first row is the lowest floor, **Move up** moves a file down the tower. **Scene name** starts as the first file's name cut to 40 characters, like the Floor name, but takes up to 80. Press **Make the scene**, and when it finishes the app says "Crypt is made with 3 floors, with every wall, door and light. To undo it, open Setup history in the Menu." Each floor starts as its file would alone on your room's defaults, with its lights, walls and doors, and arrives unreached by the players, as any floor from a file does. One **Undo setup** takes the whole scene back.

- Files whose names share their first 40 characters get "2", "3" and on in the rows. If you type the same Floor name twice, or empty one, the field keeps what you typed and a line under it says what the floor will be called, such as "Will be Crypt 2." An emptied name takes its file's, and the Move buttons, the steps and the floors themselves use those names.
- A scene holds 8 floors and a room 50 scenes, and a pick that would pass either is refused before anything uploads.
- A damaged file or a failed upload sends nothing and leaves the rows for you to try again.
- Files that **Export as VTT file** made from a tower, named like `Tower - 01 - Ground floor.dd2vtt`, keep their names: **Scene name** starts as Tower, and each **Floor name** as the words after the number.

![New scene from 3 files on the DM's screen: Level 1, Level 2 and Level 3 listed with their Floor name fields and Move up and Move down buttons, Scene name Crypt under them, and Make the scene in the footer.](dm-guide/floors-several-files.webp)

![Export as image, under Export in the scene's settings: Pixels per square, Player view or DM view, and Grid.](dm-guide/export.webp)

**Exporting a map.** **Export as image**, under **Export** at the end of the scene's settings, saves the map image and the build as a PNG file, without tokens, drawings or fog. Choose how many **Pixels per square** to draw, 50, 70 or 100, then the **Player view** or the **DM view**, and whether to include the **Grid**. On a hex scene the same choices read **Pixels per hex** and **Hex lines**. The player view draws secret doors that haven't been found as plain walls, and leaves out DM-only stamps and lock marks. On a scene with fog on, it draws only what the players' maps hold (see [What players' maps hold](#what-players-maps-hold)), and needs a connection to the server. Press **Make image**, then **Download**, or **Save or share** on a phone or tablet that can share files. The file name carries the grid size, such as `crypt-30x20-70px.png`, so this app and other VTTs can set the scale when you import the image later. A hex scene's file is named like `crypt-hex-70px.png` instead, since a size in squares would mislead.

**Every floor.** On a scene with floors, **Floors** appears under the size choices with **This floor** and **Every floor**. Every floor makes one picture a floor and saves them together in one `.zip` file, named like `tower-30x20-70px.zip`, with `-dm` after it for the DM view. The pictures in it are `01-ground-floor.png`, `02-upper-floor.png` and on, numbered from the lowest floor among the floors the file holds. The button reads **Make the file**, and while it works it says "Making Upper floor (2 of 3)…". Each floor has to stay within 16.7 million pixels at your size and the whole file within 67 million, and a scene too big says "Every floor at this size is too much for one file. Pick fewer pixels a square." and leaves the size to you. The player view holds only the floors the players have reached or stand on, and says so, "Players have reached 2 of Tower's 3 floors, so the file holds those." A floor the players have reached but hold nothing of is drawn as its background, so a floor keeps its number.

![Export as image in the Scenes panel with Every floor chosen: Floors on Every floor, Version on Player view, and the note "Players have reached 2 of Tower's 3 floors, so the file holds those." above Make the file.](dm-guide/floors-export-every.webp)

**A VTT file.** **Export as VTT file**, beside Export as image, saves the scene as a Universal VTT file with its map image, walls, doors, windows and lights, the same kind of `.dd2vtt` file Dungeondraft makes. Use it to take a map you built here to Foundry, Fantasy Grounds or Arkenforge, or into another room of your own. Choose **Pixels per square** and the **Player view** or the **DM view**. The player view holds what your players can see: the walls they have seen, a secret door they haven't found as a wall, and no lights, since only you know where those are. The DM view holds every wall and door, each secret door as a plain door, and every light that is on, so keep that one to yourself. Either way the map image is drawn as players see it, so the art never gives a secret door away. Some things stay in your room, since the file has no place for them: heights, traps, tokens, fog, locks, and doors standing open, which the file writes closed. Press **Make the file**, then **Download**. Before it hands you the file, the app reads it back the way its own import would, and when a wall would come back changed, as when a door sits very close to a wall, a note under the file says so. On a hex scene the file still reads as squares, since that is what other VTTs expect, and the walls along your hexes come with it as lines off the grid.

![Export as VTT file in the Scenes panel with Every floor and the DM view chosen: the help for the DM view, the line naming what stays in the room, and "Made Tower (DM).zip: 3 floors at 70 px per square" above Download.](dm-guide/uvtt-export.webp)

To move a whole tower, choose **Every floor**. The app makes one file a floor and saves them in one `.zip`, `Tower.zip`, with files named `Tower - 01 - Ground floor.dd2vtt` and on. Open the zip in your phone's Files app or on your computer, then press **New scene…**, pick **VTT file**, press **Choose files** and choose all of its files at once, and the tower comes back as one scene with its floors' names (see **A scene from several files** above).

## Animated maps

Many map makers sell their battle maps as short looping videos: water that ripples, torches that flicker, a portal that swirls. You can use one as a scene's map, and it moves on everyone's screen under the tokens, the fog and the weather. This only works if whoever runs your server has turned animated maps on. Until then the pickers take images only.

Pick the video wherever you would pick a map image: **Map image** under **New scene**, the scene's **Map image** settings, or **Add a phase**. A WebM, MP4 or MOV file works, up to 64 MB and 10 minutes long. If a pack offers both a WebM and an MP4, the MP4 (H.264) plays on the most devices.

Videos you record on a phone work too, even when you held the phone upright or the camera stored pixels meant to be stretched wider. The app reads how to turn and stretch the video when you upload, so the map shows it the way your phone did, and it looks the same on every player's device. On an iPhone, first set **Settings**, **Camera**, **Formats** to **Most Compatible**, because the iPhone's usual High Efficiency (HEVC) videos don't play in most browsers. The app turns those away and tells you how to export one as H.264 instead, for example with **Export As** and **Greater Compatibility** in QuickTime Player on a Mac. A phone records about 130 MB a minute at 1080p, so a phone clip under the 64 MB limit runs for roughly 30 seconds, which is plenty for a loop. The uploaded copy leaves out the phone's location, the faces it noticed and the phone's name.

Your device first reads the video's first frame, which becomes the map's still. Then it uploads the video and the still, and the button shows each step with its percent ("Uploading the video… 42%"). The grid is looked for on the still, just as for an image, and a name like `crypt_30x20.webm` sets the scale. **Cancel** stops the upload at any step.

![The Map image settings of a cavern whose torchlight flickers: "A 1280 × 1280 px video, 0:02, looping. Its first frame is the still." and "Moving on this device.", its buttons with Use the still only, and the Map phases list with Day marked Video.](dm-guide/animated-map.webp)

For a turned or stretched video, or one your device can't open before it uploads, the still is read again from the uploaded copy, and the button says "Reading the first frame…" a second time. Some devices can't read that either, such as an iPhone before iOS 17.4 with a WebM file. The form then asks you to **Pick a still image** for it, such as the picture that came with the map, and keeps the video it already uploaded, so you never wait for it twice. The still has to be the video's shape as it shows, so a video recorded upright needs an upright still. On an iPhone in Low Power Mode, **Try again** usually works, since a tap lets the video open.

**On each device.** The row under the map's size tells you what your own device does: "Moving on this device.", or "Still on this device:" and why. Every device decides for itself and shows the still when it should: when its **Animated maps** setting in **Menu**, **This device**, **Map** is **Still**, in Low power, with reduced motion, in Isometric, while you use the Builder, Fog, Line up grid or Traps tool, when it can't play the file smoothly, and on Phone size map detail for a video larger than 1920 × 1080 or faster than 30 frames a second. A device that the video slows down stops it until the page reloads. The table display's menu has its own Animated maps choice. No sound ever plays, and devices don't keep in step with one another, which a looping map never needs.

**Use the still only**, last on the line of ways to bring an image, keeps the still as a plain map and drops the video. It is one step in **Setup history**, so **Undo setup** brings the video back. Each map phase can be a video or a still, and the phase list shows "Video" after a video phase's name. Players only ever get the video of the phase showing.

Your **Library** lists each video among the maps as a film strip with its length. Tap it to watch it large, see its size and how much space it takes, and delete one that nothing uses. A video counts toward your room's storage, and Export as image, thumbnails and Isometric all use the still.

# Running fights

This part covers what you use once the dice come out: monsters and encounters, tokens and their HP, Initiative, rolls, areas of effect, Legendary Actions and other uses, the alerts a fight raises, movement, mounts and dragging, and traps. Read the sections for the tools you plan to use before a session, and keep the guide open during play for the details.

## Monsters

The **Monsters** panel (DM only) holds the 330 monsters of the SRD 5.2.1, along with any your room has added. Use it to look up a stat block or to put monsters on the map. In a stat block, an outline around one of the six ability boxes means the creature is proficient in that saving throw. The boxes here stay plain, since no creature stands behind them. Once a monster is on the map, the boxes in its token's stat block roll (see [Rolling from a stat block](#rolling-from-a-stat-block)).

![A monster's page in the Monsters panel: the Goblin Warrior's place card with How many on 4, Average HP (10) and Hidden from players ticked and Place 4 on the map, then Token image open with Change image, 3D model and the icon's credit, and the stat block under it.](dm-guide/monsters.webp)

**Finding a monster.** Type in **Search** (`goblin`, `undead`, `huge`), and your words are matched against each monster's name, type and size. You can add a challenge rating to the search as well: `cr 5` for one rating, `cr 1-5` or `cr 1/2-3` for a range, or `cr 10-` for 10 and up. **Filters** narrows the list further by challenge rating, creature type, **Legendary**, **Has a lair**, size, immunities, resistances, vulnerabilities, movement, senses and alignment.

Filters stay on for this room on this device, and the encounter builder shares them, so if a list looks shorter than it should, check whether a filter is still on. The SRD uses the 2024 names, so look for "Goblin Warrior", "Goblin Boss", "Bandit" or "Wolf".

**Placing monsters.** Tap a monster to open its page, then fill in its place card:

1. Set **How many** (1 to 20).
2. Keep **Average HP**, which says the number, such as "Average HP (10)", or untick it and type the **HP for each**. The app doesn't roll Hit Points for you.
3. Tick **Hidden from players** for an ambush. Players' devices never receive hidden tokens, so nobody can find them early.
4. For a monster with a lair, tick **In its lair** to give it the extra legendary uses and XP it has in its lair, or, for one whose stat block lists lair actions alone, the Lair tag in a fight (see [In its lair](#in-its-lair)).
5. Press **Place on the map** (or **Place 4 on the map**), then tap the map. The copies spread out to the nearest free squares around your tap, and go past a wall only when no free square is left on your side of it.

You can also place them without a mouse. Press **Place on the map** by keyboard, and a dashed marker shows the monsters in the middle of the map. Move it with the arrow keys, or hold Shift to move it 5 squares at a time, and press Enter to put them down there. If you don't mind where they stand, press **Place in the middle** in the tool's options, which also works with a screen reader on a phone. Characters, encounters and map pins use the same marker.

The copies are numbered as the party meets them. The first one the party sees on a scene reads "Goblin Warrior". When they see a second, then or later, it reads "Goblin Warrior 2", and the first becomes "Goblin Warrior 1" if it is still there. Each one after takes the next number when the party first sees it. While you place several that the party has not seen yet, your map shows in brackets the number each would take, such as "Goblin Warrior (1)" and "Goblin Warrior (2)". Each token placed is its own undo step.

- Copies the party sees at the same moment, as when a door opens on a whole band, are numbered top to bottom and then left to right, so four Goblin Warriors in a line across a corridor read 1 to 4 from the left. On a scene where players see for themselves, those numbers follow no order on the board, because an order by place would let one player work out where creatures only another player can see are standing.
- Numbers follow the name your players read: creatures whose names you hide read "Unknown creature 1" and "Unknown creature 2", and an Orc you show as a Goblin is numbered among the Goblins and reads "Orc (as Goblin 2)" on your map.
- A number is never given twice on a scene, so after Goblin Warrior 3 is deleted, the next one the party sees is Goblin Warrior 4.

**Your room's own monsters.** **New monster…** opens the editor for a monster of your own. If the monster is in a book your group owns, **Paste a stat block…** opens the editor with a box to paste its text into, and **Read the stat block** fills in the fields from it. It reads both the 2024 and 2014 layouts, and lists anything it had to guess ("No Initiative was given, so it is the Dexterity modifier."). Check the fields, then press **Save**. Room monsters stay in this room and its backups, and players never see their stat blocks. To start from an SRD monster instead, open its page and press **Copy to this room's monsters and edit** in the three dots. **Delete monster**, in the three dots of a room monster's page, asks first and leaves the tokens made from it on the map.

If another program has saved the monster as a stat block file (its name ends in `.statblock.json`), press **Open a stat block file** in the editor, or on a computer drag the file onto the editor. The app reads the file on your device and fills in every field, just as a paste does, and keeps the token image you chose. Check the fields, then press **Save**: nothing reaches your room before that. If the app can't read the file, the fields stay as they were and it tells you why, such as a file for another game or one saved in a newer format than your server's version reads. The same button works when you or a player edit a companion's stat block.

For a legendary monster, the editor looks for two names in particular. A trait named "Legendary Resistance (3/Day, or 4/Day in Lair)" sets its Legendary Resistance, and a first Legendary Action named "Legendary Action Uses: 3 (4 in Lair)" sets its Legendary Actions, so its tokens get the right number of uses. There is no separate section for lair actions.

**Token image.** Every SRD monster comes with a token picture of its own: an icon from game-icons.net on a disk colored by the monster's creature type, such as a wolf's head on brown for a beast or a skeleton on black for the undead, with dragons in their own colors. A pack of wolves stands apart from a band of goblins before you have chosen a single picture. On a monster's page, open **Token image** to see that default with its credit. **Change image** sets a picture of your own for this room, which every new token of that monster then starts with (the image picker's **Starter** tab is a good place to look). **Use default icon** goes back to the default. **3D model**, beside them, gives the monster a figure to stand as in Isometric (see [3D models](#3d-models)). To give the picture and its model to the tokens already on the map too, press **Apply to N tokens on this scene**.

## Encounters

The **Encounters** panel (DM only) lets you prepare fights ahead of time: which monsters, how many, and how hard the fight will be for your party. Players never see your encounters, only the tokens you place from them.

![The encounter editor for the Road ambush: Goblin Warrior, Goblin Boss and Wolf with their counts, the field that adds more, Placement and Party folded, and the XP budget with Low in color, since this encounter is 500 XP, over Place on the map and Saved.](dm-guide/encounters.webp)

1. Press **New encounter…** and give it a name ("Ambush at the ford").
2. Search under **Add** (`goblin`, `cr 1-3`) and tap a monster once for each copy you want. It stays under your finger while you tap, and shows how many the encounter holds so far, such as "×2". Each line above has a count you can change, and a trash can, which asks before it takes the line out. A monster with a lair also gets **In its lair** on its line (see [In its lair](#in-its-lair)).
3. Read the **XP budget**. It shows the **Low**, **Moderate** and **High** budgets for your party, colors the one your encounter falls into, and sums it up: "This encounter: 1,250 XP · Moderate, 250 XP left". Folded, and at the foot of the panel, it still gives that sum. The party is the room's characters at their levels. To budget for a different group, such as a party with a guest, open **Party**, press **Edit the party** and set rows of "Characters" at "Their level".
4. Press **Save** at the foot of the panel. It reads **Saved** until you change something. **Delete encounter** is in the **⋯** at the top of the panel.

You don't have to finish an encounter in one go. If you switch to another panel, say to set a level on a character's card, or close the sheet on your phone, **Encounters** shows the editor as you left it when you come back. The back button is how you leave the editor, and it asks "Discard changes?" first when you have changes you haven't saved. **Leave room** asks too, but reloading the page loses those changes, so save before you do.

If you run the game with another DM, you can both have the same encounter open. What they save shows up in your editor, except in a part you are changing yourself. When you have both changed the monsters, your list stays and a message names what they saved that yours doesn't have, such as "Ogre ×1". Add those monsters to your list before you press **Save** if you want to keep them, because your list replaces theirs. If their save arrives while yours is on its way, yours waits, and the same message shows first.

**Placing an encounter.** Open the encounter, then press **Place on the map** at the foot of the panel and tap the map (or [use the marker](#monsters)). **Placement** holds the ways to do it:

- Turn on **Hidden from players** to place the monsters unseen.
- If a fight is already running, **Add them to the fight** (on to begin with) gives them rows in the Initiative tracker, with identical monsters grouped to share one Initiative.
- Press **Place in the middle of the view** to put the monsters down at once.

The monsters go on the scene you are viewing, with average HP and their monsters' images, the biggest closest to where you tapped. One undo takes them all off the map again. An encounter can hold up to 50 creatures of up to 20 kinds.

## Tokens

Tap a token with the **Select** tool to open its **action bar**, which holds what you do to a token most often during play. For everything else about it, open the **Token** panel.

Objects and markers draw under creatures, and a larger token draws under a smaller one, so a Medium creature standing on a Huge one stays in sight. Filled shapes you draw sit under lines and outlines, and text sits over both, so a fill never covers what is drawn or written on it. Of two filled boxes that overlap, the lower one on the map draws over the other, and a box you draw inside another from the same corner draws over the bigger one, so it never hides inside it.

On a computer, a tablet or a phone held sideways, the bar opens as a window at the top right of the map, whichever token you tap, so its HP entry is always where you left it. You can drag it by its header to move it out of your way.

On a phone held upright, the bar rests as a strip across the foot of the map. It shows the token's name with its AC and HP under it, and the controls you use most: **Damage**, **Heal**, **Temp HP** and **Set** in one frame, the HP field with **Apply** under them, a **Use 9** chip once someone has rolled damage, and as many of **Conditions**, **Uses** and **Hide** as fit. **Roll** stands beside the name, and on a narrow phone **Conditions** stands there first, as an icon, a frowning face. Where the four ways to change HP have no room side by side, one box left of the field shows the way you picked and opens the others. A creature at 0 HP has a **Crit** button too, in the row or beside the name, for a Critical Hit that counts as two failed Death Saves. The strip stays where it is while you pan, so you can bring any token into view above it, and when it opens it moves the map just far enough to keep its token in sight.

Press **Expand** (a chevron pointing up, with its name beside it where there is room) to grow the bar up the screen and show all of it, and **Collapse** to rest it again. **Conditions** and **Uses** in the strip open the whole bar with their list showing, and closing the list rests it again. On a screen too short for the bar to grow, the strip scrolls instead, and **Scroll for more** takes Expand's place.

![The DM's phone held upright on the forest road, Goblin Warrior 4 tapped: its action bar rests as a strip at the foot of the map, with its name and "AC 15 · HP 4/10", Roll, Expand and Close, then Damage, Heal, Temp HP and Set, and the HP field, Apply and Conditions under them.](dm-guide/phone-strip.webp)

The fight's alert cards and the app's toasts stay above the strip and leave a band of map clear over it, and the cards fold into their one row when they would leave no band. Where the map above the strip is short, a new toast shows as one row over the top bar, and the alerts' row moves into the strip's header until the toast goes. Tap the toast's words to read the whole message.

![A goblin's action bar: AC, HP, Speed and PP, then Damage, Heal, Temp HP and Set over the HP field and Apply, and the Fireball's 29 waiting as a chip. Under them stand Stat block and Roll, Conditions and Hide, its saves, and More folded.](dm-guide/action-bar.webp)

The whole bar, as the window on a wider screen or the expanded bar on a phone, holds, from top to bottom:

- The token's AC, HP, Speed (after the footprints) and **PP** (Passive Perception), as the Token panel shows them, then its **HP entry** under **Hit Points**, with **Mark dead** at the right of that line. On a short bar, as on a phone held sideways, the entry stands right under AC and HP as one row, where a tap on **Damage** opens the other three ways, **Mark dead** ends their line, and **More stats** holds the rest of the numbers.
- **Stat block**, which opens the creature's full stat block in the Token panel, and **Roll**, which opens its roll options in the Dice panel.
- **Conditions** and **Uses**, which open their lists right under the buttons, and a second tap closes them. **Uses** appears only for a creature with something to spend, such as Legendary Actions, a breath weapon that recharges or a character's Rage (see [Uses and Legendary Actions](#uses-and-legendary-actions)). Beside them stands **Hide from players** (`H`, an eye struck through). Once a token is hidden, the same button reads **Show to players**.
- The conditions the creature has, by name, and "Hidden from players" while it is hidden.
- **Go up** or **Go down** on stairs or a ladder between floors (see [Stairs and ladders](#stairs-and-ladders)), **Undo move** for a player, **Open door** or **Close door** when their token stands by a door, and the switch **Last move uses no Speed** once the creature whose turn it is has moved, for a shove or a teleport (see [Measuring and movement](#measuring-and-movement)). Each is there only while it can do something.
- For a monster or NPC, its six saving throws and its resistances, immunities and vulnerabilities, which only you see.
- **More**, which holds what you need a few times a night. It stays open or shut as you leave it, and a phone's expanded bar shows it all:
  - **Elevation**, the creature's height in feet, with **−** (or Page Down) and **+** (or Page Up), 5 feet at a time. Raised and lowered ground counts, so a goblin standing on a 10-foot ledge is at 10, and distances count it. Under it is **Size**, whose **−** and **+** step the creature one size smaller or larger, for Enlarge, Wild Shape or a polymorph. The **+** and **−** stay under the pointer while you press them, whatever the first step brings.
  - The switches **Multi-select** and **Locked** (`L`), which keeps everyone from dragging the token, you included.
  - **Light**, on a scene with party vision or while the token carries a light, **Attach** (see [Mounts, familiars and dragging](#mounts-familiars-and-dragging)), **Place freely once**, which lets the next drag drop the token between squares (see [Moving a token](#moving-a-token)), and **Duplicate**.
  - **Delete**, at the right, which first asks and tells you what goes with the token. The Delete key deletes at once, and Ctrl+Z takes it back.

The three dots in the window's header hold **Details**, which opens the Token panel, and on a token a player owns, **View as Ana** (see [View as a player](#view-as-a-player)). Where the header has no room for the dots, both stand as buttons in the bar. On a phone **Details** stands in the bar, after **Roll**, wherever the line has room for it.

A word with a dotted line under it, such as **PP**, **Init** or **Elevation**, explains itself: press it for its full name and what it means. A player who has never heard of Passive Perception can find out from their own character's numbers, without stopping the game to ask.

The arrow keys move the selected tokens one square at a time, or one hex on a hex scene.

**The Token panel** starts with the token's picture and name, and a line that says what it is and how big: "Monster, CR 1/4 · Small (5 ft)", say, or "Companion of Bree" for a companion, whose picture also wears a small portrait of its character. Press "Companion of Bree" to open Bree's page in **Characters**. Under that line, tags show when the token is **Hidden from players**, **Locked** (after a padlock) or has its **Name hidden**, and when it rides, carries or drags another. Under them sit its quick numbers, the ones you reach for most in a fight: AC, Speed, **PP** (Passive Perception), **Init** (its Initiative bonus), its elevation, and a link to its sheet.

Next comes the creature's HP on one line, "Hit Points" and "21 / 27", with **Mark dead** at its right end and the entry to change it below. The pencil opens the creature's maximum and Temporary HP. For a character with spell slots, a button shows what is left by level, such as **Slots 4, 2**. In the middle of a fight those are the numbers you change most, so on a computer or a tablet they stay in view while you scroll through the rest of the panel. On a phone, swipe the sheet up to fill the screen and they stay there too. A character's page in **Characters** has the same row under its name.

The creature's stat block follows, open or shut as you last left it. Shut, its line names the block, such as "Wolf, CR 1/4". Open, it starts with what a fight asks for: a monster's actions and its abilities, or a character's abilities and skills. The six ability boxes roll the creature's checks, saves and skills right there (see [Rolling from a stat block](#rolling-from-a-stat-block)).

Under the stat block, the creature's conditions stand in a line with **Add a condition** at its end, and while the creature is in a fight, **Reaction used** below them is the same switch as in its tracker row.

The rest of the panel is sorted into groups by what you use them for. Each group folds as one, so you can keep open only what matters right now:

- **Uses and rest**: the same list of uses the action bar and the tracker row show, there whenever the creature has something to spend, with each count shown as pips (see [Uses and Legendary Actions](#uses-and-legendary-actions)), and its rests. It stands open until you shut it, and then its line still says what is left, such as "Legendary Actions 2/3, Fire Breath ready, 1 more".
- **Notes**: the token's notes (see below).
- **Position**: its elevation and facing, **Range rings** (up to 4 circles, such as 30 and 120 ft, for checking reach and range), its **Attach** controls, as in its action bar, and **Sight**.
- **Image**: change, crop or remove the token's picture, give it a 3D model to stand as in Isometric (see [3D models](#3d-models)), and its other images.

The panel holds everything the action bar and the tracker row offer, each in the group where you'd look for it. A player sees the same: a player whose character a goblin is dragging finds **Let go** beside their character's name in the goblin's Position, even though the goblin isn't theirs.

A folded group sums up what it holds on its own line, such as "On the ground" for Position, so you can check on a creature without opening anything. Your device remembers which groups you open and close. Folded at the foot of the panel are **Stats** (size, AC, Speeds, Initiative bonus, Passive Perception and senses, and for a legendary creature how many Legendary Actions it gets a round and Legendary Resistances a day), **Token settings** and **Owners**, then **Delete** at the right. A player you've lent a character's token, but not the character, gets **Stats** with only its **Size**, as in its action bar.

**Token settings** holds the options only you can set:

- **Name**, which you can also change by pressing the name at the top of the panel, and **Hide the name from players**, with a **Name players see** in its place ("Unknown creature"). A token that hides its name reads as a stranger, even one that plays a party member, whose own name stays in The party (see [A party member in disguise](#a-party-member-in-disguise)).
- **Kind**: Player character, NPC, Monster, or Object or marker. **Ring**: ally, neutral or hostile, shown as the color of the ring around the token. A hostile creature's ring is doubled, so you and your players can tell friend from foe without relying on color. A token drawn very small keeps one ring until you zoom in.
- **Layer**: Creatures, or Objects, which sit under creatures.
- **Players see HP as**: **Nothing**, **Healthy, Bloodied, Dying, Dead**, **A bar** or **Exact numbers**. Monsters start with the labels, so players get a feel for how a fight is going without seeing the numbers. A party member's token follows **Players see the party's HP** instead, for as long as it shows its name. Hide the name, or take the character out of the party, and this setting starts to count, with the labels unless you had chosen **Nothing**.
- **Hidden from players**, **Locked**, **Always visible, even under fog**, and **Height**, for a creature taller or shorter than its size suggests.
- **Make a companion**: see [Companions](#companions).
- **Duplicate**, which puts a copy beside the token and opens the panel on the copy.

**Delete** asks before it takes the token away and tells you what goes with it. A companion's player gets **Dismiss** in its place, which asks once more too.

**Notes** has three fields, each for a different audience: **For everyone** (read by every player who can see the token), **On the card** (for you and the token's owners) and **For DMs only**.

### Several tokens at once

When you want to move, damage or hide a whole group, select them all first. There are two ways:

- Turn on **Multi-select** in a token's action bar, under **More**, then tap more tokens, or drag a box across empty map. Players gather the tokens they own the same way.
- With a mouse, hold Shift or Ctrl (Cmd on a Mac) and click to add a token, or hold Shift or Ctrl and drag across empty map to draw a box.

Drag any one of the selected tokens to move them all, up to 100 tokens in one drag, riders and carried creatures included. A larger group says "Drag at most 100 tokens at once." and stays put, so select fewer, or use the arrow keys, which move a group of any size. A **Locked** token in the group stays where it is, and objects take no conditions. The group gets an action bar of its own with one **HP entry** for all of them and **Conditions**, and for you, **Roll**, **Save** (the group save for the selected creatures), **Request a roll**, **Hide from players** and **Start a fight** or **Add to the fight**. **More** holds their elevation, **Locked** and **Delete**, and the three dots in the header open the settings you can change for all of them: ring, size, layer, image, what players see, and owners. The cross in the header (**Deselect all**) lets go of the group without changing anything. Each change to the group is one undo step. On a phone held upright, the group's bar rests as a strip at the foot of the map, like a single token's, with "4 selected" in its header. Press **Done** in the Multi-select bar when you are finished.

For a pack of monsters of one kind, **More** in a monster's action bar holds **All 4 Goblin Warriors** while more than one of them is still alive on the scene, and one tap selects the living pack, hidden ones included, so the fallen are left out of whatever the group does next. The group's **Save** then opens the group save for the pack.

## HP, damage and conditions

**Changing HP.** Use the HP entry in a token's action bar, or the one under the name in the Token panel and on a character's page. Tapping a creature's tracker row opens its action bar, and the initiative strip opens the tracker.

Pick what the number does, **Damage**, **Heal**, **Temp HP** or **Set**, type it, and press **Apply**. Damage is picked to start with, so most of the time you only type. After Apply it is picked again, so a number never heals by a pick left over from before. For damage of a type, enter `10 fire` or `10 fire + 4 cold`. Each part meets the creature's resistances, immunities and vulnerabilities before Temporary HP takes the hit. The preview, a slip with a red stripe at the left, lists each part with its damage type's small icon, its amount and its type in words, and untyped damage has a placeholder icon. When a defense changes an amount, the original is struck through beside the amount the creature takes, and two or more parts end with a bold total. Only defenses that changed the hit are named below, under **Immune**, **Resists** or **Vulnerable**, each with its type's icon and any qualifier. Hidden defenses still apply when a player deals damage, but that player's preview keeps the incoming amounts and does not reveal them. Players continue to see HP according to the creature's visibility setting.

Healing uses the same slip with a green stripe. Temporary HP and set HP use a muted stripe, with the change on one line.

The same damage summary appears below damage chips with a type or multiple parts, and in group saves, where a successful save adds **Saved: half** or **Saved: no damage**, and Evasion is named when it applies. A negative rolled part counts as zero damage and never reduces another part. In a group save, each creature's damage override uses the same icons and amounts, compared with the original damage only once that damage is known. If no damage was entered or the roll is still pending, **Clear override** removes the override without promising a calculated amount. With several creatures selected for one HP entry, the summary shows the incoming parts, then a short line for each creature whose visible defenses change the hit.

A plain `7` with **Damage** deals 7 untyped damage, **Heal** heals it, **Set** makes it the creature's current HP, and **Temp HP** gives it as Temporary HP. **Enter** does what **Apply** does, so in most rounds you type the number and press Enter. A sign in front picks the way for you: `+5` heals 5, `=20` sets HP to 20, and `t5` gives 5 Temporary HP. Math still works, so `-7-3` deals 10 damage. An HP entry takes amounts, not dice, so roll in the Dice panel first and type the rolled amount with its damage type.

After someone rolls damage, every HP entry offers a chip such as **Use 9 (Longsword damage)**, which the Token panel shortens to **Use 9**, or **Use Pat's 9** for a player's roll. Tap it to fill in the newest roll, whether it was yours or a player's, then press **Apply**. The chip keeps each rolled amount and its type, including mixed damage, and the preview shows the breakdown. Editing the total clears that breakdown, so include the types yourself if the corrected damage should use them.

**Where it came from.** The log says where each HP change came from, so the table never mistakes a monster's hit for a player's own roll. Damage applied from a chip names the creatures the roll was for, "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left.", and a group save names the creature acting, "Morgan takes 14 damage from Young Red Dragon". A roll for no creature names who rolled it, and an amount typed or edited by hand names who applied it: "The DM applied 7 damage to Goblin 2, 3/7 left." Your players read a creature's name only while they can see it, and only if they could when you applied the damage, so a hidden Shadow's hit reads to them as damage you applied. A creature whose name you hide goes by the name its token shows them. If you want a visible attacker left unnamed, type the number into the HP entry rather than pressing the chip.

**Apply to.** Under a damage roll, whether on the creature's turn card, in the Dice panel's newest roll or in the toast of a roll a player made, up to four chips name creatures near the roller, its enemies first and nearest first. Tap **Apply to Thorn** and the damage goes through Thorn's defenses at once, as one step that **Undo** takes back. His chip stays where it was with a check on it, and so do the others, so when a Fireball catches three goblins you can go from one chip to the next without looking for where they went. Each lands on its own, so wait for one goblin's check before you tap the next: a tap that comes too soon does nothing and says "Already applying this roll." With more than four creatures about, **More creatures** shows the next four in the same place. For a player the chip only fills the HP entry, since a player has no Undo, and they press **Apply** themselves. After you reload the page during a turn, the turn card shows the results again from the log with their chips, and the creatures that already took the damage are checked.

**The same roll twice.** In a busy fight it is easy to apply a hit from the turn card and then again from an HP entry you had already filled. A roll changes a creature's HP once, whether you use a chip, the HP entry or the group save, and it does not matter who was first: you on your laptop, your co-DM, or the player who applied their own hit. A second try sends nothing and says "Already applied to Thorn. Press Apply again to send it anyway.", so press **Apply** once more when you do mean it, as when your table lets one roll stand for two hits. In the group save you can also **Skip** the creature that was hit already. **Undo** frees the roll again along with the damage. A checked chip sends nothing, so to deal the same damage twice, use the HP entry.

**Raising Max HP.** Press the pencil in the **Hit Points** line and type a higher **Max HP**, after a level-up or for a tougher ogre, and the app asks what should happen to the HP the creature has now. Raise an unhurt character from 10 to 24, and a line under the field reads "Max HP goes from 10 to 24. HP was full." with two answers: **Fill: 24 / 24** makes it 24 of 24, and **Keep: 10 / 24** leaves its HP at 10. The likelier answer is in color, Fill for a creature at full HP and Keep for a hurt one. **Cancel** or `Escape` puts the old maximum back. If you go on without choosing, by clicking the map or picking another token, the new maximum is saved and the creature's HP stays where it was. Lowering Max HP asks nothing, and neither does changing it for a creature down at 0 HP, which stays down until something heals it.

**Type the number.** On a computer, with a token selected and nothing focused, press a digit from `1` to `9` and the HP entry opens with it, ready for more. **Enter** deals the damage and gives the keyboard back to the map, so `N` and `H` work again. If you have moved a shortcut to a digit, that digit stays with the shortcut.

With several tokens selected on the map or in the tracker, the same entry applies to each creature using its own defenses. Two tokens linked to one character deal that character the damage once.

**Dropping to 0 HP.** When a monster or NPC reaches 0 HP, it dies, as long as the room setting "Monsters die at 0 HP" is on (it is by default). A player character at 0 HP falls Unconscious and starts making Death Saving Throws instead, and so do monsters and NPCs while that setting is off. The character's player gets a notice the moment it happens, such as "Thorn is dying.", and it stays on their screen until they press **OK** or the character's state changes. If the damage left over after a creature drops to 0 is at least its maximum HP, it dies outright.

Damage to a creature already at 0 HP counts as a failed Death Saving Throw. For a Critical Hit, press **Crit**, which appears in the HP entry of a creature at 0 HP and counts as two failed Death Saves. **Mark dead**, at the right end of the line over the HP entry in the action bar and the Token panel, turns into **Revive** once a creature is dead, which brings it back with 1 HP. While "Healing brings back the dead" is on, healing or a new HP above 0 brings back the dead too. With it off, both leave a creature dead, and the HP entry says so before you press. A dying creature's Token panel shows its Death Save pips with **Stabilize** and **Revive** under them.

Every HP change during a fight goes into the fight's **HP changes** list, where you can take back any single change. See [Initiative](#initiative).

**Conditions.** **Conditions**, in the action bar, opens a grid of the 15 conditions of the 2024 rules and other common statuses: Concentrating, Hidden, Flying, Dodging, Raging, Blessed, Baned, Hasted, Hunter's Mark, Hexed, Heroic Inspiration, Surprised, Marked and Readied action. One tap adds a condition or removes it. A player is asked once more before they remove one that carries a duration, a save, a number or a note, since players have no Undo for it. Exhaustion goes on at level 1. The grid starts with a **Recent** row of the three conditions this device added last, so Prone is a tap away in a fight full of knockdowns, and the `C` key opens the grid for the selected tokens.

> [!NOTE]
> The **Hidden** status in this grid means the creature took the Hide action. It is not the same as **Hide from players** in the action bar, which hides the token itself.

![The Conditions grid in the action bar of the four selected characters: a Recent row with Surprised, Prone and Concentrating, the three used last, then the first of the 15 conditions.](dm-guide/conditions.webp)

For more control over a condition, use **Add a condition**, at the end of the creature's conditions in the Token panel. Pick a condition to read its rules text, then set any of these:

- **Exhaustion level** (1 to 6), or a **Counter** for rounds or charges left, shown on the condition's icon.
- **Spell**, for Concentrating ("Concentrating: Bless").
- **Duration**: a number of rounds, until the start or end of a chosen creature's next turn, or, while a clock runs, a length of time such as 8 hours (see [Timed effects](#timed-effects)). A count of turns goes down as Initiative moves, and everyone is told when any duration ends. A player who can't see that creature, or sees it under a hidden name, reads "Until the end of another creature's turn".
- **A Wisdom save at the end of each of its turns ends it**, with the save and its DC, for conditions such as Hold Person's. See [Alerts during a fight](#alerts-during-a-fight).
- **Hidden from players**: nobody but you sees the condition, not even the creature's owner, and the log shows it to you alone. Hiding a condition players could see reads to them as its removal, and showing it reads as its add. A save card for a hidden condition says "Poisoned is hidden from players. Asking shows Bree a save against it." and its own roll starts secret.
- **Custom status**: your own label, an icon of up to 2 characters or an emoji, and a color.

Press **Add** at the foot of the form to put the condition on the creature. **Back** returns to the list without adding anything, after asking if you have chosen something, and **Close** shuts the list.

A creature can carry up to 32 conditions and statuses your players can see, and 32 more that you hide from them. The Unconscious it gets as it falls to 0 HP and starts dying counts in neither, and damage is never refused.

**Concentration.** When a concentrating creature takes damage, the app prompts a Constitution save with its DC (10 or half the damage, whichever is higher, up to 30). The prompt goes to whoever answers for the creature: its player, or you for a creature no player plays. If you take the creature from its player in the meantime, the prompt comes to you. It stays on the screen, through a reload too, until somebody answers it, you undo the damage or the concentration ends. One answer settles the save everywhere, so when you press **Passed** on your laptop, the prompt also leaves your phone and your co-DM's screen. If you pressed the wrong button, Undo asks for the save again. If you redo the damage, the app asks again. A **Failed** that comes in after you undid the damage, as from a player whose phone was offline, ends nothing, and the player reads "Not saved. The damage was undone." A prompt goes with its damage's line in the Log, so one left open through a long stretch of play closes once that line is no longer among the newest.

## Initiative

The **Initiative** panel runs the fight: who is in it, the order they act in, and the turns and rounds. Players see the order too, but never hidden creatures, monsters' dice or anything else they can't see. In a new room, they see a monster's place in the order only once its turn comes (see [What players see of the order](#what-players-see-of-the-order), below).

![The Initiative panel in round 1, on Wolf 2's turn: the round header with Previous and Next, and the order with each creature's AC, HP and conditions, a fallen goblin struck through among them.](dm-guide/initiative.webp)

### Starting a fight

With no fight running, **New fight** offers you a choice of who is in it:

- **Everyone here (N)**: every creature on the scene you are viewing, hidden ones included (their rows start hidden). Objects, the dead, and companions that act on their character's turn stay out. Companions that take their own turn come in.
- **Visible to players (N)**: the same, but without hidden tokens or anything under fog or out of the party's sight.
- **Selected token**, which shows the name of the token you have selected: that token alone.
- **Nobody yet**: an empty fight to fill in later.

![The Initiative panel with no fight running and Goblin Warrior (4) selected, its action bar open on the map: New fight offers Everyone here (7), Goblin Warrior (4), Visible to players (3) and Nobody yet, with Roll monsters' Initiative switched on under them.](dm-guide/initiative-start.webp)

On a scene with floors, **Floors** appears above those buttons with **This floor** and **Every floor**. This floor is the one on your screen, and Every floor changes the buttons to "Everyone on every floor (12)" and "Visible to players (7)". Each creature is judged where it stands, by that floor's own fog and sight, so a fight that spans a staircase starts in one step. The choice belongs to New fight alone.

![New fight on a scene with floors, with Every floor chosen: the choice above the buttons reads This floor and Every floor, and the buttons read Everyone on every floor (5), Selected token, Visible to players (4) and Nobody yet, with Roll monsters' Initiative switched on under them.](dm-guide/floors-fight-every-floor.webp)

If you have two or more tokens selected on the map, their action bar also has **Start a fight**, or **Add to the fight** once a fight is running. While a fight runs, **Add creatures** under the order offers the first three choices, so latecomers can join. Players add their own creatures with **Your creatures**.

**One row a creature.** A creature takes one turn a round, so it gets one row however many tokens show it. A character with a token on two scenes, or two tokens on one, is still one creature: "Everyone here (3)" counts it once, and the token every player can see joins for it, else the first in the list. Once a creature has a row, from any of its tokens on any scene or floor, no button of yours offers it again, and a player's own **Add Shade** goes once their tracker shows that row.

- A second device of yours, or a page left open from an older version, that still offers the creature is refused with "Shade is already in the fight.", or "That creature is already in the fight." for a creature with no character. An add of several that includes it adds no one, "Shade is already in the fight, so no one was added. Press again to add the rest.", and the next press adds the others.
- A player's own add is refused the same way when their creature has a row on a scene or floor their tracker doesn't show, but never by a row you hid from players, since the refusal would give that row away.
- A fight started before this rule came in can still hold two rows for one creature. Take the extra one out with **Remove from the fight** in its row's **⋯**.

**Roll monsters' Initiative.** Under the choices sits a switch, on at first, that rolls for the monsters as the fight starts, which saves the trip to **Auto Initiative** when the players are not waiting on a roll of their own. The monsters share rolls as **Auto Initiative** is set to, and a monster that already has a value keeps it. Turn the switch off, on this device, when you want to type the monsters' values yourself.

- The fight shows once the server has taken the start. Until then the button you pressed shows a spinner. Another start button pressed meanwhile adds its creatures to the same fight.
- After a start that rolled, **Auto Initiative** reads (0) and stays off, since every monster has a value. It counts again when a monster joins later.
- The start is one step for **Undo** however many creatures it brings in, and its rolls are another, so the first press takes back the totals and the second takes back the start.
- **Start a fight** in a group's action bar never rolls, whatever the switch says, so press **Auto Initiative** after it.

### Initiative values

Each creature needs an Initiative value before the fight can sort them. You can fill them in several ways, and the ones for many creatures at once are in **Initiative values** under the order, which is open at first while a creature still needs a value:

- **Type it.** A row's box reads **Set** until it has a value. Tap it, type the number, and press Enter.
- **Roll one row.** **Roll +2** on a row rolls that creature's Initiative on the server. Players roll for their own rows, and you roll for the rows no player plays. Where a row is too narrow for the button, the roll waits in the row's **⋯** instead. Once a row has a value, its **⋯** offers "Roll again, replaces 17", so a stray tap can never reorder the fight.
- **Roll all the monsters.** **Auto Initiative (N)** rolls for every monster that still has no value. Above it, under **Auto Initiative**, you choose how monsters share rolls: **One per kind** (identical monsters share one roll, which is the default), **One each** or **One for all**. **Re-roll monsters that have a value** rolls them all again. The dice show to you alone, and players see each visible monster's total once its place in the order is theirs to see.
- **One roll with Advantage, or in secret.** A row's **Roll** has the one-roll menu ([Dice](#dice)): touch and hold it, right-click it, or press `Shift+F10` on it. **Auto Initiative** and a monster's **Roll Initiative**, in its **⋯** beside its modifier, have it too, for Advantage or Disadvantage on the dice they roll, and their dice always stay with you. Auto Initiative applies your pick before it groups the monsters, so creatures that now roll differently never share a die.
- **Type a batch.** **Type several values** opens a box for each row, for initiatives rolled at the table, with identical monsters sharing one box until you press **Split**. Enter moves you to the next box, and **Save values** saves only the boxes you changed. If another DM sets a creature's initiative while you type, the new number shows under its name, and saving puts yours in its place. If theirs arrives just as you save, it stays, and a notice offers yours ("Bree is at 17 now. You typed 12." with **Use 12**).
- **Skip the rolls.** **Monsters use Initiative scores** gives monsters 10 plus their Dexterity modifier instead of a roll.

The app's rolls take Advantage or Disadvantage from the creature's conditions (Invisible, Surprised or Incapacitated). The row shows an **Adv** or **Dis** badge as a reminder, which helps most when someone types in a roll made at the table. If a creature has Advantage from something the app doesn't track, such as a barbarian's Feral Instinct, set it by hand in the row's **⋯**, and the app's own rolls for that row follow it too.

The order runs from high to low. When a row's value ties with others, the app slots it in with player characters ahead of everyone else (monsters, NPCs and companions alike), then the higher Initiative bonus first, and leaves alone any order you have already set. Tied rows show a drag handle, and their **⋯** has **Move up** and **Move down** (an up and a down arrow), so you can settle a tie however your table likes without changing anyone's value.

### Running turns

1. Press **Start**. The first creature's row is tinted, and its token gets a turn marker.
2. Press **Next** (or `N`) at the end of each turn. On a phone it stands in the same place at the foot of the panel, whoever acts. If you move on too soon, **Previous** steps back, up to 20 turns.
3. The round count goes up each time the order wraps around to the top.

Each **Next** clears **Reaction used** for the creature whose turn begins, refills its Legendary Actions and frees the ones it could take only once until this turn, counts down durations, reveals it if it was hidden (while the room setting for that is on), and raises save-ends reminders for the creature whose turn just ended. With "Skip defeated creatures" on, the dead are passed over.

Next also asks what the new turn needs. If the creature has a breath weapon to recharge, a Regeneration to apply or a death save to make, a card for each comes up for whoever answers for it, and, when the creature has something to spend, a turn card that lists it until the turn ends (see [Alerts during a fight](#alerts-during-a-fight)). Nothing happens by itself: the cards wait for an answer, and the next **Next** puts them away.

**Previous** takes back exactly what the last Next did: whose turn it is, the durations it counted down, the Reaction and Legendary Actions it gave back and a hidden creature it revealed. The turn's cards come back as they were left, results and all. What you changed yourself during the turn, such as a row you added, a value you typed or a condition you set, stays as you left it.

When a player's turn comes, they get "Your turn" and an **End turn** button. A strip under the top bar (or a chip in the top bar on a wide screen) shows everyone whose turn it is, and shows you alone who comes next. Tap it to open the tracker, which the arrow at the chip's end points to. The strip carries a **Next** button for you too, or **Start** before the first turn, so on a phone one tap takes the place of opening the tracker, pressing Next and closing it again. If you'd like your map to pan to whoever is acting, turn on **Camera follows the turn**, in the Initiative panel's **This device** section. It keeps your zoom, and it moves only when a panel or a card covers that creature or it is off your screen, so a fight in one room holds still. With **Follow me** on, your players' maps stay where they are as the turn moves yours. Zooming then zooms them in place, and they come along again once you drag the map, fit it or press **Bring everyone here**. A player on a phone also finds **End turn** at the right end of their own token's action bar, where their thumb has just been, and **Find my token** in their top bar selects the token and opens its bar.

You don't have to wait for a player to press **End turn**, since your **Next** ends their turn too. Either way, that player's devices say "Morgan's turn is over.", so nobody sits looking for a button that has gone. The message never says who acts next, and it reads the same when that is a creature the player can't see.

A press can cross with somebody else's: you tap **Next** just as the player ends the turn. So a turn that someone else began takes no **Next**, **Previous** or **End turn** for its first half second, and the new creature's turn isn't skipped.

**Hidden creatures in the order.** A hidden monster, such as one waiting in ambush, can be part of the fight from the start without giving itself away: its token and its row both stay hidden from the players. When the time comes, there are two ways to reveal it.

- **Let it reveal itself.** With "Reveal hidden combatants on their turn" on (the default), a hidden creature appears when its first turn comes, as long as the players could see it where it stands. That means it must be on revealed ground, and on a scene with party vision, in the party's sight. If it acts out of their view, players see "Another creature's turn" instead.
- **Reveal it yourself.** Press **Show to players** in its action bar or a group's bar, turn off **Hidden from players** in its Token panel, or press `H`. That shows its token and its row together, in one undo step.

Revealing a token early doesn't always reveal its row, though, since the row still follows the room's **Initiative order players see** setting (described below). In a new room, a monster you reveal early shows its token at once but joins the players' order on its first turn. If you want the row to appear along with the token, set **Initiative order players see** to **Everyone**.

Sometimes you want the opposite: the token in plain sight, but its row kept out of the players' order. For that, turn on **Row hidden from players** in the row's **⋯**, which hides the row alone. The creature's owners still learn its turn once it moves on that turn, whoever moves it, since their app then counts how far it has gone.

### Rows and what they hold

Each row shows the creature's AC, HP and conditions, each condition as its own picture in a small chip, or as letters where it carries a number, such as "E2" for Exhaustion level 2. For a legendary monster, "LA 3/4" and "LR 2/4" tell you, and only you, how many Legendary Actions and Legendary Resistances it has left, and words such as "Fire Breath used" or "Dominate Mind 1/2", on a line of their own under them, show what it has spent, up to three, then "+2 more".

Tap a row to select its token and open its action bar. Each row's **⋯** holds a few more controls for you. What belongs to the creature comes first, in the order you reach for it in a fight, then the row's own setup, and **Remove** last:

- **Revive**, for a dead creature, which brings it back with 1 HP.
- **Uses**, for a creature with something to spend (see [Uses and Legendary Actions](#uses-and-legendary-actions)).
- **Reaction used**, which clears at the start of the creature's turn. The **Reaction used** on a turn card's [Opportunity Attacks](#opportunity-attacks) row sets the same switch, and while it is on, no notice names the creature, unless a trait such as the Hydra's Reactive Heads gives it more Reactions.
- The Ready controls, for a creature that readies an action. Type its trigger ("if the door opens") and press **Ready**. The row and token show "Readied" until its next turn. Players see the trigger only for a creature a player plays, or when you turn on **Show the trigger to players**. When the trigger happens, **It fired: Reaction used** ends the readied action and marks the creature's Reaction as spent.
- **Stat block**, which opens the creature's stat block in the Token panel.
- "Roll again, replaces 22", once the row has a value (see [Initiative values](#initiative-values)).
- **Row hidden from players**, which keeps the row out of the players' order while its token stays in view, as described above.
- **In lair**, for a monster with a lair (see [In its lair](#in-its-lair)).
- The Initiative roll reminder, **Auto**, **Adv** or **Dis**, and the row's Initiative modifier.
- **Move up** and **Move down**, for a row that ties with others.
- **Remove from the fight**, which asks once more and then takes the creature out. Its token stays on the map.

**HP changes**, under the order, lists every HP change of the fight ("The DM applied 7 damage to Goblin Warrior 2, 3/10 left."). A change you have undone stays in the list and ends in "Undone." **Undo** (a curved arrow) on a line takes back that one change, as long as the creature is still as that change left it (see [Undo, Redo and Setup history](#undo-redo-and-setup-history) for how this differs from the top bar's Undo). To damage or heal several creatures from the tracker, turn on **Multi-select** under the order and tap their rows (or their tokens). One HP entry then applies to all of them.

### What players see of the order

The room setting **Initiative order players see** (in Room settings, under Combat) decides which rows the players see before those creatures have acted, so the players can't count the monsters in the order before they know what they're facing. It has three choices:

- **Player characters, the rest on their turn**, the default in a new room. Players see the creatures players play from the start: their characters and their companions. A character you've put [in the party](#a-character-nobody-plays-yet) shows from the start too. A monster or NPC you lend a player shows from the start to that player alone, and to the others on its first turn. Every other creature, your NPCs and allies included, joins their order when its first turn comes, in its place, and stays there for the rest of the fight, whatever its value becomes. Until then nothing of it reaches them, not even an Initiative roll you made with Secret off, so they can't count it.
- **Player characters and allies, the rest on their turn**: the same, except that every creature with the Ally ring shows from the start.
- **Everyone**: the whole order from the start. Rooms made before the setting existed keep this one.

Under the first two choices:

- A creature added mid-fight waits for its own turn, and a dead one that "Skip defeated creatures" passes over never shows at all.
- If you press **Previous** back past a creature's first turn, it leaves the players' order again.

Whichever you pick, a row you hide with **Row hidden from players** stays out, and players never see who comes next, so the turn strip can't give a creature away.

In your own tracker, each row the players don't see yet is tagged **Turn not shown**, and [View as a player](#view-as-a-player) shows you the order as they see it.

On a scene where each player sees for themselves, the order also follows each player's own sight. A monster that only Thorn can see shows in his player's order alone, and while it acts the other players read "Another creature's turn" (see [Sight for each player](#sight-for-each-player)).

### Ending it

**Turn timer** in **Fight settings** (Off, or from 30 seconds to 10 minutes) counts each turn down for everyone, after a stopwatch beside the round, and nudges whoever is acting. It never ends a turn on its own. To end the fight, press **End the fight**, under the order at the right, and press it again once it reads "End the fight?". If you end it by mistake, Undo brings it back. While the room has a clock, ending the fight moves it on 6 seconds for each round (see [Fights and Long Rests](#fights-and-long-rests)).

## Dice

Every roll in the app happens on the server, so everyone sees the same result and nobody can fake one. Players who prefer real dice can still roll at the table and type their totals wherever the app asks for one, unless you turn off **Players may type their roll totals** in Room settings. The **Dice** panel is open to everyone.

![The Dice panel with the Goblin Boss selected: its last roll with Again and how it did against the AC of each character near it, the formula field and quick dice, Adv and Dis under Next roll beside Secret, and the boss's card above its Initiative and its Saves and checks.](dm-guide/dice.webp)

**Typing a roll.** Type a formula in the field and press **Roll** or Enter. A few examples of what it understands:

- `1d20+5`, a plain roll.
- `2d6+3 fire`: any words after the formula become its label. When they end in a damage type, as here, the damage you apply from the roll counts the creature's resistances. `4d6 slashing damage` and `4d6 slashing dmg` say the same. A roll with no words shows its dice where the label would be, so a name such as "Stealth" helps everyone reading the log.
- `2d6 fire + 1d8 cold` rolls two damage types at once and keeps them apart, so a creature that resists cold halves only the cold. Dice without a type take the one before them, and a name may follow any of them, as in `2d6+4 piercing + 2d6 sneak attack`.
- `4d6 drop lowest` rolls four dice and leaves out the lowest, and `4d6 keep highest 3` does the same. The short forms are `4d6dl1` and `4d6kh3`. You can say it in other ways too, such as `4d6 take the best three` or `2d20 keep the lower`. If your words leave open which dice you mean, as `4d6 keep 3` does, nothing rolls and the line under the field shows you one form for keeping dice and one for dropping them. If your words look more like a name, as in `8d6 fireball, use highest slot`, the line asks for quotes, since a name in quotes can hold any words: `2d6 "Keep the Best for Last"`. With two d20 it always asks, as for `2d20 Stealth best`, because adding both dice would spoil the check. The field makes one roll at a time, so `4d6 drop lowest 6 times` rolls nothing. Type it without the "6 times" and press **Again** for each of the others.
- `d%` rolls percentile dice.
- `1d20+5 Stealth adv` rolls with Advantage, and `dis` gives Disadvantage. You can write the word out or put it in parentheses, as in `1d20+5 Stealth (with advantage)`. The label is only "Stealth" either way. The word can also come first, as in `adv 1d20+5`, or right after the dice, as in `1d20adv+5`. For a plain d20, `adv` or `dis` is all you need to type, with a bonus if there is one: `adv +5`. The signs `>` for Advantage and `<` for Disadvantage are quicker still. Type one before everything else or at the very end, as in `> 1d20+5 Stealth` or `1d20+5 Stealth >`, or between the dice and the bonus, as in `1d20>+5`. Among the words it only describes what the roll has to beat, as in `1d20+5 > goblin AC`. A face such as `>.<` and a name in angle brackets, such as `<+1 longsword>`, stay part of the name.

The line under the field reads back the roll and its range before you roll it ("2d6+3, fire: 5 to 15"), so you can catch a typo. Dice that you add after the words count too: `1d20+5 attack + 1d4 bless` adds the d4 to the attack, and `1d8+3 longsword + 2d6 sneak attack` rolls both as one sum. They need the plus or minus sign. If you leave one out, as in `1d20+5 d4 guidance`, the 5 could be your bonus or the number of dice, so nothing rolls and the line shows you both ways to write it. An attack and its damage are two rolls, so `1d20+5 to hit, 2d6+3 slashing` rolls nothing and the line asks you to roll the d20 first. The same goes for a list such as `1d6 goblins, 1d4 wolves`: roll the two one after the other. Dice that you divide, as in `8d6 fire / 2` or `8d6 fire halved`, roll nothing either, because a half is taken from the total: roll `8d6 fire` whole, then enter half. A note about something else that is halved, as in `2d8 cold, speed halved` or `8d6 fire, halved for the rogue`, stops nothing and stays in the name. If you misspell a damage type, as in `2d6 frie`, the line asks "Did you mean fire?" before you roll. You can still roll it, but then "frie" is only a name and the damage has no type. The same goes for `4d6 drop lowst` or `1d20 advantge`: rolled as typed, they drop no die and give no Advantage. Dice that only describe the roll are fine among the words, so `1d20+3 save vs 8d6 fire` and `1d100 on the d100 table` roll the dice in front and keep the rest as the name. The quick dice add a die to the field. If you typed `4d6 drop lowest` and tap the d4, the field reads `4d6kh3+1d4`, so the lowest d6 is still the one that goes. The Up key steps back through the formulas you have rolled, newest first, while the Down key steps forward again, to what you were typing.

Under the quick dice sits the **Next roll** row. Press **Adv** or **Dis** for how the die is rolled, and **Secret**, beside them, for who sees it. The eye on **Secret** is open while everyone will see the roll and crossed out while only you will. All three apply to the next roll only, then turn themselves off. A secret roll shows in full to its roller and the DMs, while the other players read only "Dana rolled in secret." Your rolls for monsters start secret: with a monster selected, even a formula you type starts secret. With nothing selected, or a character selected, it starts in the open.

**One roll, another way.** For a single roll with Advantage, or a single roll in secret, without touching Next roll, touch and hold any roll button for half a second, right-click it with a mouse, or focus it and press `Shift+F10` or the `ContextMenu` key. A short menu offers **Roll with Advantage**, **Roll with Disadvantage** and **Roll secretly**. Nothing rolls until you pick, and your pick rolls once, for that roll alone, while the Adv, Dis and Secret you pressed under Next roll stay as they were, waiting for your next ordinary roll. The menu names the roll at its top in the button's own words, such as "Perception +4", and the button keeps an accent ring while the menu is open, so you can tell which roll you opened even with your finger still over it. A plain tap, or `Enter` on the focused button, still rolls as it always did.

![The Dice panel's one-roll menu, opened by a right-click on the Goblin Boss's Scimitar Attack: the title Attack over Roll with Advantage, Roll with Disadvantage and Roll secretly, with the Attack button ringed beside Damage, over Critical and With Advantage.](dm-guide/dice-roll-menu.webp)

- **Roll with Advantage** and **Roll with Disadvantage** replace any Advantage or Disadvantage you pressed or typed for this roll, and keep a Secret you pressed. The creature's own still count: a Restrained monster's Dexterity save picked with Advantage cancels to a normal roll, and the result says so.
- **Roll secretly** is Secret for this roll alone, and keeps an Adv or Dis you pressed.
- **Roll normally** sets aside what you pressed or typed, and keeps the creature's effects and the roll's usual visibility, so a monster's roll stays secret even if you had turned Secret off. It appears only when a plain tap would roll some other way: while Adv, Dis or Secret is pressed under Next roll, when you have typed a mode word such as "adv" into the formula, and on **Again**, which otherwise repeats the mode it was rolled with. The rest of the time a tap already rolls normally, so the menu doesn't offer the same thing twice.

Damage, healing and other rolls with no d20 offer only **Roll secretly**, with **Roll normally** beside it while Secret is pressed. Where a roll's visibility is already settled, such as an answer to a request, a death save or **Again**, **Roll secretly** shows but can't be picked, and a screen reader hears why.

Using the menu:

- Inside it, the arrow keys, `Home` and `End` move between the choices, `Enter` rolls, and `Escape` closes it and puts you back on the button. A second press, right-click or hold on the same button closes it too, without rolling, and so does a tap anywhere else.
- You can scroll the panel with the menu open: it follows its button, and closes once the button scrolls out of sight.
- On a phone the menu stands over the panel rather than inside it, and opens below a roll near the top of the screen when there is more room there. Where it fits neither above nor below, as on a small phone with a large interface size, it slides over its own button until every choice shows, and a tap that comes within a moment of its opening neither picks a choice nor closes it, so a choice that has just slid under your finger can't roll by accident.
- The menu shows only its choices. A screen reader hears what each choice does as it reaches it, along with any note that holds for every choice, such as the one a group roll carries. With a screen reader, double-tap and hold the button to open the menu, and a plain double-tap still rolls.

A roll from the menu lands where any roll does. A card or a row that shows results keeps the words it always showed, and says Advantage, Disadvantage or Secret on top only where those words fit on its line, while a screen reader reads them either way. Auto Initiative marks a roll with its usual **Adv** or **Dis** badge.

The newest roll stays at the top of the panel with its dice, and **Again** rolls it once more. This line is the one place in the panel where a result appears, even for a roll you made from a creature's roll options further down, so the panel never grows under your finger as rolls land. On a very short screen, such as a small phone held sideways, a damage roll with its chips would fill the panel, so it scrolls with everything else there, and the panel goes back to the top when you roll damage again. An answer you send to a request and a Death Saving Throw show there too, without Again, since neither can be sent again as it was. An attack adds the line it has on the [turn card](#alerts-during-a-fight): your comparison with the likely targets, or "The DM decides if it hits." for a player. On a narrow screen the line keeps the total and Again whole and counts the dice that don't fit, such as "+2", and a tap on the line shows the whole roll in Recent rolls.

**Recent rolls** lists the rolls in the log, newest first, at the foot of the panel. Like the other groups in the panel, it folds away with a tap on its name, and while it is folded its row still names your newest roll, such as "Thorn 20 Longsword". Tapping the newest roll at the top opens the list again for the moment and scrolls to that roll, without changing how your device remembers it. Other people's rolls pop up as short notices while your Dice panel isn't on screen, and a player's damage does even while it is, because its **Apply to** chips come with the notice. To turn those off, open the Menu, then **This device**, then **Rolls**, and turn off **Show others' rolls as they happen**.

A roll you make in the open can still carry the words **Hidden from players** after it in Recent rolls, and "(hidden from players)" in the log and in a log export. It has two causes. The first is that no player could see the creature when it rolled, so no player could read the roll. That happens when a goblin that no player plays waits in ambush on a hidden token, or when a creature stands in fog that no player can see into. A hidden creature of yours or a co-DM's counts as no player's, so a roll made for it carries the mark, while a roll for a creature the players can see does not. The second is an Initiative roll for a creature whose place in the order the players don't see yet, which carries the mark even when the creature is in plain view (see [What players see of the order](#what-players-see-of-the-order)). You don't need a secret roll to keep such a roll from the table. The first kind is written with the roll, so lending the creature to a player, changing the scene or deleting the creature afterward leaves it as it was, and rolls made before this mark existed show none.

**Again** has the menu too, for a d20 roll: it repeats the formula you rolled with the mode you pick, without working out the creature's effects again, and keeps the roll's visibility. A repeat others can see is labelled "Repeated roll". A repeat of a roll with no d20, such as damage, has no menu.

**Dice you can watch.** When you roll from the Dice panel, the dice tumble out of the button or field you used and land in a band under the newest roll, about a second after the server answers, and the total appears as they land. The server has already decided the roll by then, so the dice only show what happened: they never change it, and everyone else reads your result in the log straight away. A Natural 20, or a Critical Hit, rings in your color as the die lands, and a Natural 1 is ringed in red. A big roll shows two rows of dice and counts the rest on a "+9" disc.

You never have to wait for them. Tap anywhere in the panel or press any key, and the dice clear and the result shows at once. The tap still does what you meant it to, so you can press **Again**, pick another roll or click into the field in the middle of a throw. Only your own rolls from the Dice panel and from a stat block are thrown. Other people's rolls, the tracker's **Roll**, rolls for several monsters at once and the group save show their results straight away. A notice of someone else's attack or save leads with a small d20 showing the die they rolled, and it rings for a Natural 20.

To choose how your dice look, open the Menu, then **This device**, then **Rolls**, and pick a set under **Dice**: Ivory, Obsidian, Ruby, Sapphire, Emerald, Amethyst, Gold or Steel. The choice stays on your device, and nobody else sees it. If you'd rather not see the dice at all, turn off **Roll animation** there, which hides the sets too, or turn on **Low power** in This device, which skips them to save battery. Roll animation is the same switch as **Dice animation** on the Features page (see [Keeping the app simple](#keeping-the-app-simple)). With your device set to reduce motion, the dice appear already at rest and the result shows at once.

### Roll options

Rather than typing a monster's bonuses, let the app read them from its stat block. Select one token, or press **Roll** in its action bar, and the Dice panel shows that creature's rolls under the formula field. When you open the panel from a token's **Roll**, it lands on the **Next roll** row, so you can press Advantage on the way to the attack.

First comes the creature's card: its picture, its name and a short line such as "Monster, CR 1 · Small (5 ft)", so you can see whose rolls these are. The card also holds what you reach for at the start of a fight or when a life is at stake:

- **Initiative**, which sets the creature's row in a running fight. Its tag tells you what a tap will do, and then any bonus or penalty it carries ("replaces 12 · −4").
- **Death Save**, while the creature is dying, at the top of the card.
- **Ask Thorn to roll**, for a creature a player plays (more on that below).

Under the card, the creature's options are sorted into groups that fold, in the order a stat block prints them. Tap a group's name to fold it or open it again. While a group is folded, its row says what it holds, as much as one line takes, so you can often read what you need without opening it: "Str +4, Dex +1, Con +3, 3 more".

- **Saves and checks**, each with its bonus. Conditions apply on their own, and the roll says so ("Dis: Restrained", "+1d4: Blessed", "Fails: Stunned").
- **Skills**, for the moments outside combat.
- Its **Traits**, **Actions**, **Bonus Actions**, **Reactions** and **Legendary Actions**. Each one reads the way a stat block prints it, such as "Scimitar +4 to hit, 1d6+2 Slashing", with its buttons underneath: **Attack** and **Damage** on one line, and **Critical** beside them or, on a narrow screen, below. A natural 20 on the attack turns on **Critical** for the damage that follows, which then rolls by the room's **Critical Hit damage** rule (see [Room settings](#room-settings-for-fights-and-maps)). You can roll all of a creature's attacks first and then their damage: **Critical** stays on through the turn's other attacks, and the first damage you roll with that weapon is the critical one. If you never roll it, **Critical** goes off when the creature attacks with that weapon on a later turn. Outside a fight, it goes off when the creature attacks more than a minute after the 20. A **Critical** you turned on yourself stays on until you roll the damage. Riders such as **Sneak Attack** have a button each on the next line, which adds them to the damage, and the line above names them with their dice. An action that calls for a saving throw reads like "DC 13 DEX, 2d6 Fire" and has a **Group save** button, which opens the [group save](#the-group-save). Multiattack appears as a note at the head of the actions: roll each attack it names in turn.
- An action that recharges shows **Recharge 5–6** and a **Used** switch, the same mark as in the creature's **Uses**. Rolling its damage or its group save marks it used, if it was ready. **Recharge** rolls 1d6 for it, and at the start of the monster's turn that roll also answers the recharge card.
- An action with uses per day reads "2/Day, 1 left" with **Use**. Only **Use** spends one, so rolling its damage again never does. Rolling a Legendary Action here spends nothing either: spend it in the creature's **Uses** (see [Uses and Legendary Actions](#uses-and-legendary-actions)).
- For a character with a stat block: its weapons and **Spells**, each save spell with its DC in its line ("DC 14 WIS"), **Spell save DC**, **Spell attack**, and a slot level for spells that scale, which you step with its minus and plus buttons on either side of "Level 2". When the spells span more than one level, they are sorted under **Cantrips**, **Level 1** and so on, as a character sheet lists them.

**A creature without numbers.** A token with no stat block, or a character whose numbers a player keeps to themselves, still has all these buttons. They read "DEX d20" instead of a bonus. The first time you tap one, a small window asks for the bonus and then rolls. From then on the button reads "DEX d20+3" and rolls at once. Each roll keeps its own bonus until you reload the page, one creature's apart from another's, and **Attack d20** beside **Initiative** works the same way for an attack read off a page. If you typed a bonus wrong, open the button's one-roll menu and choose **Change the bonus…**. **Clear the bonuses** forgets all of them for that creature. When the roll is one you ask the player to make, you don't need a bonus at all.

**Proficiency shows on the rolls.** When the creature is proficient in a save, a skill or a check, the button for it has a heavier border, and one it has Expertise in has a double border. A tooltip and a screen reader say "Proficient" or "Expertise". The same mark follows the roll to the cards and chips that show it, to your requests and the answers, to group saves and to Recent rolls. Text that is not a roll carries no mark, so the log, the toasts and the token panel's saves line stay plain, and in a stat block the outlined ability box shows a proficient save instead. A folded group's one-line preview is plain too: the Saves and checks line has no borders, and a character's folded Skills line lists the skills it is proficient or expert in, while a monster's lists the skills its stat block gives it.

The groups that matter in a fight start open, and the rest start folded. Saves and checks start open on a computer, and folded on a phone, where room is tight, one tap away. Skills and Traits start folded everywhere. Once you fold or open a group, your device remembers it, separately for characters, companions and monsters, so folding a monster's Saves and checks never folds them for a player's character. Viewing the room as a player never changes what your device remembers.

A group also opens on its own when it matters. When you ask a player for a save and their creature's Saves and checks are folded, that group opens once so the asked save is in view. If you fold it again while the ask waits, its row leads with the ask ("Asked: DEX save"), so you don't lose track of it.

Your players see the same panel for their own creatures. A player with more than one, such as a character and its companion, picks between them with tabs across the top of the card, each with the creature's picture and name, and the arrow keys move between those tabs too.

For a creature a player plays, **Ask Thorn to roll** (on by default) changes what a tap on a save or check does: instead of rolling it yourself, it opens [Request a roll](#asking-for-rolls) for that player. Turn it off when you would rather roll for them.

Every roll in a creature's options has the one-roll menu, from a save to a weapon's damage and **Initiative**. Two don't: **Recharge**, whose one roll has nothing to choose, and a save or check that asks the player while **Ask Thorn to roll** is on.

### Rolling from a stat block

For a quick check, save or skill you don't need the Dice panel at all. A stat block in a token's panel, or on a character's page, rolls for its creature wherever you may roll for it: you for any creature, and a player for their own. Tap one of the six ability boxes, the ones with a small mark in the corner, and a short list opens with that ability's check, its save and its skills, each with the bonus it rolls, and under Dexterity, Initiative. A roll the creature is proficient in has the same border as in the Dice panel. Tap one to roll it.

![The DM's screen with a goblin warrior's action bar open and its stat block in the side panel, the Dexterity box's list open over the box: Check, Save, Acrobatics, Sleight of Hand, Stealth and Initiative, each with its bonus, Stealth +6 in the double border of Expertise.](dm-guide/stat-block-rolls.webp)

The dice fly out of the box you tapped into a band at the top of the panel, under a line that shows the result as the Dice panel's newest roll does: the total, the roll's name, its dice and any verdict, such as "Natural 20, Pass". The line goes in without moving the box under your finger. It stays while the panel shows that creature, even if you fold the stat block, and each new roll takes its place. It has no **Again**, since the roll is also the newest roll in the Dice panel, which is where you roll it again. As in the Dice panel, a tap in the panel or any key shows the result at once. If you close the panel or select another token before the dice land, the result comes as a toast instead.

![A goblin warrior's Token panel just after a Stealth roll from its Dexterity box: the result line at the top reads 14, Stealth check in the double frame of Expertise, with the die, 8, beside it, above the goblin's Hit Points.](dm-guide/stat-block-roll-header.webp)

For Advantage, Disadvantage or a secret roll, touch and hold the roll for half a second, right-click it, or press `Shift+F10` on it, and pick from the choices that take its place in the list. A monster's rolls are hidden from players already, so for a monster you'll see only Advantage and Disadvantage there. `Escape`, or Back on Android, takes you back to the list. These rolls pay no attention to **Adv**, **Dis** or **Secret** under the Dice panel's **Next roll**, which stay pressed for your next roll there.

A roll from a stat block counts like any other. It answers a roll request that asks for it, and Initiative sets the creature's row in a running fight. For a creature a player plays, a save or check asks that player instead while its **Ask Thorn to roll** switch in the Dice panel is on. In Wild Shape the boxes are the beast's, and they roll the numbers its block lists under "Rolls now". With a keyboard, `Enter`, `Space` or Down on a focused ability box opens its list on the first roll, and Up opens it on the last.

### Several creatures

With several tokens selected, the Dice panel offers rolls for the whole group. Its card shows up to three of their pictures, how many you have selected ("4 selected") and their names, and holds what acts on all of them together: an optional **DC**, **Initiative for the 4 in the fight**, and **Set up a group save** for when you want to fill in the save yourself.

Under the card, the rolls fold into groups, as they do for one creature:

- **Saves and checks**: one save or check for all of them. The buttons read "DEX" under the label "Saves for 4", so they stay on one line on any screen, but each is still named in full ("DEX save for 4") for screen readers and voice control.
- **Skills**, folded to start with.
- **Shared attacks**: an attack every selected monster has ("Scimitar for 4"), each rolled with that monster's own bonus against a **Target's AC**, followed by **Roll damage for 2 hits** for the ones that hit. The AC and each hit or miss stay with you: if you roll in the open, your players see only the totals, so an attack never gives a creature's AC away.

A shared attack keeps its result while you work. You can fold the group between the attack and its damage, or select another creature or let one go, and as long as two or more stay selected and they all still have that attack, the hits and **Roll damage** are waiting when you come back. While the group is folded, its row reminds you of them ("Scimitar: 2 hits"). Selecting fewer than two clears them, and so does selecting creatures that don't share the attack, even if you go back to ones that do.

A group save or check opens the [group save](#the-group-save) page, where monsters roll on the server and players are asked to roll. If you step back from that page, the panel shows a notice above the card that says how far it got, such as "Fire Breath's save: 2 waiting." or "Fireball's save: applied.", with **Open** to return to it. The notice stays until you close the page, with **Discard** or, once it is applied, **Done**.

The one-roll menu works on these rolls too. On a save, a check or a shared attack, a pick applies to the monsters' dice the server rolls in that tap, and a screen reader hears that with each choice: "All choices: apply to server rolls only. Players choose their own modes." A player you ask still rolls their own way. **Roll damage for 2 hits** offers **Roll secretly**. **Initiative for the 4 in the fight** keeps its dice to you alone, so its menu offers Advantage and Disadvantage.

## Asking for rolls

**Request a roll** asks players for a saving throw or an ability check. Each player rolls it in the app, or types the total they rolled at the table while **Players may type their roll totals** is on.

![Request a roll: DEX picked in the Save row, over the rows for a Check and a Skill, Who on everyone here, Player view on the DC and pass or fail, and at the foot DC 15 with the Recent DCs 13 and 15, and Send.](dm-guide/request.webp)

There are three ways to open it:

- **Ask the party…**, in the party bar. On a computer, the bar sits above the side panel's tabs, where the button reads **Ask…** while the bar is folded. On a phone, the bar is the **Party** panel.
- **Request a roll**, in the action bar of several selected creatures.
- A save or check in one creature's roll options, while **Ask Thorn to roll** is on.

Then set up the request:

1. Pick what to roll: a **Save** or **Check** by ability, or a **Skill**. A skill starts at its usual ability, and **with** changes it. **Or a second choice** lets the creature pick between two, such as Athletics or Acrobatics to escape a grapple.
2. Type the **DC**, or pick a typical one for a check (from 5, Very easy, to 30, Nearly impossible), or leave it empty. For a save, the DCs you sent last stand under **Recent** beside the field, such as **DC 15**, since a save's DC comes from the effect and a session asks for the same few again and again.
3. Check **Who**, which says who is asked and opens to change it. **Ask the party…** starts with the characters on the players' scene.
4. Under **Player view**, choose whether **Players see the DC** and **Players see pass or fail**, turn on **Against a spell** (for Magic Resistance) if it applies, and add a note if you like ("against the poison").
5. Press **Send**. **Recent** keeps your last three requests, so you can send one again with one tap.

Each player gets a card with the question and rolls it with their bonus (conditions and Bless included), or types a total where typed totals are allowed. Your own live card, at the right of the map, counts the answers as they come in ("2 of 4 answered: 1 pass, 1 fail") and shows each roll. When a player typed their own bonus, the roll says so after the die, "rolled 20 (1d20+1: 19, with their bonus)", so the 19 reads as the die and not the bonus. From it you can:

- **Roll +5** for a player who is still waiting, such as one who stepped away from the table. Your roll never replaces an answer that arrived first. Touch and hold it, right-click it or press `Shift+F10` on it to roll with Advantage or Disadvantage. The answer keeps the request's visibility, so **Roll secretly** shows but can't be picked. Your players have the same menu on their card's **Roll**.
- Mark **Pass** or **Fail** yourself, for a roll with no DC or to overrule one.
- Answer a player's ask, such as "Asks to reroll (Heroic Inspiration)", with **Allow** or **Keep**. With the DC hidden and pass or fail shown, a typed total is final once it passes or fails, so a player who typed it wrong asks with **Fix my total**, and **Allow** lets them type it again.
- **Reopen for one more answer**, **Close**, or **Close all answered**.

![The DM's card for a Dexterity save: Mara's and Thorn's answers, each with its roll and its pass or fail, and Bree and Ivo still waiting with Roll +0 and Roll +2, over the map.](dm-guide/roll-card.webp)

Only you and the creature's player see an answer. Up to 20 requests can be open at once.

## Areas

The **Area** tool (`A`) draws areas of effect: spells, breath weapons and auras. The **Areas** panel lists the ones placed on the scene. An area works out who is inside it, in three dimensions, and stops at walls.

![A Fireball preview cast by Ivo, 40 ft away: the shaded squares over four goblins, "In area (4)" naming them, and Place in the options row.](dm-guide/areas.webp)

### Placing an area

1. Pick the **Area** tool. Type a spell in **Spell** (`fireball`) and pick it from the list. The spell sets the shape and size (a 20 ft Sphere for Fireball) and turns on any reminders it needs. For anything that isn't a spell, pick a **Shape** (Cone, Sphere, Cylinder, Cube, Line or Emanation) and set its **Size** in feet.
2. Tap where the area goes. Tapping on a token matters: a Cone, Line, Cube or Emanation tapped on a token is cast from that token, so a Cone starts at the caster's edge and an Emanation surrounds it. A Sphere or Cylinder tapped on a token is placed on that token.
3. Aim a Cone, Line or Cube by dragging anywhere on the map, or by its handle. **Rotation snap**, under **⋯**, picks 15°, 45° or **Free**, and **Aim up or down** tilts a Cone or Line.
4. Read the line above the options: "Fireball · In area (3): Goblin Warrior 1, Goblin Warrior 2, Thorn (ally)". This preview is yours alone unless you turn on **Share preview**, so you can check who a spell would catch without showing your hand.
5. Press **Place**.

Under **⋯** (More area options) you will also find:

- **Elevation**, for an area placed at a free point.
- **Includes caster**, for a Cone, Cube, Line or Emanation. A Sphere or Cylinder always catches a caster inside it.
- **Moves with token**, for an Emanation.
- **Set caster**, **Reminders**, **Movement inside**, **Color** and **DM only**.

**Why the caster matters.** An area with a caster fills in the group save for you: the save's DC comes from the caster's spell save DC, and the damage from the caster's own spell. Your areas start with no caster. The easiest way to give one a caster is to cast a Cone, Line, Cube or Emanation from the caster's token. For a Sphere, press **Set caster** under **⋯**, then tap the caster's token. The hint then reads "Cast by Ivo.", and the row shows **From Ivo**, which you can tap to drop the caster or restore it.

> [!TIP]
> If the hint still reads "Tap the caster." ("Click the caster." with a mouse) after your tap, the tap only closed the **⋯** pop-up. Tap the token again.

### Placed areas

Placed areas stay on the map until you remove them. To change one, tap it with the Area tool, then:

- Drag it to move it. A Cone, Line or Cube cast from a creature turns around that creature instead.
- Change its **Size**, or turn on **Hidden** to hide it from players.
- Press **Save and damage** to open the [group save](#the-group-save) for everyone inside it.
- Press **Copy** (two pages and a plus) to start a new draft from it, **Delete** (a trash can) to remove it, or **Done** to let it go.

Under **⋯**, you can still change settings such as its aim, reminders and color. A placed area can't gain a caster or change its elevation, though. To change those, press **Copy**, fix the copy, place it, and delete the old one.

The **Areas** panel lists every area along with who is in it, kept up to date as creatures move, and offers **Edit**, **Save and damage** and **Delete** (a trash can) on each row. Only you and an area's owner can change it. Players see each other's areas, unless you turn off the room setting "Players see each other's areas".

Players don't get **Save and damage**. On their own area they get **Ask for saves** instead, which sends the spell to you as an ask (see [the group save](#the-group-save)). While the ask waits, the area reads "Saves asked", and its player can't move it, resize it or delete it, so what you resolve is what they cast. You can still move it yourself.

### Auras

An Emanation cast from a token with **Moves with token** on (the default) is attached to that token. It follows the token around, and its "In area" list updates as creatures move in and out. Spirit Guardians, a Paladin's aura and the like work this way. You can't drag an attached area, so move its token instead.

An area a player puts on someone else's creature, and a ruler a player keeps on one, lasts only while that player can see the creature. It is removed when the creature goes into the fog or out of that player's sight, when you hide it, when it goes to a floor that player isn't on, and, for a ruler, when the creature is deleted, so it never waits unseen for the creature to come back. If the rogue's player marked the ogre with an area to keep track of it and the ogre steps round a corner out of her sight, the marker goes, and she places it again once she sees the ogre. An area on the player's own creature, such as their cleric's Spirit Guardians, always stays. Nothing goes while you have a blackout on, and on a map the party has left, it goes once they come back and still can't see the creature. When you hide a creature to move it in secret, expect the players' markers on it to vanish.

### Height

Every area is a shape in three dimensions, and every creature has a height that comes from its size. That means a 20 ft Fireball centered on the ground misses a Medium creature flying 25 ft up. The squares under the flier are still shaded, so trust the "In area" list, not the shading. To reach a flier, put the Sphere on its token, raise the **Elevation** before placing, or aim a Cone or Line upward. An area put down on a platform starts at the platform's height.

### Areas through openings

An area cast over a hole reaches the floor below (see [Openings](#openings)), and one cast under a hole reaches the floor above, while the players see both floors. The Areas panel's rows and **Save and damage** count creatures across it, judged by the part of each that lies over the hole, and your cast card says "In the area: 3" including creatures you hid. A player's ask names a target across only through an end their device holds. The area draws on its own floor alone, and its walking cost and reminders stay there.

### Areas in Isometric

The [isometric view](#the-isometric-view) draws each area as its true shape. A Fireball rises from the floor as a ball, a Cone aimed upward climbs at its angle, Moonbeam stands as a tall column, and Spirit Guardians wraps its cleric and walks with them. Each shape is see-through with a bright outline, so you can see what lies inside it: a bat flying inside a Fireball shows inside the ball, while one flying over it shows above. A shape reaches down into a pit as far as it really goes, and every creature an area catches wears a ring in the area's color round its feet.

![The sunken hall in Isometric, turned once: a Fireball round the imp flying 20 ft up, cut off by the hall's wall, Spirit Guardians round Bree and Thorn on the dais, and a Moonbeam standing in the pit beside the goblin.](dm-guide/isometric-areas.webp)

On a hex scene a shape meets the raised hexes along their own sides, so a Fireball beside a terrace is cut off by the terrace's hexes rather than by squares.

The shapes show what the rules measure, and the distances and who is caught stay the rules' answers in either view. When the flat shading in Top-down covers a creature's square but the creature isn't in the "In area" list, turn to Isometric: you will usually see that it stands under the Cone or above the Sphere.

Isometric never shows a player more than Top-down does. On a player's screen an area stands up only where every bit of the ground under it is revealed and in that player's sight right now. Over fog, or over ground the player only remembers, it lies flat as it does in Top-down. Your DM-only areas stand dimmed, with a dashed outline, and players never get them at all.

When many areas fill the screen, the ones nearest the middle stand up first, and "Building area shapes…" shows at the top of the map while the rest still lie flat. The same can happen the first time you turn the map to a new side, while turning back to a side already drawn is quick. While you aim an area with the Area tool, or drag a creature that carries an aura, the shape follows your finger in a simpler form and settles into place a moment after you let go.

### Reminders

An area can remind you when a creature enters it, starts its turn in it, or ends its turn in it. Turn these on with **Enters**, **Starts its turn in it** and **Ends its turn in it** under **⋯**, **Reminders**, and add **Once a turn** for spells that affect a creature only once per turn. Spirit Guardians, Moonbeam, Web, Spike Growth and other spell presets turn on the right reminders for you.

Reminders fire only while a fight's turns are running. Each one adds a line to the log ("Goblin Warrior 1 entered Spirit Guardians.", "Spirit Guardians moved onto Goblin Warrior 1.") and shows a notice on your screen. The area's owner and the creature's owner get the notice too, and players read the line only for what they could see. A reminder doesn't roll anything on its own: use **Save and damage** or the Dice panel for that.

### Areas that slow movement

**Movement inside**, under **⋯**, makes walking through an area cost more. **Difficult terrain** costs 1 extra foot for every foot, as Web, Grease, Spike Growth and Entangle do. **4 ft per foot** is Plant Growth's overgrowth. **Half Speed** halves the Speed of a creature standing in it, as Spirit Guardians does. When the area has a caster, **Only the caster's enemies** leaves out the caster and every creature on its side, as Spirit Guardians and Conjure Minor Elementals allow. Spell presets set all of this for you.

Players' routes count an area only as the players see it: a DM-only area never bends a player's walk. If the players can't see who cast an area, it slows everyone for them, so keep the caster in view or turn off **Only the caster's enemies** when that matters.

## The group save

The group save rolls one saving throw for many creatures at once and applies the damage and conditions to all of them in a single step, with a single undo. Start it from a placed area's **Save and damage**, or from a save action in the Dice panel's roll options. A group save started from an area belongs to that area's floor, so **Apply** works while you look at another floor of the scene. One started from a trap card, a fall card or creatures you picked covers every floor of its scene, so a save across floors keeps every creature, and a hero who ran upstairs after the trap went off still takes it. If an area's creatures have moved off its floor, the page says "Its creatures have moved off this page's floor. Discard this page and start it again from its source." If every creature of any other page has moved to another scene, it says "Its creatures have moved to another scene. Discard this page and start it again from its source."

![The group save for a Fireball before the roll: the fill line, the Save, Check and No save choice, the Ability, the DC with the Recent DCs 13 and 15 under it, the switches and the damage field.](dm-guide/group-save.webp)

Started from an area, the page fills itself in from the spell and its caster: "From Fireball: Dexterity save, DC 15 (Ivo's spell save DC), 8d6 Fire, half on a pass." Then work down the page:

1. Check **What they roll** (**Save**, **Check** or **No save**), the **Ability** and the **DC**. **Hide the monsters' rolls from players** is on by default. **Player view** sums up on one line whether players see the DC and the pass or fail, just as it does in Request a roll. Open it to change either. **Against a spell** gives creatures with Magic Resistance their Advantage.
2. Check the damage (`8d6 Fire`). **On a pass** is **Half** or **None**. **On a fail** can add up to three conditions, with how long they last and an optional save at the end of each turn.
3. Check the rows. Each creature in the area has one. **Monsters roll**, over the rows, is on **Server**, which rolls for all of them, and **Type** lets you type their totals instead. Players' creatures are asked, so the player rolls on their own device, or you can press **Roll +3** for them while they wait. To change how a single row rolls, open the three dots at its end and pick **Ask**, **Server** or **Type**, or **Fails**, which is offered when a condition such as Stunned fails the roll outright. To decide a row yourself, pick **Fail**, **Pass** or **Skip**.
4. Press the roll button ("Roll 4 saves", or "Roll 2 saves and ask 2 players"). Each row shows its roll and result ("Fail vs DC 15"), along with its defenses: resistances and immunities from its stat block, **Evasion**, and **Use Legendary Resistance (2 left)** for a legendary monster that failed. Touch and hold the button, right-click it or press `Shift+F10` on it for one roll with Advantage, Disadvantage, in secret or normally. The pick rolls the monsters this time only and never moves **Hide the monsters' rolls from players**, except on a page the pick itself just opened from **Saves for 4**, whose switch starts as the dice it sent. The players you ask still roll their own way. When no row you haven't skipped is left on **Ask** or **Server**, because each one is **Type**, **Fails** or **Skip**, nothing is left to roll or ask, so the button reads "Freeze the rows" ("Freeze the rows and roll damage" with dice in **Damage**) and moves on with the rows as they stand. Marking a row **Pass** or **Fail** does not change how it rolls, so a row still on **Ask** or **Server** keeps the button at "Roll 4 saves".
5. In **Damage**, press **Roll** to roll the dice, type amounts such as `28 fire + 14 radiant`, or take a player's roll from **Rolled by someone else**. Once the saves are rolled, the damage folds into one line, and **Edit** opens it again. Each row shows the damage it takes after its save and defenses. The damage **Roll** has the one-roll menu with **Roll secretly**, except for a player's spell, whose damage stays in the open.
6. Press **Apply** ("Apply: 4 take damage"). Temporary HP and Concentration saves are handled for you, and the app confirms: "Applied to 4. Undo takes it all back." Press **Done** to close the page.

Tap a row's damage amount to change what that creature takes. A plain number is the final amount, with `0` preventing its damage. Typed damage such as `11 cold + 3 radiant` replaces that amount and applies the creature's defenses, without applying its save or Evasion again. **Back to 7**, where 7 is the worked-out amount, restores the shared damage and save choices. Clearing the field does the same. If the entry cannot be read, the field explains why and **Apply** waits for you to correct it.

**Fewer presses.** The group bar's **Save** opens the page directly, so a pack of goblins needs the bar and one pick of the ability instead of a trip through the Dice panel. The DC field offers the same **Recent** DCs. Once the **Damage** field holds dice, the roll button reads "Roll 3 saves and damage" and rolls both in one press.

With **No save** ("No save: everyone takes it"), **Apply** shows at once, for damage that everyone in the area takes. An open group save stays on your device through a reload, and the Dice panel's **Open** brings you back to it. You can have one open at a time. Starting another while the open one holds rolls or anything you entered asks first, such as "Discard Fireball's save?", and the question takes the keyboard's focus itself, so a second press of Enter never throws the first one away.

**When a player asks for saves.** Players can't run a group save, but they can ask you for one. A player who casts Fireball from an area they placed, or Hold Person on the creatures they selected, presses **Ask for saves** under the spell in their Dice panel, and usually rolls the damage in the same tap. You get a card above the roll requests: "Thorn asks for saves: Fireball, level 4", then their roll ("Thorn rolled 31 Fire"), then who it hits ("In the area: 4", which counts hidden creatures too, or "Targets: Goblin 1, Goblin 2").

Press **Open** to start the group save from it. The page fills itself in from the caster's stat block as you see it, never from anything the player sent, and their roll is already in the damage: "From Thorn's Fireball at level 4: Dexterity save, DC 15 (Thorn's spell save DC), 9d6 Fire, rolled 31 (Thorn's roll), half on a pass." From there it is an ordinary group save, and everything on it is yours to change. **Roll again** or a typed amount replaces their roll, and changing the **Slot level** refills the damage for the new level. If the ask is on a scene you aren't looking at, the button reads **Go to Crypt and open**.

**Apply** resolves the ask, and the caster's player sees "The DM resolved Fireball." When there is nothing to apply, the button reads **Close the ask** instead. Hold Person doesn't fill in Paralyzed for you yet, so add it under **On a fail** before you apply, or the button reads **Close the ask** even for the creatures that failed. **Discard** leaves the ask waiting with its card back. To turn an ask down without a group save, press **Dismiss** on its card.

If the player withdraws the ask while you have it open, the page says so and carries on as a plain group save. If another of your devices already resolved it, **Apply** stays off with the reason, so a spell never lands twice. **Discard** is the way out.

### Undo a group save and apply it again

Sometimes the mistake only shows after you apply: the DC should have been 15, not 13, or a goblin's save was meant to be asked rather than rolled. The whole Apply is one Play step, so the top bar's **Undo** (`Ctrl+Z`, while you aren't typing in a field) takes all of it back at once: the damage, the conditions, a Legendary Resistance it spent and a recharge use it spent. It also puts back a player's ask that the Apply resolved, and a trap's springing exactly as it was, without the trap going off again. If the page is still on your device, it opens again as it was just before you pressed **Apply**, with its rows, results and damage, and says "Outcome undone. Change the DC, roll again, or apply again."

1. Apply the group save.
2. Press **Undo** (`Ctrl+Z`) in the top bar. The creatures' hit points and conditions come back, and the page reopens.
3. Change what was wrong. A new **DC** judges the rolled totals again, while a **Fail**, **Pass** or **Skip** you chose yourself stays as you set it. To roll instead, press **Roll saves again** for every row, or a row's own **Roll again** for a monster or **Ask again** for a player's creature. Rows that passed can roll again too. The damage's **Roll again** rolls the damage afresh.
4. Read each row's new result.
5. Press **Apply** again.

![The group save for a Fireball after Undo: "Outcome undone. Change the DC, roll again, or apply again." above the rows that were applied, each with its roll, its fail or pass and its damage, and Apply at the foot.](dm-guide/group-save-reopened.webp)

Reopening the page never rolls or sends anything by itself.

- The first rolls stay in the log with the DC they were made against, and a fresh request reaches the player as "Fireball: save again", in the spell's public name and never a hidden trap's.
- The page keeps the creatures it applied to, each as the creature it was then, so if a token has since been given to a different character, that row is left out.
- To change the test, the targets or where the save comes from, press **Start over**, which asks before it replaces the results. **Discard…**, at the foot of the page, asks too once any save has been rolled: "Discard Fireball's save?" with **Discard** to go ahead and **Keep it** to stay.
- The second Apply is a step of its own, so undoing it reopens the page as it was before that second Apply, not the first.

**Redo locks the page again.** Press **Redo** (`Ctrl+Shift+Z`) while the page is open, and the outcome comes back and the page says "Outcome restored. Undo it before changing this save." The page shows the choices that were applied again. Anything you changed in the meantime is kept aside, and after the next **Undo** the page offers **Resume your edits** to bring it back. If the server has restarted since, or there is nothing left to undo, a reopened page that you have just redone says "Applied. Start a new group save to change it." instead, because **Undo** can no longer take that outcome back.

**Only a whole Undo reopens it.** Taking back one creature's line from the log's HP changes, or setting a creature's hit points back by hand, leaves the page locked. The rest of the save is still in place, and applying it again could hit everyone twice. Correct what is left by hand, or start a new group save. The page stays locked, too, when **Undo** is refused because something changed since, and the message says what.

**A save that changes nothing still counts.** When every creature passes and resists, 2 fire damage can come to nothing. The button then reads **Nothing to apply**, but pressing it still applies the save: the log gets its line, and **Undo** can open the page again like any other. Your players hear nothing about that Undo or its Redo, since nothing of theirs changed.

**Asking again.** **Ask again** retires the player's open request and sends the new one in the same step. If the player answers the old request before yours arrives, nothing changes, and the page says "Not saved. The roll request changed. Check its answers and ask again." Read the answer that came in, and press **Ask again** once more if you still want a new roll. The requests and closes the page sends never become Undo steps of their own, so they never stand between you and the step you meant to undo. The page also follows a request that an **Undo** brought back in the same way, so an answer given to it is never lost when you ask again.

**Where the page lives.** The page and the choices it reopens with stay on the device where you applied it, through a reload. When the browser can't keep them, the page says "This save can reopen here until this tab closes." Your other devices see the hit points and any player's ask or trap card come back, but they never invent a page they didn't have.

**When the page can't tell what happened.** The server remembers whether each Apply is applied or undone for up to 24 hours, for at most 200 saves in a room, and forgets the oldest first. Once it has forgotten a save, or the page has lost the choices it reopens with, **Undo** can still take the damage back, but the page says "This save's outcome cannot be checked. Start a new group save to continue." and stays locked, so start a new group save. A device that loses an Apply before the server answers, as a reload at that moment can, says the same, and its page offers **Start over** and **Discard**. Either way, check the creatures' hit points before you apply again.

- A restart of the server clears your Undo history, but not what it remembers about your saves.
- If this device's clock runs well ahead of the server's, the page uses the server's time once it has heard from it. Before then, a first **Apply** more than five minutes ahead says "This device's clock is ahead of the server's. Correct it and apply again."

**When the connection drops.** The rows stay as they are while the room is offline or you are looking at another scene. Their rolls and **Ask again** wait, and say why. While the page is offline, or waits for the server to tell it how the save stands, everything on it turns gray, the choices in its roll menus included, and comes back once the answer arrives. A total you were typing when it dropped is kept, and **Apply** uses it once the connection comes back.

![A group save for two goblin warriors while the DM's connection is down: the page's switches, fields and buttons drawn in gray, and the damage Roll's one-roll menu open beside it with its Roll secretly choice gray too.](dm-guide/held-group-save.webp)

## Uses and Legendary Actions

**Uses** is one list of what a creature has to spend in a fight: a dragon's Legendary Actions and Legendary Resistances, a breath weapon that recharges on a 5 or 6, an ability a creature can use only twice a day, a troll's Regeneration, or a barbarian's Rage. For a monster or a companion it reads them from the stat block (2014 stat blocks included), and for a character the list holds its class resources and spell slots (see [Class resources and rests](#class-resources-and-rests)).

### Where to find them

The same list shows in three places, so it is always close to whatever you are looking at:

- **Uses** in the creature's action bar, which opens the list inside the bar.
- **Uses** near the top of the **⋯** of the creature's tracker row.
- **Uses and rest**, in the creature's Token panel or on a character's page.

The action bar and the tracker row show **Uses** only for a creature with something to spend. A character's page and the Token panels of its tokens always show the Uses section, so you can add class resources before the character has any. Only you and the players who play or own a creature see its uses, so a player you lend a monster sees that monster's, but never those of your other monsters. Every use belongs to the whole room, so Fire Breath marked used on your phone shows as used on your computer too, and stays used after a reload.

### What the list holds

Here is the list of an adult red dragon in its lair, which has a little of everything. Each entry's count stands at the right end of its name's line as a row of pips, one filled for each use left. The pips are only there to read: the buttons under the name change the count.

- **Legendary Resistance**, with four pips, then **Use** and **Restore**. Spend one when the dragon fails a saving throw and chooses to succeed instead. The group save and the save cards offer it at the moment of the failure (see [The group save](#the-group-save) and [Alerts during a fight](#alerts-during-a-fight)), so you need this **Use** mostly for a save you rolled yourself.
- **Legendary Actions**, with four pips, then a button for each action by name, **Commanding Presence**, **Fiery Rays** and **Pounce**, and **Restore**. A tap spends the action. A button is off, and says why when you tap it, during the dragon's own turn ("After another creature's turn"), after it has taken an action that the stat block says it can't take again until its next turn ("Until the start of its next turn"), and when too few actions are left for one that costs more ("Needs 2"). An action with a cost in an older stat block reads like "Wing Attack (2)".
- **Fire Breath, Recharge 5–6**, with **Ready** where the pips would stand, and **Use**. Once the dragon breathes, the line reads **Used**, with **Roll recharge** and **Mark ready**.

Other creatures bring lines of their own. An ability with uses per day reads "Dominate Mind, 2/Day" with two pips, **Use** and **Restore**, and a troll's list says "Regeneration: 15 HP at the start of its turn". A character's class resources read like "Rage" with three pips, with **Use**, and a pool such as Lay on Hands asks how many points to spend. A count of more than 6 would make too long a row of pips for a phone, so it reads in words where the pips would stand, and so does a pool you spend by the point, such as Lay on Hands, at any size: "25 of 25". The spells a monster casts through its Spellcasting, such as the dragon's Fireball once a day, aren't listed, so count those yourself.

![The dragon's Uses and rest in its Token panel, after it took Fiery Rays and used a Legendary Resistance: Legendary Resistance 3 of 4 with Use and Restore, legendary actions 3 of 4 with Fiery Rays off and Restore, and Fire Breath reading Ready, with Use, each count as pips at its line's end.](dm-guide/uses.webp)

**Restore** gives one back, for when you tapped a Legendary Resistance too soon. On Legendary Actions, Legendary Resistance and an ability with uses per day it is always there, grayed out while the count is full, and it works during the creature's own turn too. On Legendary Actions it first gives back an action the creature can take only once a turn, such as Fiery Rays, so if you tapped Pounce by mistake after Fiery Rays, press **Undo** in the top bar instead: it takes back exactly your last use or restore. Restore is in the lists of the action bar, the tracker row and the Token panel, not on the turn card, and a used recharge comes back with **Mark ready** instead.

Each use writes a line in the log, such as "Adult Red Dragon used Fiery Rays (Legendary Action, 3 of 4 left)." Your players read what the creature did, "Adult Red Dragon used Fiery Rays, a Legendary Action.", but the count only for their own creatures.

### When uses come back

- **Legendary Actions** come back at the start of the creature's turn, together with any action it couldn't take again until then.
- **A recharge** comes back when its roll succeeds. At the start of the creature's turn, a card asks for the roll (see [Alerts during a fight](#alerts-during-a-fight)). You can also roll it at any time with **Roll recharge**, or with **Recharge** in the Dice panel, or skip the dice with **Mark ready**.
- **Legendary Resistances**, abilities with uses per day and a character's class resources come back with a rest, each by its own rule. Either rest also brings back a recharge ability that is still used, and one that recharges only after a rest, such as the cloaker's Phantasms (Recharge after a Short or Long Rest). Press **Short Rest** or **Long Rest** under **Uses and rest**, in the creature's Token panel or on a character's page (see [Class resources and rests](#class-resources-and-rests)).

A creature's turn can also leave something in its **Uses** for a while. If you skip its Regeneration or its death save, the skipped prompt stays in the list with **Reopen** until you press **Next**, so you can bring it back even after you have dismissed the turn's cards. A creature with nothing else to spend shows **Uses** for this alone.

### In its lair

A monster with a lair, such as an adult dragon, is stronger at home: its stat block gives it more Legendary Actions and Legendary Resistances there, and it is worth more XP. To fight it in its lair, tick **In its lair** on its place card in **Monsters**, or on its line in an encounter. The monster then joins a fight with **In lair** on in its tracker row, whichever way you add it: from the tracker, or by selecting it with others and pressing **Start a fight** or **Add to the fight**. That holds however long it waits on the map before the fight starts, and for a monster with lair actions alone too. Players never get the mark itself, though a monster's own players do see its lair's legendary counts and XP.

A few things move the mark:

- If you take it out of a fight, it joins the next one in or out of its lair as you last left its **In lair**.
- If you set its Legendary Actions or Legendary Resistances back to its own by hand, it joins out of its lair.
- Attaching another stat block or detaching it clears the lair mark it was holding. A monster whose Legendary Action and Legendary Resistance counts still match its new stat block's lair counts joins in its lair anyway, so a red dragon switched to a blue one keeps its 4 and 4 and joins in its lair. Set the counts back to its own, or turn **In lair** off, to take it out.

**In lair**, in the row's **⋯**, also works on its own during a fight. It puts a "Lair" tag on the row, which players see too, and gives the monster its lair's Legendary Action and Legendary Resistance counts and XP. Turn it off, and the monster goes back to its own counts, though what it has already used stays used. The switch waits a moment while the monster's stat block loads, and if the stat block can't load, the switch stays off and offers a reload, so the counts never fall out of step with the stat block. The switch is there only for a monster whose stat block gives it a lair: more Legendary Actions or Legendary Resistances there, lair XP, or lair actions, which a stat block typed from an older book may list. For one with lair actions alone, the switch only adds the tag, a reminder that its lair acts too. A troll, or any creature with no stat block, has no lair, so its row has no switch.

## Alerts during a fight

Moments in a fight that need an answer from you show as cards stacked at the right of the map, under the top bar: roll requests, Concentration saves, save-ends reminders, a trap that went off, and the cards a creature's turn brings. Concentration and save-ends cards come first, then the cards a creature's turn brings, then traps, falls, players' asks for saves and roll requests, then the short news, and the turn card, which lasts the whole turn, comes last. Where the screen is short, the cards fold into one row that names the most pressing one and how many more are waiting. Tap the row to see them all.

![The start of the dragon's turn: the recharge card, "Fire Breath can recharge (5–6)." with Roll, Mark ready and Dismiss, above the dragon's turn card with Rend's Attack, Damage and Critical, beside its tracker row, which reads "Lair · LA 4/4 · LR 4/4" and "Fire Breath used".](dm-guide/alerts.webp)

The cards keep out of the way of whatever you are working on. On a phone, a pane that opens from the bottom of the screen for a label, a pin, a light or a trap folds the cards into their row on the pane's top edge, so the pane's header and **Close** stay in reach. On a wider screen these panes open beside what they edit, to the left of the cards, and where the screen is too narrow for both, the cards fold into their row at the top right with the pane just under it. Tap the row, or close the pane, to bring the cards back.

Toasts, the short messages that come and go, such as another player's roll or a trap going off, never cover a card's buttons or a pane's **Close**. When more arrive than there is room for, older whispers and rolls make way first, since you can still read them in **Chat**, while warnings and toasts with a button, other than a whisper's **Reply**, stay until their time runs out. If they still don't fit, they scroll, with the newest in view, so a trap's **Save and damage** is always there to press. When three or more show at once, **Dismiss all** under them takes them away together, and leaves one that came just as you pressed. On a phone with a panel open as a sheet, toasts stay above the sheet, and with a token's action bar open they stay above the bar. Where little room is left above either, or the phone is held sideways, only the newest shows, as one row over the top bar, while the older ones wait their turn. Tap its words to read all of it. On a phone, a toast that comes while the alerts show cards starts just below them, and the cards move down to leave it clear, or it stays above them where no room is left below. A screen reader reads each toast once, when it arrives.

These cards wait for an answer:

- **Concentration save**: "Bree (Spirit Guardians) took damage. Constitution save, DC 11." with **Roll +5**, **Passed** and **Failed**. The result settles it ("Concentration holds" or "Concentration ended"), and an Undo of the damage takes the card away. The card goes to the creature's player, or to you for a creature no player plays, and an answer on one device closes it on all of them. A device you open in the middle of the fight shows the saves that still wait.
- **Save-ends**: at the end of a creature's turn, for a condition set to end with **A Wisdom save at the end of each of its turns ends it**: "Goblin Warrior 2 ended its turn Frightened. Wisdom save, DC 15, ends it." with **Roll +0**, **Passed**, **Failed** and **Dismiss**. For a player's creature on the players' scene, **Ask Thorn** asks its player to roll. A pass ends the condition. Players see which save ends it, but never its DC.
- **Legendary Resistance**: when a monster with uses left fails a roll on a Concentration or save-ends card, the card offers **Use Legendary Resistance (2 left)** or **Accept failure**.
- **A roll request** you sent, which counts the answers as they come in (see [Asking for rolls](#asking-for-rolls)).
- **A trap went off**: "Hidden Pit went off", with who set it off and who it hits, **Save and damage** and **Dismiss**. It comes in and out of fights alike, and stays until you settle it. See [Traps](#traps).
- **A fall**: "Thorn fell 10 ft to Ground floor: 1d6 Bludgeoning, Prone." with **Apply** and **Dismiss**, for a creature that went through a hole. See [Falls](#falls).

The **Roll** on a Concentration, save-ends or death save card has the one-roll menu for Advantage or Disadvantage: touch and hold it, right-click it, or press `Shift+F10` on it. Who sees those dice is set by the creature, so **Roll secretly** shows but can't be picked. A recharge card's **Roll** has no menu, since its one roll has nothing to choose.

### A creature's turn

At the start of a creature's turn, whoever answers for it, its player or you for a creature no player plays, gets a card for each thing the turn asks. The cards come from the room itself, so your phone and your computer show the same ones, a reload brings them back, and the first answer from any device settles them.

- **Recharge**, for each ability marked used: "Fire Breath can recharge (5–6)." with **Roll**, **Mark ready** and **Dismiss**. The roll happens on the server, once, whichever device rolls first, and a **Recharge** roll from the Dice panel counts too. The card then says how it went, "Rolled 5: Fire Breath is ready." or "Rolled 2: Fire Breath stays used." A success clears the mark.
- **Regeneration**, while a regenerating creature is hurt: "Troll regenerates 15 HP." with **Apply**, **Skip** and **Dismiss**. A troll at 0 HP that is dying rather than dead reads "Troll is at 0 HP and regenerates 15 HP.", and **Apply** gets it up. If the damage it took since its last turn was Fire or Acid, the card adds "Recorded Fire damage may stop Regeneration." The app knows a hit's damage type when you enter typed damage such as `10 fire`, use a damage roll's **Use** chip, or apply a group save with typed damage, and only parts that deal damage after defenses count. A plain number typed into the HP entry carries no type, so that damage isn't counted, while a plain number overriding a group save row keeps that row's worked-out damage types. Either way the choice stays yours, and **Apply** and **Skip** are both there.
- **Death save**, for a dying creature: "Thorn is dying. Death save: 1 success, 2 failures." with **Roll**, **Skip** and **Dismiss**. **Skip** passes it over for everyone, while **Dismiss** only hides the card on your own device. It goes to the character's player and to you, so either of you can roll it, and the first roll counts: "Rolled 14: a success." A monster gets one only while "Monsters die at 0 HP" is off. While a Regeneration card for the same creature waits, the death save reads "Waiting for Regeneration", since a troll that regenerates never needs the save.
- **The turn card**, for the whole of the turn: "Adult Red Dragon's turn" lists what the creature can spend, as its **Uses** does, with **Use** for its Legendary Resistance, its recharge and per-day abilities and a character's class resources. Its Legendary Actions show only their pips, with "After other creatures' turns" under them, since a monster takes them after another creature's turn. A creature that shares the turn, such as a controlled mount, gets a block of its own. A Regeneration or death save you skipped shows here with **Reopen**. On a phone, or where the card would not fit above the action bar or would leave you almost no map, it folds to one row, "Adult Red Dragon's turn: 3 uses", with an arrow at its end. Press the row to open the card, and the same row, now the card's title, to fold it again. It also folds by itself while a roll you asked for waits on that player's screen, so the ask's **Roll** is the one button that stands out. The row still opens it, and **End turn** still works.
- **Attacks**, for a creature that has them: its turn card lists them as the Dice panel's rows, with this turn's results under each and the **Apply to** chips under a damage result, so a goblin's turn can run from the card alone. The card counts them with its uses, such as "2 attacks, 3 uses". Under an attack's result, you read the total against the likely targets, the attacker's nearest enemies with their AC: "Against Morgan (AC 15): miss, Thistle (AC 12): hit." You still say who was attacked, so read the name you meant and ignore the rest. The line stays on your screen alone. Your players read "The DM decides if it hits." under their own attacks. A condition that bears on every attack is named once above them, as in "Attacks Dis: Poisoned", and counts by itself. For any other Advantage or Disadvantage, press **Adv** or **Dis** beside **Next roll** at the top of the card first. They are the Dice panel's own, so a press on either shows on both.
- **Opportunity Attacks**, once the creature's walk leaves an enemy's reach: its turn card lists each creature it walked away from, above its attacks, with **Reaction used** on your rows (see [Opportunity Attacks](#opportunity-attacks)).

![The troll's turn after Ivo's Fire Bolt: its Regeneration card, "Troll regenerates 15 HP.", with "Recorded Fire damage may stop Regeneration.", a note that a plain typed number is not counted, and Apply, Skip and Dismiss, over its turn card with Rend's Attack, Damage and Critical and Loathsome Limbs.](dm-guide/regeneration.webp)

**Dismiss** (the x on the open turn card) hides a card on this device only, for this turn, so tidying your phone never answers the player's card. **Skip** answers for everyone. Nothing on these cards happens by itself: the next **Next** puts away whatever is left, and **Previous** brings the cards back as they were.

> [!TIP]
> While "Monsters die at 0 HP" is on, a troll at 0 HP counts as dead, and "Skip defeated creatures" passes over its turn, so its Regeneration never comes up. For a fight with a troll, turn off "Skip defeated creatures" in Room settings. The troll's turn then still comes, and while "Healing brings back the dead" is on, as it is by default, its card reads "Troll regenerates 15 HP and gets up." If the party burned it, the card's note reminds you, and **Skip** leaves it dead.

Two kinds of short news show among the cards too:

- **Time is up**: with a turn timer running, the device of whoever is acting gets a nudge. It never ends the turn. Its line starts with a stopwatch and stays until you press its x (**Dismiss**) or the turn changes.
- **An effect ended**: such as "Bless ended on Thorn." or how a Concentration save turned out. The line starts with the effect's own picture, as its chip on the map shows it, and has its x (**Dismiss**) too. It fades by itself after a few seconds.

## Measuring and movement

You move a creature by dragging its token, and the app counts as you drag: how far the creature walks, what the ground costs it, and how much of its Speed is left. The Ruler measures without moving anything, either in a straight line for range or along the way a creature would walk.

### Moving a token

Drag a token and drop it where the creature goes. As you drag, the app draws the way it would walk, and when you know the creature's Speed, it colors the way by it: green within its Speed, yellow within a Dash, and red beyond that. A creature above the ground that has a Fly Speed is measured against that. Outside a fight every drag gets the colors, while during a fight only the creature whose turn it is gets them, since that is the move the table is counting.

The token walks the cheapest way to where you drop it. While **Walls and ledges block players' moves** is on, a wall, a closed door or a ledge makes the line bend along the way the creature would walk, through an open door or up the stairs, with a dot at each corner. With that setting off, walks ignore those barriers. Either way, the line goes around a patch of rubble when that costs less than wading through it. The label at the end of the line reads what the walk costs, and under that, what cost extra.

![Mara dragged from the crypt's hall into the corridor: the yellow line bends at the corridor's mouth, and the label reads "45 ft · 15 ft left with Dash" with "+10 ft for difficult terrain" under it, for the two hatched squares of difficult ground.](dm-guide/movement.webp)

Mara's Speed is 30 ft, so the 45 ft walk in the picture needs a Dash, and its line is yellow. [Difficult ground](#difficult-ground) lists everything that costs extra.

The label tells you a few more things:

- If the walk would end in another creature's space, the label says so in amber, since a creature can't willingly end its move there. Nothing stops the drop, so the ruling is yours.
- If the walk crosses a trap, the label warns of it: a player's for a found trap that is not disarmed, and yours for every armed trap (see [Found traps, searching and disarming](#found-traps-searching-and-disarming)).
- On a big map, a long walk can take a moment to work out, and the label reads "Finding the way…" meanwhile. A drop made while it searches waits for it and then lands, so a token never jumps somewhere you didn't expect.

**Notes after a move.** The app never stops a move because of whose turn it is or who stands on the square. When a player's move ends in another creature's space, or is made off the creature's turn, their screen shows a short note that says so and leaves the ruling to you. The note about the turn comes once a fight, and dragging several tokens at once shows none. Some creatures may share a space, such as a swarm, so you decide whether the move stands. The note names only creatures the player can see, so it never gives away a hidden one.

**A drop says where, not how.** The app always takes the cheapest way. If a player wants their character to wade through the rubble rather than go around it, they drop it in the rubble first and then go on from there. Each drop is its own leg, so splitting a move this way costs nothing extra.

**Arrow keys and groups.** The arrow keys move the selected token one square at a time. They never walk around a wall, but they still count what they cross, so a step into rubble costs 10 ft. When you drag several tokens at once, they move in straight lines without looking for a way around, so drag the creature whose turn it is on its own when its movement matters.

**The edge of the map.** A player's token dropped past the edge of the map lands on the nearest spot inside it, with its whole space on the map, and so does one moved with the arrow keys or in a group. On a hex scene it lands on the nearest hex that holds all of it, and a group dragged past an edge keeps its shape and slides along it. The server also refuses any move of a player's that would end outside the map. Your own drops are not held to it, so you can still park a token off the map, and a token you left there earlier, or that a smaller scene cut off, can be dragged back in by a player.

![A player's phone after Thorn, a Large creature, was dropped past the map's right edge: Thorn stands against the edge with its whole space on the map.](dm-guide/map-edge.webp)

**Between squares.** Sometimes a token should sit a little off its square, such as a rider leaning forward on a mount or a swarm spread across a room. Hold Alt (Option on a Mac) while you drag it, or on a phone press **Place freely once** under **More** in its bar and then drag it. The button stays lit until that drag, and pressing it again before then lets go of it. It stays where you let go, up to 3/8 of a square off its square, or 1/8 for a Tiny token, which already sits on half squares. The rules still count it in the square it would snap to, so its distance, its reach, the areas it stands in and the walls it crosses all read that square. A dashed outline shows that square whenever it matters: while the token is selected or being dragged, while a ruler starts or stops on it, and while an area you are aiming covers it. Tap **Snap to grid** under **More** to put it back, or drag it to another square, which snaps it as every drag does. On a phone with a large map fitted to the screen a square is only about 17 px wide, so zoom in first to place a token within its own square.

![The goblin and Bree, each placed toward the other, one square apart on the map. A dashed outline marks the square the rules count the goblin in, and the goblin's window shows Place freely once and Snap to grid.](dm-guide/between-squares.webp)

- A token you let go within a hair of where it is drawn stays as it is, so a shaky finger never undoes a careful placement.
- Players can place the tokens they are allowed to drag in the same way.
- On a screen that shows only the picture, such as the table display, two creatures a square apart that were each placed toward the other can look adjacent, as the goblin and Bree do in the picture. A ruler shows the outline the moment anyone measures.
- Hex scenes keep creatures on a hex, so there is nothing to place there.
- A group dragged together always keeps to the grid, though a token that was already placed keeps its placement when the group moves.

### When walls stop a move

Each scene has a setting, **Walls and ledges block players' moves**, under **Walls and movement** in its settings, and it is on for every new scene. While it is on, a player's token can't pass through walls, closed doors, windows, pillars or ledges. It walks around them instead, and stops only when there is no way around that the party has seen. The token then holds at the last spot it could reach, and a note says why: "Stopped at a wall. There is no way around it that you have seen.", "Ledge in the way. No stairs you have seen lead there.", or, when the player can see a door in the way, "A door is in the way. Tap it to open." A token dropped on top of a rise that no stairs reach walks to the foot of the rise and waits there under the ledge's note, even when a straight line from it would run into a wall first. A token that ends squeezed into a tight spot with a creature in tow, which follows it in single file, stops where that straight line ends instead, or short of a creature that closes the way. A Large or bigger creature that starts on whole squares, such as a horse that reaches the rise through a corridor 5 ft wide, may also stop where that straight line meets a wall, under the wall's note. When a creature the token can't pass closes the only way, such as a goblin standing in a corridor 5 ft wide, the note names that creature instead, as the player's map labels it: "Goblin is in the way." The token then stops short of that creature, as it stops at a wall. The note names the creature that closes the way, even when the walk passes others on its way there, such as one standing in the open room before the corridor. A step straight into a wall from where the token stands sends nothing at all, so the token stays in its square. When what stopped the move is something the player can't see right now, the note says only "Something blocks the way." (see [What players' maps hold](#what-players-maps-hold)).

On a hex scene walls stop moves in the same way, hex by hex. A step from one hex to the next is stopped by any wall that crosses the line between their middles, for every hex the creature takes up, and a creature can stand only where no wall runs between two of its hexes. So a Large creature needs a corridor two hexes wide to walk through at full size, and in a narrower one it squeezes, as described below.

From that note the player can press **Teleport here** to land where they dropped, for Misty Step and the like. The help under the button names what stopped the walk: the wall, the ledge or a creature. A teleport doesn't count against the creature's Speed, and you get a notice and a log line whenever someone uses it. The note goes away when the player closes it, presses an Escape that nothing else wanted (not one that closes a pop-up or a pane), picks another tool or opens another panel.

A player's walk only ever uses ground the party has seen, so a route never leads a character through the dark to somewhere nobody knows about. Your own moves are never stopped: a monster you drop on the far side of a wall walks around it if there is a way, and goes straight through if there isn't. The one exception is a secret door the party hasn't found. It is a wall to every walk, yours included, so that the way a monster moves never gives the door away. To walk a monster through a secret passage, drop it at the door first and then go on.

**Squeezing.** A creature can squeeze through a space big enough for a creature one size smaller. With **Walls and ledges block players' moves** on, drag a Large warhorse into a corridor 5 ft wide, and it squeezes to fit: on squares it takes one square there, and on hexes a squeezing Large creature takes one hex and a Huge one three. Every foot it moves while squeezed costs 1 extra foot, as difficult terrain does, and the drag's label names it, such as "+25 ft for squeezing", or "+30 ft for difficult terrain and squeezing" where the walk crossed difficult terrain on the way as well. It stands up to its full size again where it stops with room enough. A creature squeezes only in a truly narrow space, so one walking beside a single wall in the open never does. On squares, a walk counts squeezing only while the movement setting is on, while on hexes a creature can still squeeze into a narrow space and pay that extra movement cost with the setting off. A trap reads a squeezing walk by the squares its space wholly covers (see [When a trap goes off](#when-a-trap-goes-off)).

On a square map, the edge of the map pinches a squeeze like a wall does. A corridor one square wide between a wall and the map's edge is a narrow space for a Large creature, and a corridor two squares wide is one for a Huge creature, so a player's drag, your drop or **Teleport here** squeezes the creature into it. Open ground beside the edge, or in a corner, never squeezes, since only one side presses on it. Where such a corridor runs off the map, a drop past its end lands where a drop on its last square would. The edge is no wall for anything else: it stops no move, and you can still park a token past it. A squeezed **Teleport here** along the edge goes through where its squeezed space lies inside the map, and one that would hang past the edge unsqueezed is refused with "a teleport lands inside the map." Hexes always counted the edge. A squeeze made before the update that added this stays as it was made.

Coming out of a squeeze on squares, a Large creature can end up half a square off the grid. A player's creature may stand there at full size only where no wall, door, window or pillar runs through its space, unless the spot is narrow enough that it could squeeze there. So a player's drag never leaves a warhorse with half its body in the rock beside a corridor's mouth: it stops at the last spot along the way where the horse stands clear.

![The DM drags the warhorse, Thorn in the saddle, through the open door into a corridor one hex wide: it squeezes onto one hex with Thorn on it, and the label reads "65 ft · 55 ft left with Dash" with "+25 ft for squeezing" under it.](dm-guide/hex-squeeze.webp)

### Speed and the turn's path

During a fight, the app keeps track of where the creature whose turn it is has gone:

- Each drop adds a leg to the turn's path, which is drawn on the map with a ring where the turn began and bends where the walk went around something. "Moved 20 ft" totals the whole path, and each leg is checked for the enemies whose reach it leaves (see [Opportunity Attacks](#opportunity-attacks), below).
- When difficult terrain made the turn cost more than its distance, you and the creature's players read both, "Moved 15 ft, used 20 ft", and what is left of its Speed counts what it used. Other players see only "Moved".
- Inside Spirit Guardians, or any area set to Half Speed that affects it, a creature's Speed is halved, rounded down, so a 25 ft Speed becomes 12 ft. The label says "Half Speed in Spirit Guardians" while the drag would end inside, and the colors count the halved Speed at each step. Leaving the area gives the full Speed back, less what was used.
- **Last move uses no Speed**, a switch that comes into the action bar right after a move, leaves the last leg out of the total, for a shove or a teleport.
- Players get **Undo move** for their own newest move. Your own moves are undone with **Undo** in the top bar. A player can't undo a move that a trap cut short or that showed them something, since the trap has already happened (see [Traps](#traps)).

### Opportunity Attacks

In a crowded melee it is easy to miss that the goblin edging toward the door has just stepped out of the fighter's reach. While a fight runs, the app checks each leg of the turn's path for the enemies whose reach it leaves, and says so to you and to the player whose creature is moving, so the table knows an Opportunity Attack may come. The notice is only a reminder: it never rolls a die or stops a move, so whether the attack happens, and whether the move provoked one at all, stays your call.

**While you drag.** As you drag the creature whose turn it is, its label adds a line under the distance, such as "Leaves Bree's reach", or "Leaves the reach of Thorn and Bree" when the walk leaves two, and a dashed amber ring marks each of those creatures until you let go. The line follows the walk as you move, so this is the moment to stop and ask: if the wizard would rather take the long way around the ogre, drop the token somewhere else. A creature the turn has already walked away from isn't named again, since it has only one Reaction. In Isometric the rings lie on the ground under the creatures.

**After the drop.** Each creature whose reach the walk left gets a row under **Opportunity Attacks**, at the top of the creature's block on its turn card (see [A creature's turn](#a-creatures-turn)), and keeps it for the rest of the turn. Under the rows a muted line reads "Unless Goblin Warrior took the Disengage action." When a creature takes its attack, press **Reaction used** on its row. That marks the same Reaction as the switch in its tracker row (see [Rows and what they hold](#rows-and-what-they-hold)), so the row leaves the card, and no notice names that creature again until its Reaction comes back at the start of its own turn. The button shows that it is busy until the server has taken the press. A creature whose trait gives it more Reactions is the exception. A Hydra's row reads "Hydra: Reactive Heads", and once you press its **Reaction used** the row stays on your card with no button, since the Hydra can still react (see **How reach is judged**, below). A creature with no row in the tracker, such as an ally who isn't in the fight, gets its row on the card with no button, since the tracker holds no Reaction for it.

![A Goblin Warrior's turn on the DM's computer, dragged east away from Bree: the label reads "15 ft · 10 ft left" and "Leaves Bree's reach", and a dashed amber ring circles Bree. Its turn card lists Thorn, whose reach its first step left, under Opportunity Attacks with Reaction used.](dm-guide/opportunity-attacks.webp)

The turn card shows for a creature whose walk left an enemy's reach even when it has nothing else to spend, and folded on a phone it leads with the news, such as "Bree's turn: left Goblin 2's reach, 2 attacks". If you dismissed the card, a new row brings it back.

**Disengage is the table's call.** The notice reads the board: reach, sight, walls and the Reactions the tracker holds. Whether a creature took the Disengage action, through a Rogue's Cunning Action, a goblin's Nimble Escape or the action itself, is for the table to say, and so is a feat that changes the rule, such as Sentinel, Mobile or Polearm Master. That is why the Disengage line stands under every list. Two more lines help you rule: when the mover has a trait that may avoid Opportunity Attacks, the card names it, as in "Owl has Flyby, which may avoid them.", and when the mover is Invisible, the card adds "Bree is Invisible. Creatures that can't see Bree get no Opportunity Attack."

**What your players see.** On their own creature's turn, the player who plays it gets the same line on their drag and the same block on their turn card, so they can choose to step around the goblin before you say a word. Their app names only the creatures their screen shows, so a goblin hiding in the dark is never named to them. For a creature whose stat block their app doesn't hold, such as one of your monsters, it counts the usual 5 ft reach and says so, "Leaves 5 ft of Goblin 2" on the drag and "Goblin 2 (5 ft counted)" on the card, so a Bugbear Warrior's 10 ft reach stays your secret until it swings. Their rows have **Reaction used** only for a creature they play, a monster you lent them included, since every other creature's Reaction is yours to spend. The other players and the table display see nothing of it.

**What only you see.** When a player's creature walks out of an enemy's reach, each of your devices shows a toast, "Bree left Goblin 2's reach.", once for each creature it left, since the turn card for that walk is the player's. The toast names every creature, hidden ones included, so you learn that the assassin in the shadows could strike even though Bree's player had no warning. A monster's walk lists its rows on your own turn card instead. A monster you lent a player is theirs to answer for, so its walk gives them the turn card and you the toast.

**Only the turn's own walk.** The notices follow the turn's path, so they cover the creature whose turn it is, and a controlled mount that shares its turn, once the fight has started. A move on another creature's turn, such as a push or one that a Reaction or a Legendary Action makes, isn't checked, so the table judges those. Each leg is judged as the room stood when it was walked, so pushing the goblin afterward, or closing a door, never adds or takes away a row. A row leaves when its creature's Reaction is used (a Hydra's stays, as above), when it dies or becomes Incapacitated, and when its leg is marked **Last move uses no Speed** or undone, so a shove or a Misty Step marked that way provokes nothing. **Teleport here** never provokes, and nor does a creature that is carried, dragged or riding a mount, since it isn't using its own movement. The mount provokes in its place.

**How reach is judged.** A leave is a step from within a creature's reach to beyond it, measured as the Ruler measures, with height, and hex by hex on a hex scene. The creature has to be an enemy by its ring, an Ally against a Hostile creature, so a Neutral bystander never counts. It also has to be alive and not Incapacitated, with its Reaction free unless a trait such as the Hydra's Reactive Heads gives it more, able to see the mover, and with no wall or closed door between the two at the spot the mover left. Its reach comes from its melee attacks, as a monster's stat block or a companion's gives them, and a character's reach is 5 ft, or 10 ft with a Reach weapon such as a Glaive or a Whip.

- Arrow keys and group drags show no line, but their legs still reach the turn card and your toasts.
- On a long walk among many creatures, the label can read "Opportunity Attacks are checked after the drop." and the block "Checking the walk…" for a moment. A walk among more creatures than the app can check reads "Too many creatures here to check this walk." in the block.
- A reload, a late join and **Previous** check the turn's legs again against the room as it is then, and announce nothing already shown.
- A player's app counts a Reaction as used only on a row they can see, so a monster whose row you keep from them can stay on their card after you mark its Reaction used.

**Turning them off.** If your table would rather judge Opportunity Attacks by eye, turn off **Opportunity Attack notices**, the last switch under **Combat** in [Room settings](#room-settings-for-fights-and-maps), and no device in the room shows them. To hide them on one device only, turn off **Opportunity Attacks** under **Tools** in **Menu**, **This device**, **Features** (see [Keeping the app simple](#keeping-the-app-simple)).

### The Ruler

**The Ruler** (`R`): drag to measure, and tap to add waypoints along the way. It shows the total and each leg ("35 ft (15 ft + 20 ft)"). Double-tap, or press **Keep**, to leave a ruler on the map, and remove kept rulers from the **Kept rulers** list. Your ruler is private until you turn on **Shared**, and Shared turns itself off each time you pick the Ruler again, so measuring to a hidden monster never gives it away. Players' rulers show to everyone, in each player's color, and a ruler a player keeps on a creature goes when they lose sight of it, as their areas on creatures do (see [Auras](#auras)). A point on raised ground stands on that ground, so the distance counts the height.

**The walking ruler.** Set to **Straight**, the Ruler measures in a straight line, which is right for a spell's range but not for how far a creature has to walk to get somewhere. For that, pick **Walking** in the Ruler's options, and your device remembers the choice. On a narrow phone the two fold into one button that reads **Line** or **Walk**, and a tap on it offers both. A walking ruler measures how far the creature it starts on would walk to each point, or a Medium creature when you start on empty ground. It counts difficult terrain and, while **Walls and ledges block players' moves** is on, goes around walls, through open doors and up stairs, as dragging the creature there would. The total reads "Walking 40 ft", with what cost extra under it when anything did, such as "+10 ft for difficult terrain" or "+20 ft for squeezing".

![The walking ruler from Ivo in the hall to the crypt chamber's upper corner: the line bends round the hall's wall, runs down the corridor and through the chamber's door, and reads "Walking 90 ft" with "+10 ft for difficult terrain" under it, and Straight and Walking sit in the Ruler's options.](dm-guide/walking-ruler.webp)

A leg with no way through draws in red and reads "No way through". On your own ruler it runs straight through the wall, as your own drop would, while a player's ruler, or one you share, stops at the wall, as a player's drag would. Started on the rider of a controlled mount, it measures the mount's walk, since that is how the rider moves. On a hex scene it steps from hex to hex, counting every hex as 5 ft and a hex walked while squeezing as 10 ft.

A walking ruler leaves out other creatures, since they will have moved by the time anyone walks there, and it reads no Swim Speed or crawling, since a ruler has no turn. A shared or kept walking ruler reads the same on every screen, using only what the players have seen. Your own ruler, before you share it, uses everything you know, which makes it the one for planning a monster's route. On a scene of several floors, a walking ruler that reaches stairs or a ladder can carry on up them (see [Measuring up the stairs](#measuring-up-the-stairs)).

Distances between tokens are measured from edge to edge and include height. The room's **Diagonal moves** setting decides how diagonals count. The default, every square 5 ft, is the 2024 rule.

## Mounts, familiars and dragging

Some tokens should go wherever another one goes: a knight on her warhorse, a familiar on a wizard's shoulder, a torch in a fighter's hand, travelers riding in a cart, or a goblin hauled along by the fighter who grappled it. **Attach** links two tokens so that one moves with the other, and the app then follows the rules that go with each kind of link: what it costs to get on a mount, when a mount takes its turn, and how much slower a creature moves while it drags another.

### Attaching

Select the token that gets on, or the one that will carry or drag, and press **Attach** in its action bar, under **More**. Its list shows every token within 5 feet that the selected one can ride, carry or drag, nearest first, each as a sentence that says what will happen, and the arrow keys and Enter pick from it:

- **Ride Warhorse** puts a creature on a mount at least one size larger than itself.
- **Perch on Bree** puts a Tiny creature on another creature, the way a familiar sits on a shoulder. A perch is not a mount, so it costs no movement and never shares a turn.
- **Carry Torch** puts an object on the selected token, and **Get on Cart** puts the selected creature on an object. **Carry Kobold** lets a creature carry a smaller one that it has grappled.
- **Drag Goblin 2** pulls a creature along beside the one dragging it.

**Controlled or independent.** Ride asks one more question, **Controlled** or **Independent**, with a line under the two saying what the chosen one means. A controlled mount, such as a horse trained for battle, moves on its rider's turn as the rider directs it. An independent mount keeps its own turn and goes where it pleases, with its rider along for the ride. Controlled is the default, and you can change it later in the rider's Token panel.

![Thorn in the saddle of Warhorse 1, and Mara's Attach list open beside her action bar: Ride Warhorse 2 and Drag Warhorse 2 within 5 feet, and Ride Warhorse 1 under Farther away.](dm-guide/attach.webp)

Your list reaches further than your players' lists do: tokens up to 30 feet away appear under **Farther away**, so you can seat your NPCs on their mounts while you set up a scene. A player can drag a creature only when they could move it anyway, or once you have marked it Grappled, and their list tells them so when it is empty. Attach never adds or removes a condition itself, so mark Grappled when the grapple lands, and take it off again when the creature breaks free.

### Moving together

Drag the holder, and everything it carries comes along: the warhorse takes its rider, the cart its passengers, the fighter her torch, and anything those carry in turn. A token on a holder rises and falls with it, so a rider stays in the saddle of a flying mount. A dragged creature walks beside its holder on its own ground, tied to it by a thin dashed line, and comes loose if it ends up out of reach. It always ends on its own squares or hexes, inside the scene and off its holder. Where its walk would end anywhere else, it takes the nearest spot in its holder's reach that it can step to without crossing a wall, or else it is let go where its walk last held.

Dragging the rider of a controlled mount moves the mount, since that is how the rider steers, and the mount goes where the rider lands on the square you drop her on. She sits on the square or hex you let go over, with what rides her, wherever the mount can stand there at full size. Beside a rise or a pit, a player's drag prefers a stand where the mount is clear of the edge, and yours puts her under the finger with the mount across it. A rider dragging a creature the player can see keeps her usual seat, so that creature stays beside her. The same goes for a rider that covers its whole mount, such as a Small rider on a Medium mastiff, which moves the mount when you drag it and gets off with **Get off**. Any other carried token can be dragged on its own to take it off: drop the torch somewhere else and it has been thrown, or pull the grappled goblin away and it is free. A carried token dropped back on its holder takes a new seat there.

When the holder stands on the ground, a creature dragged off it walks from the ground beside it, as if it had stepped down first, so an independent mount's rider who slides off, or a passenger climbing out of a cart, is measured and priced from the ground rather than from the saddle. From there it walks on its own feet: it crosses the step under a mount that straddles two heights, but it can't step off a cliff at the mount's side or climb a ledge beyond it. Off a holder in the air, such as a flying mount, the walk starts from the seat.

A press in the middle of a holder always takes the holder, so a fighter loaded with a lamp, an owl and a chest still drags as one. To pick up one of the small things she carries, press it nearer her edge.

**Walls.** On a map where walls stop players' moves, a holder's drag looks for a way wide enough for every creature it drags beside it, so a fighter towing a goblin at her side takes the double door rather than the narrow one. Where there is no such way, the drag reads "No way through", the group stops where the holder, or a creature it drags, would meet a wall, and the note names the one that can't follow ("Goblin can't follow through there."). Riders and carried things need no room of their own, since they travel on the holder. Creatures dragged along that your players can't see follow the same walls on a player's move: one that would end up standing across a wall stops a step short instead.

**Narrow corridors.** A mount that [squeezes](#when-walls-stop-a-move) through a narrow corridor keeps its rider. Where the mount stops squeezed in the corridor, the rider sits on the squares or hexes it squeezes onto, the one nearest its seat, so the rider's torch and its sight are in the corridor with it, and **Get off** steps into the corridor beside the mount. Where the mount stands up to its full size again, the rider takes a seat of its own. If the mount only passed through the corridor, that is the seat the rider had. After a stop in the corridor, it is the seat of the mount's full size nearest where the rider sat, which for a Large mount's Medium rider is the mount's top-left square, or on a hex map the hex the mount counts its steps from. The same goes for a cart's passengers and anything else a holder carries. To bring a rider out exactly where you want her, drag the rider rather than the mount: the mount comes out where she lands on the square you drop her on. A player's drag never brings it out across the edge of a rise or a pit while it can stand clear of it, or where it would leave a goblin she drags in the rock beside the corridor's mouth. Your own drag checks neither, so there she lands on the square you drop her on.

- On a hex map the rider sits on the squeezed hexes all along the walk. On a square map it keeps its own seat while the mount only passes through, and moves onto the squeezed squares only where the mount's walk ends in the corridor.
- There, several passengers each take a square of their own, the nearest one left to them, while there are enough: four riders on an elephant squeezed into a corridor two squares wide keep four squares, wherever they sat, as it walks on and out. With more passengers than squares, the rest share the nearest.

**Single file.** On a square map, the creatures a holder drags fall in behind it when its walk ends squeezed in a corridor: the goblin your warhorse drags walks the warhorse's own path into a corridor one square wide and stops right behind it. With several dragged along, the one nearer the holder goes first, and each lines up behind the one before. Once they are lined up, drag the holder on along the corridor or out the far end and they follow.

- Only as many go as stay within 5 feet of whoever drags them. A warhorse dragging two goblins into a corridor one square wide has room for one: the second would end 10 feet back, so a player's drag stops before the corridor and names it. A goblin the first goblin drags can follow, since it stays in reach of the one dragging it.
- If one of them can't walk the holder's path, the drag stops before the corridor and names it, as it does for one out of reach.
- A creature your players can't see never stops the drag: one that can't stay in reach lets go where the line leaves it.
- The walking ruler lines them up as the drag does, so measured from the warhorse with the goblin in tow into a corridor one square wide, its leg takes the warhorse's own way in and counts the squeeze.
- On a hex map they line up the same way when each one your players can see is Medium or smaller: each walks onto the hex the holder sets out from, then follows the holder's own hexes one at a time, and stops on the last hex of that way clear of the holder and the ones ahead. So the goblin goes into a corridor one hex wide on the hex right behind the warhorse, follows it round a turn or along a row of hexes that zigzags, and when the warhorse backs up a hex, takes the hex the warhorse left. A larger one walks beside its holder, so it goes only where there is room for it.

![The Narrow way after two drags: the warhorse squeezed onto one square of the corridor one square wide, Thorn on it and the goblin it drags right behind it, and the elephant squeezed onto four squares of the wider corridor, Bree, Mara, Ivo and Wren each on a square of their own.](dm-guide/corridor-riders.webp)

**On a hex scene** riding, carrying and dragging work as they do on squares, counted in hexes. A rider sits on one of its mount's hexes, the one nearest where it stood, so a Large horse has three seats to choose from. Attach reaches 5 ft, which on hexes is the ring of hexes around the creature, and a move that takes a rider off its mount's hexes lets go. **Get off** sets the rider down on a free hex beside the mount, trying the ring of hexes nearest it first.

A teleport leaves a dragged creature behind, since nothing walks beside a creature that blinks across the room. Moving a token to another scene takes everything it carries along with it.

### Getting off and letting go

A carried token's action bar shows **Get off** for a creature, **Put down** for an object and **Let go** for a dragged creature. Get off puts the creature on a free spot beside its holder, and when there is none, the button is greyed out with "No room to get off." under it. Put down and Let go leave the token where it stands.

The holder's bar lists what it carries and drags, such as "Carrying Bree, Torch" and "Dragging Goblin 2", with **Let go** or **Put down** beside each one, and the carried token's bar names its holder as the Token panel does, such as "Riding Warhorse". A tap on a name there selects that token, which helps when a rider hides its mount or a familiar is too small to tap. A carried creature keeps **Attach** too, so a rider can still pick up a torch or drag a grappled foe, though its list offers only Carry and Drag. To switch mounts, get off first. Players can take back a mistaken Ride, Get off, Put down or Let go with **Undo move**, like any move.

### Mounted combat

The app follows the 2024 rules for mounted combat:

- **Getting on or off** a mount on the rider's turn costs half the rider's Speed, and players can mount only on their own turn. A rider who slides off by dragging pays the same as one who presses Get off.
- **A controlled mount takes its rider's Initiative.** When a creature mounts a controlled mount, the mount's Initiative changes to match the rider's, and its row moves to just after the rider's. From then on the mount moves and acts on its rider's turn: its moves count against its own Speed, the movement pill counts the mount's path, with the rider's own movement under it ("Mara: 5 ft, used 15 ft"), and the mount gets its Reaction back when its rider's turn starts.
- **Only a ride your players can see** moves the rows and shares the turn: one on the players' scene, with the rider and the mount both in their view, and the rider's row in their order. Anywhere else, such as on a scene you are still preparing, the order stays as it stands, and the mount keeps its own turn. This also applies when the rider's row belongs to its character rather than to a token.
- **A ride taken before the fight** moves no row: the mount keeps its own Initiative and place in the order, and still moves on its rider's turn, so a mount that rolled higher than its rider acts on its own turn and again on the rider's. When its row comes up, its **⋯** offers **End turn and move after Mara**, which puts it after its rider for the rest of the fight.
- **The mount's own row** stays in the tracker, dimmed, so effects that count its turns still tick there, but it has no movement of its own that round. If the mount had already taken its turn this round, the tracker passes over its row until the next round. When the mount's own row is the one acting as a rider mounts it, its row stays put, and its **⋯** offers **End turn and move after Mara**. This ends the turn in the original order, then moves the mount after its rider. Nobody between them loses a turn, and the mount's completed row is passed over for the rest of that round.
- **The tracker** says "Riding Warhorse 2" in the rider's row and "Controlled by Mara" in the mount's row, with the three actions a controlled mount may take: Dash, Disengage or Dodge.
- **An independent mount** keeps its own place in the order, and carries its rider along on its own turn.

![Mara's turn, after she mounted Warhorse 2 and rode it 30 ft east onto the rise: her row reads "Riding Warhorse 2", the horse's row sits just after hers at 18, "Controlled by Mara", and its pill reads "Moved 30 ft, 30 ft left" with "Mara: 5 ft, used 15 ft" under it.](dm-guide/mounted-turn.webp)

To play the turn in the picture, Mara presses **Attach** beside the warhorse and picks **Ride Warhorse 2** with **Controlled**, which costs half her 30 ft Speed. A drag of Mara then moves the horse at the horse's own 60 ft Speed, and her step into the saddle shows under the horse's pill. When you press **Next** at the end of Mara's turn, the horse's own row comes up dimmed, since its turn this round went to carrying her, so press **Next** again to move on.

If a rider, or the mount under it, is knocked Prone or Unconscious, you get a reminder that the rider may fall off, with the DC 10 Dexterity save and **Ask for the save** for a player's rider. The app never decides this for you, and nothing falls off by itself.

### Dragging and carrying creatures

Dragging or carrying a creature costs an extra foot for every foot moved, just as difficult terrain does, unless the creature is Tiny or at least two sizes smaller than the one hauling it. The drag's label says so, such as "+15 ft for dragging", and the cost adds to difficult terrain rather than replacing it, so hauling a goblin through rubble costs 3 feet for every foot.

### Secrets stay secret

A hidden token you attach stays hidden: the imp on the villain's shoulder, the assassin hiding in the cart. Your players never learn it's there, not from how the group moves, what a move costs, or why a move was refused. One thing does show, as it would at a real table: a torch held by an invisible creature floats along wherever the creature goes. A rider you hide never shares its mount's turn either, so the tracker gives nothing away.

A token carries at most 8 others, a chain of carried tokens is at most 3 deep, and a whole carried group, the top holder and everything under it, is at most 20 tokens.

## Traps

A trap is something you build on the map and keep hidden: a pressure plate in a corridor, a trip wire across a doorway, a door that shoots a needle when it opens. When a creature it is set for walks onto it, crosses it or opens its door, the trap goes off by itself, as the SRD's rules for traps describe, and the app tells you what happened so you can resolve it with your table.

### Building a trap

Pick the **Trap** tool (`X`). On a computer it sits among your setup tools, after Pin, and on a phone it is behind **Setup**.

The tool's options choose what your next trap starts from:

- **Start from** offers **Blank**, **Alarm** and the example traps of the SRD: Collapsing Roof, Falling Net, Fire-Casting Statue, Hidden Pit, Poisoned Darts, Poisoned Needle, Rolling Stone and Spiked Pit. **Alarm** does nothing your players can see. It only tells you when someone crosses it, which suits an Alarm spell or a creaking floorboard.
- **Party level** picks the SRD's column for an example trap (levels 1–4, 5–10, 11–16 or 17–20), which sets its save DC, its damage and the depth of its pit.
- **Zone** chooses the trap's shape: **Squares**, a **Trip wire** or a **Door**. An example trap picks its own, and you can change it.

Then draw it on the map. For squares, drag across them, or tap to place the trap at its own size: a Hidden Pit or Spiked Pit covers 2 by 2 squares from the one you tap, and Blank or Alarm a single square. For a trip wire, drag from one end to the other: the ends snap to square corners and the middles of square edges, and a wire is at most 20 squares long. For a door, tap the door. The new trap's pane opens at once, and its first line says where the trap started, such as "From Hidden Pit, levels 1–4".

On a hex scene the zone reads **Hexes** instead of Squares: drag across the hexes the trap covers, or tap to place it at its own size, so a Hidden Pit takes 2 by 2 hexes. A trip wire's ends snap to hex corners, and a door trap takes the hex on each side of its door. The trap goes off by the hexes a creature stands on as it walks, its pane and its hints count in hexes, and a pit opens there just as it does on squares.

An example trap is a good place to start even when you have something else in mind, since it comes with its checks, its save and its damage already filled in. For a pit just inside the crypt chamber's door, as in the picture below, pick **Hidden Pit** at your party's level and tap the first square inside the door. The pit covers the 2 by 2 squares anyone coming in must cross, and all that is left to change is the name and the line your players read, if you want them different.

### The trap pane

The pane holds everything about the trap, in sections that fold to one line each, so you can read the whole trap at a glance and open only what you want to change. Every change is saved as you make it. The pane makes room for the fight's alerts as [Alerts during a fight](#alerts-during-a-fight) describes, and a trap that goes off while the pane is open shows its toast just under the pane's header. On a small phone held sideways at a large interface size, where the pane wouldn't fit under the top bar, it covers the top bar until you close it.

1. **Name**: what your players see once they find it.
2. **Trigger**: a creature steps onto it, starts or ends its turn on it, or steps off it. A trap has to go off one way at least, so the last one stays ticked. **Add squares** grows a trap of squares with more rectangles. **Who** sets it off: **Party**, **Others** or **Any**, with a line underneath that says which creatures that means (the section's summary spells it out, such as "by party creatures"). The party is every creature a player owns and every character you've put [in the party](#a-character-nobody-plays-yet). **Small or larger only** lets the cat walk over the plate, and **Only creatures on the floor** leaves out fliers, burrowers and riders.
3. **Aftermath**: turn on **Arms again at the start of the next turn** for a trap that resets, or leave it off for one that goes off once. **Uses left** limits how many more times it can go off, and an empty box means no limit. Then whether it stops the creature where it goes off, and whether it marks itself found when the players see it go off. A trap of squares can also open a pit as deep as you choose.
4. **Targets**: the creature that set it off, everyone on the trap, everyone in squares you draw, or everyone in an area, which you place with the Area tool's shapes and save into the trap.
5. **Save and damage**: the group save's fields: a save and its DC, half or none on a pass, damage, and conditions on a fail with how long they last. If the damage dice don't read as a formula, a line under them says so and the trap keeps its last good dice.
6. **Message**: the line your players see when it goes off, such as "The floor gives way!", and a sound to go with it. A silent trap has no line.
7. **Map effects**: up to eight things it does to the map. Press **Add an effect**, then tap a door to close, open or lock it, a light to put it out or light it, or a hidden creature or stamp to reveal it. This is how a trap drops a portcullis or springs an ambush.
8. **Finding and disarming**: the checks that find it, such as "Wisdom (Perception) DC 15: the pressure plate", whether to hint when a creature's Passive Perception would notice it, and how it is disarmed.
9. **DM note**: anything you want in front of you when it goes off. If your co-DM writes in it while you do, the app keeps both notes, as [with any text two people change](#when-two-people-change-the-same-text).

![A Hidden Pit just inside the crypt chamber's door, hatched in red under its name, and its pane: "From Hidden Pit, levels 5–10", then its sections folded, each summed up in a line, such as Aftermath, "Goes off once, stops the creature, opens a 30 ft pit", and Targets, "The creature that set it off".](dm-guide/trap-pane.webp)

While the pane is open, the squares or the area the trap hits are drawn faintly on the map, so you can check that they cover what you meant. When a section asks for something on the map, such as **Add squares**, the squares a trap hits, or **Add an effect**, the pane steps aside and the Trap tool's options say what to tap. Drag across squares or tap one, or tap the door, light, creature or stamp, then press **Done**. Outside that, a tap on the map away from the open trap closes its pane.

At the foot of the pane, **Armed** and **Found** show the trap's state, and you can change either by hand. **Ask to search** and **Ask to disarm** send a roll request for the trap's checks to the creatures you have selected, or to the whole party. **Set it off** sets the trap off now, by the creatures you have selected or else by those standing on it, for when a character prods the plate with a pole. **Delete** asks for a second tap.

On your map, an armed trap is hatched in red with its name over it, a sprung one turns grey, a disarmed one keeps a grey dashed outline, and an eye marks one the players have found. Zoom far out, to where creatures' names disappear, and traps lose their names too, keeping only their icons, so a crowded map stays readable. Tap a trap with the Trap tool to open its pane again, or find it under **Traps** in the Outliner. A scene holds up to 50 traps.

> [!TIP]
> Build your traps on a scene the players aren't on yet, or while their screens are blacked out. Traps go off by themselves only on the players' scene, and never during a blackout.

### When a trap goes off

A trap goes off when a creature it is set for walks onto it or across its wire, lands on it from the height controls, a climb, a fall or a trapdoor (see [Falls](#falls)), opens its door, or starts or ends its turn on it. Each trap goes off at most once a move, at the point where the creature first reaches it, so a rogue who dashes across three plates sets off the nearest one first.

If the trap stops creatures, the creature stops where it set the trap off, and anything it carries stops with it. A creature that can't stand on that exact spot, such as a Large creature halfway onto a square, stops at the next spot along its walk where it can. If a trap stops a mount and the creatures it drags in single file, each creature stops just behind the one ahead of it rather than on top of it. A goblin behind a Large warhorse walks half a square off the grid, so it stops on the square beside its way, back toward where it set out. A pit decides where a creature stops a little differently, so that it can fall in (see [Pits](#pits)). When the player's screen didn't know the trap was there, they see the token settle back to that spot as the server answers.

**A squeezing walk.** On a square map, a trap reads a squeezing walk by the ground the creature's body truly covers. When a walk starts or ends squeezed, the squares it counts between its two ends are only those its space wholly covers. A Large warhorse that squeezes into a corridor 5 ft wide therefore sets off nothing past the corridor's walls, and no trapdoor beside it along the map's edge. On open ground it sets off nothing on a square it only half covers.

A walk that is full size at both ends counts its whole space all the way, even where it passes through a narrow space. A trap just past a corridor's south or east wall can then go off as the creature goes by. On a hex scene a walk counts the hexes it takes up at each step.

**Stops on ground the players can't see.** Where a creature can stand depends on the walls around it, and on ground the players haven't seen, a stop that read those walls would give them away. So that a creature never behaves differently there because of what is there, a stopping trap catches a creature as the table expects, one squeezing through a narrow corridor included, only where every player can see the ground right now or you have revealed it. For a Medium or smaller creature that means the squares its space covers where it would stop and at the last bend in its route, and the line between them. For a Large or larger creature it means the ground under its whole space where it would stop and under the line its walk took since the last bend, and a space that so much as touches dark ground counts as dark. Anywhere else, explored ground included, the trap stops a creature only at a spot its own walk proves it can stand on, without looking at the walls:

- A Medium or smaller creature stops where its move passes exactly through the middle of a square, or at a bend in its route. That covers every walk straight along a row, a column or a diagonal, and about a third of the walks at other angles.
- A Large or larger creature stops only at a bend in its route, and only where it stands lined up with the grid there, so one dragged into the dark can walk on over a trap that would have stopped it in the light.
- A creature squeezing through a narrow corridor can't stop partway along it, so a trap in the corridor stops it where it first stands at full size again, past the corridor, unless its walk ends inside.
- On hexes most creatures still stop, a hex or two past the trap.

So when Mara walks at a slant along the last column you revealed, a net there stops her, though her space brushes the dark column beside it, while a Large warhorse walking the same way walks on past it. On a scene where each player sees for themselves, ground that only some players' creatures can see counts as dark here too, since a stop has to come out the same for every player: when Thorn walks into a net in his own torchlight, where the other players see nothing, he stops only where he would in the dark, often a square or more past the net. When a stop matters, light or reveal the trap for everyone before anyone walks there, and a square around it for a Large or larger creature.

You get a toast, such as "Hidden Pit went off: Thorn.", and a card among your alerts that stays until you deal with it. The card says who set the trap off, who it hits, what it did ("Opened the pit.") and anything it could not do, with your note under them.

- **Save and damage** opens the group save on the creatures the trap hits, as they stood when it went off, already filled with its save, DC and damage. Ask for the saves or roll them as usual, then press **Apply**, which also settles the card. If everyone passes and the trap would change nothing, as when the whole party slips out from under a Falling Net, the button reads **Settle: it changes no one**, and pressing it clears the card all the same. A trap with conditions and no save shows **Apply** instead.
- **Dismiss** sets the card aside without applying anything, for when the dice or the story go another way.

**A creature that isn't here.** **Apply** settles the creatures the page reached, so each one takes its damage once and no more. Suppose a pit hits Thorn and Bree, and before you press **Apply** you move Bree to another scene. Your page holds only the scene you are looking at, so it lists Thorn alone, and **Apply** hurts him and leaves the card standing for Bree: "It hits Bree, not on this scene now." Bring Bree back to the trap's scene or one of its floors, and **Save and damage** on the card opens a page for her, whose **Apply** ends the card. If the table decides Bree escaped, **Dismiss** ends it whole.

- While every creature the card names is away, **Save and damage** is hidden, since its page would have no rows to show, and **Dismiss** stays.
- When the card names creatures in both places, it says so: "It hits Thorn. It also hits Bree, not on this scene now." A card that counts more creatures than it can name adds them, "It hits Thorn and 2 more." Bree's name comes with the card, so it holds after a reload and on each of your devices, and the line that says who set the trap off names a creature that is away in the same way.
- A creature you delete drops off the card the next time you press **Apply**, and the card goes once nobody it names is left. Until then the card names it as away, by the name your device read while it was here, or "a creature" after a reload, since the room no longer holds it. When only deleted creatures are left, **Dismiss** ends the card.
- A card waiting for Bree keeps one of the trap's 3 places and one of the room's 10 for waiting cards, as a card for a trap you haven't dealt with does. When later springings need the room, the oldest card makes way for them without a word, and Bree takes nothing from it, so settle a card you still mean to apply before the trap goes off again.
- A trap that went off out of sight, as in **When the players saw nothing** below, behaves the same once you press **Apply** for part of its creatures: its card stops saying "The trap is still armed for them." and drops **Do its effects** and **Mark sprung**, as it does after a whole **Apply**, and the trap's next private springing writes a card of its own.

![Thorn at the bottom of the Hidden Pit, 30 ft down, and the DM's card for it: "Hidden Pit went off", Thorn set it off, it hits Thorn, it opened the pit, the trap's note, and Save and damage and Dismiss.](dm-guide/trap-card.webp)

**When you're on another scene.** If you're preparing another scene when a trap goes off on the players' scene, the toast names the scene instead of the creatures, "Hidden Pit went off on Crypt.", and still plays the trap's sound. Press **Show** to go there. Once the scene opens, the toast comes again with the creatures' names and **Save and damage**, and the card waits among your alerts. On a scene with floors the toast names the floor: "Hidden Pit went off on Upper floor." from another floor of the scene you are on, or "Hidden Pit went off on Crypt · Upper floor." from another scene. The Passive Perception hint below works the same way.

Your players read the trap's line in their log, "Thorn: The floor gives way!", and Thorn's player also gets it as a toast, with the trap's sound. A request for a save names the trap only "Trap" until the players have found it, so the name in your notes never gives anything away.

A player can't take back a move with **Undo move** once a trap cut it short or changed something they can see: its line, its outline, a door, a creature it reveals, a pit, or a light within the party's sight. The trap happened, and stepping back would let them walk around it, so **Undo move** leaves their bar for that move, and an undo pressed before the server answered says to ask you. A silent trap nobody has found that stops a creature right where it was going shows nothing, and neither does one whose effects your players can't see, such as a light lit far from the party or a creature revealed under fog. Those moves can still be undone, and the trap's record stays with you. Your own **Undo** can still take the move back, trap and all, if you decide it shouldn't have happened.

**When the players saw nothing.** A creature your players can't see may wander onto a trap during a player's move, such as an invisible imp riding along with the party. The trap then stays armed for the players, since nothing happened that they could see, and your toast ends "The players saw nothing." Its card offers **Do its effects**, to let the trap go off for real, doors, lights, pit and line included, and **Mark sprung**, to count it as spent without showing anything. A hidden creature you move yourself sets a trap off at once, doors and all, but your players read no line.

### Found traps, searching and disarming

Once the players know about a trap, mark it **Found** in its pane, or from the hint's toast below. Unless you turned it off, a trap also marks itself found when the players see it go off. Your players then see the trap's name and its outline, hatched in a warning color, and "Disarmed" once you disarm it, but never whether it is still armed, its DC or what it does. Like yours, their map drops a trap's name when zoomed far out. When a player drags a token across a found trap that is not disarmed, the drag's label warns them: "Crosses Hidden Pit". Your own drags warn you about every armed trap.

To let the players look for traps, open the trap's pane and press **Ask to search**. It asks the selected creatures, or the party, for the trap's find check. **Ask to disarm** does the same with its disarm check. When they succeed, turn off **Armed**, and the trap is disarmed.

**The Passive Perception hint.** When a trap's hint is on, and a party creature ends a walk within 10 feet of it while nobody has found it, and its Passive Perception meets the trap's Perception DC, you get a toast: "Thorn's Passive Perception (16) would notice the pressure plate of Poisoned Darts (DC 15)." with **Mark found**. The app never marks the trap found by itself, so you decide whether to tell the player, and how. It hints once for each trap, until you change the trap's checks. The example traps that have a Perception check start with the hint on. When you add a Perception check yourself, tick **Hint when a creature's Passive Perception would notice it** under **Finding and disarming** as well.

### Pits

A trap of squares can open a pit, as the Hidden Pit and the Spiked Pit do. When it goes off, its squares sink to the pit's floor, and every creature standing on them falls with them, along with whatever it carries.

A creature falls in only when it stands wholly over the opening, so a pit that stops creatures holds a walker at the first spot along its walk where it fits inside the pit, rather than where it first touched the edge. A Large warhorse walking across a pit 10 feet on a side doesn't stop when its front half reaches the edge. It stops once it stands wholly over the opening, and falls to the bottom with its rider. A creature too big for the opening, such as a Huge giant at that same pit, or one whose walk only clips a corner or ends before it is wholly over, never stands wholly over it. It stops at the first spot where it can stand, and stays at the rim while the pit opens beside it.

That is on ground the players can see, or that you have revealed. In the dark, the stops in [When a trap goes off](#when-a-trap-goes-off) decide where a creature falls in. The same warhorse walks on over the open pit unless its walk bends or ends with it wholly over the opening. A creature squeezing through a corridor narrower than it is walks on over the open pit to where it stands at full size again, unless its move ends in the corridor with its squeezed shape wholly over the opening, and then it does fall in there. Where the party can see the ground, or you have revealed it, the pit catches a squeezing creature as it would any creature that fits.

A creature being dragged along stays on its own ground, and comes loose if its holder falls out of reach. The pit stays open: it is now ground like any you paint, so walking into and out of it follows the usual rules for heights and ledges. Arming the trap again doesn't close it, but your **Undo** of the move that opened it does. Once the pit is open, its pane reads "Opened" with the depth of its floor, and its depth can no longer be changed. A pit can drop to the floor below instead, as a trapdoor (see [Trapdoors](#trapdoors)).

# Deeper tools

This part covers the tools for a long campaign: the Outliner, the DM panel, join requests, characters' stat blocks, companions, pins, the table display, sound, the clock, Chat and the room's settings, and how Undo works across all of them. Read a section when you want what it offers, since none of it is needed for a first session.

## Outliner

The **Outliner** lists everything on the scene you are viewing, along with what the players get of each thing. It is the place to find one token in a crowd, check what is still hidden, and track down things you have lost. The `/` key opens it with the search ready to type in. Your players have an Outliner too, with only the creatures and objects they can see.

![The Outliner on the crypt: the search, the choices that show one group, the Creatures and objects group open with each creature's place and what players get of it, such as Out of the party's sight, and Map folded under it.](dm-guide/outliner.webp)

- Everything is sorted into groups that fold: **Creatures and objects**, **Map** (stamps, labels, pins and lights), **Areas**, **Drawings**, **Doors** (windows too) and **Traps**. On a scene with floors, **Other floors** comes last. The row at the top shows one group at a time.
- Each row says what the players get of it: **Hidden**, **Under fog**, **Out of the party's sight**, **DM only**, **Only Pat** (only that one player gets it, such as a pin linked to a page only Pat can read), **Secret door, hidden** or **Secret door, found**. A trap's row reads **Hidden** until the players have found it and **Found** after, with **Armed**, **Sprung** or **Disarmed** under its name. On a scene you are preparing, the rows read as they will once the players move there, so you can check a scene before anyone arrives.
- **Search the scene** filters the list as you type. Every word must match a row's name or the line under it, so `companion` finds every companion and `secret` finds secret doors. The marks themselves aren't searched, so pick a group in the row at the top and scan the marks to find, say, everything under fog.
- Tap a row to find it on the map, in the middle of the part no panel or token window covers. A token is selected, with its action bar open. A label, pin, stamp, light or trap opens in its tool. A drawing, door or window flashes so you can spot it, and a door's row also opens the door's pill.
- A creature's row names where it stands by column letter and row number, the way a spreadsheet does: **Monster, D5**. A creature that fills several squares reads its first and last cell, such as **D5 through E6**, and one off the ground adds **10 ft up**. A door's row says which cells it lies between, such as **Closed, between D7 and D8**. Searching `D5` finds whatever stands there, and the same letters and numbers are what a screen reader says for a creature's place.
- The list works from the keyboard as a tree. Tab goes into it, Up and Down move along the lines, Home and End jump to the first and last, Right and Left open and fold a group, and Enter picks the line. The arrow keys move along the list and never move a selected token.

**Other floors** lists the creatures and objects standing on the scene's other floors, one row each with its cell and that floor's name under it, lowest floor first. Search finds a row by its cell or its floor's name, and a creature you hid is marked **Hidden**. Press a row to show that floor, select the creature, and frame it, which is how you find who is in the cellar without leaving the floor you are on. The choice appears only on a scene with more than one floor.

![The Outliner on Upper floor with Other floors chosen: Goblin, Kobold, Lurker marked Hidden, and Thorn under Ground floor, and Rat under Attic.](dm-guide/floors-outliner-other.webp)

A companion whose character has no token on this scene reads **Away from Bree**, which is how you find companions left behind when the party moves on. A character on another floor of the same scene does not count as away. See [The party travels between scenes](#the-party-travels-between-scenes).

## DM panel

The **DM** panel holds the tools that act on your players' screens.

![The DM panel: Show a handout and Bring everyone here, then the switches Follow me and Black out players' screens, then Recent handouts with one handout and its Show button, and Preview, Player link and Table display folded.](dm-guide/dm-panel.webp)

- **Show a handout** opens a dialog that shows an image or a PDF as a popup, to **Everyone** or to **Chosen players**. Pick a picture from your room's library, which is there as you open it, press **Upload a file**, or press **From starter packs** to choose one of the pictures that come with the app (see [Starter art](#starter-art)). Give it a **Title** (a starter picture fills in its own name if you haven't typed one), then press **Show**. For a PDF, the app asks which pages to include (up to 100), and a PDF that waits on you stands in the DM panel too, if you close the dialog.
- **Bring everyone here**: moves every player's map to what you see right now, once.
- **Follow me**: the players' maps follow yours as you pan and zoom, until you turn it off. Press **Fit the map** and it fits on their screens too, each to its own size: on a foggy scene the ground they have uncovered and every creature they see, on any other the whole scene. A player who joins or reconnects meanwhile starts at the same place as the others, and one who pans away to look at something stays there until you next move your map. When you pick something from the tracker, the party bar, the Outliner or the search, or go through stairs to their other end, the players' maps go there with yours if everyone can see it. If someone can't, as with a hidden creature, hidden stairs or a trap nobody has found, only your own map goes, to another floor or scene too, and theirs give nothing away. **Show** on a trap's alert always moves your own map alone. From there a zoom zooms them in place, and they come along again once you drag the map, fit it or press **Bring everyone here**. On a touch screen, dragging with two fingers counts as well. When you turn the view around a token, their maps stay where they were and catch up with yours over your next few drags. A scene that has just opened works the same way: their maps start on the party, and your zoom zooms them there until you first drag yours. In a scene with nobody of the party in it yet, their maps and the table display go where you zoom. If you zoomed before you turned this on, they start there.
- **Black out players' screens**: players see only black and "The DM has paused the game." Use it for a break, or to set up a reveal out of sight. While it is on, your top bar reads "Players see black".
- **Showing now** lists the handouts that are up, with **Hide** to take one down for everyone, and **Recent handouts** lists the last five this device showed in this room, newest first, each with who it was for and **Show** to show it to them again. A row you press stays where it is, with **Hide** in the place of **Show**, until you open the panel again.
- **Preview**: **View as the party**, **View as the TV**, **View as a player** and **Party sight**, described just below.
- **Join requests**: shows at the top of the panel while someone is asking to join, and stays open while they wait. The requests you answer stay there too, with what became of them, until you next open the panel. See [Letting players in by request](#letting-players-in-by-request).
- **Player link**: **Show the player link** shows the link and its QR code, for players at the table to scan.
- **Table display**: see [The table display](#the-table-display).

Follow me and Bring everyone here move the players only while you are looking at the players' scene, and the panel tells you when you aren't. When you turn Follow me on, a message tells you whether their maps follow yours now or what they are waiting for, such as the end of a blackout.

What you use during play stands open. **Preview**, **Player link** and **Table display**, which you set up once, fold and start folded, and a folded one still tells you what matters about it, such as "2 displays". Tap a section's name to open or fold it, and your device remembers.

### The DM menu

The **DM** chip in the top bar opens a menu of what you reach for during play, on a computer and a phone alike, and the side panel keeps whatever tab it was on.

- **This device**: **Volume**, once the speaker has left a crowded bar. It leads the menu, after the blackout's items while one is on, and opens the same controls as the speaker.
- **Handouts**: **Hide** for each handout showing, then **Show** for the last three handouts this device showed, each with its audience ("to Pat"), and **Show a handout…**, which opens the same dialog as the DM panel's button. A handout shown again goes to the players it went to the first time, less anyone who has left the room, and never to more.
- **Players' screens**: **Black out players' screens**, **Follow me**, and **Bring everyone here**, or **Move players here** while you look at a scene the players are not on. If fog is off on that scene, or no one in the party there can see, the item asks first and offers **Move players anyway**.
- **Map phase** and **Preview** hold the scene's phases, and **View as the party**, **View as the TV** and **View as** each player. **Time** and **Now playing** join the menu once their chips have left a crowded bar.

When the screens are dark, the **Players see black** chip opens its own menu. **End the blackout** lifts it. While you look at another scene, **Show players** and the scene's name moves the players there and lifts the blackout in one step, which is the reveal you built the scene for. If the move is refused, or a co-DM moves the players or changes the fog on that map as you press, the blackout stays on and the menu says why, so no one sees a map that you haven't checked. A player's chip opens a short menu of their own with their characters' sheets, **Find my token** and the X-card, and **Volume** too once their speaker has left the bar.

### The X-card

The X-card lets anyone at the table say, without a word of explanation, that something should stop or be left out. **X-card** sits at the top of the **Menu** panel for you and for every player, and a player also has it in the menu their own chip opens, with a line under it that says what it is for. Tapping it opens a small card in its place, and only a tap on the card's large X sends it, so a stray tap never does.

Once it is sent, every device in the room shows the same card, the sender's included: "Someone used the X-card. Edit out what just happened, with no questions asked." The sender's menu closes, so their screen looks like everyone else's, and a table display shows the card too. The app saves nothing about the tap, not even in the log, so nobody at the table, you included, can tell who sent it. Nothing covers the card: a handout you show while it is up waits until the card is dismissed, and one you show while a player has the X open to press waits until they press it or leave it. A player behind the pause screen still has the X-card and sees the card as everyone does.

![A player's phone after someone sent the X-card: the card slides up from the bottom with the large X, "Someone used the X-card. Edit out what just happened, with no questions asked." and Dismiss.](dm-guide/x-card.webp)

Your card has two buttons more. **Pause the game** blacks out the players' screens (see [The DM menu](#the-dm-menu)), and **Stop the sound**, while anything plays, stops the music, the background sounds and every effect, however short, since it is a safety stop.

![The DM's card on a computer: the same words with Dismiss and Pause the game. Stop the sound shows only while sound plays.](dm-guide/x-card-dm.webp)

A tap within 10 seconds of a card joins that card instead of showing another, and each device can send the X-card up to 6 times an hour. The X-card is John Stavropoulos's safety tool, credited on the About page.

### View as the party or the TV

You can check a scene before anyone has joined. In the DM panel's **Preview**, **View as the party** opens the room as every player sees it, and **View as the TV** opens the page a TV at the table shows. Both are in the DM menu as well, and the search finds them by name. They show the scene the players are on. If you are preparing another one, Preview tells you which scene you are about to see.

**View as the party** is the page of a player who has no character of their own: the map in the party's shared sight, with the tokens, turn order, handouts and panels that everyone gets. A character in the party counts before a player plays it, so you can put Thorn in the dark hall with a torch and see how far the light reaches. A creature you hid or left in the fog isn't there. If you can see it here, so can your players. Where the scene's **Sight** is **Per player**, each player also sees through their own creatures, and this view leaves that out. It has no log either. Your players do read chat, rolls and HP changes, so in those places a line sends you to **View as a player**, which shows what one of them reads.

**View as the TV** frames the same scene for the screen you are on, at the text size of a new TV. Tap the map or press a key to open the TV's menu, where you can switch between Top-down and Isometric, and choose whether whose turn it is and the date show. These choices last until you leave and change nothing on the real TV.

The line at the top reads "Viewing as the party on Crypt of Bones", with the name of the scene, and **Exit** beside it. While the players' screens are black the line says so and leaves the name out, so you can share your screen without giving away the scene you have lined up. Nothing you do in either view reaches the players, a TV or the Log. **Exit** or Escape brings you back to the button you pressed, and so does Back on a phone.

### View as a player

**View as a player** shows you the scene exactly as one player sees it, fog, party vision and their own map included, and nothing they can't see. Use it to check whether the fog really hides the vault, whether Mara's torch reaches the goblin, or what Ben can see of a scene where each player sees for themselves. It is drawn on your own device and isn't a mirror of their phone: the preview keeps its own framing of the map and its own panels, so it shows what they can see, not where they are looking right now. It always shows the players' scene, whichever scene you are on, so you can check on the table while you prepare the next map.

There are two ways in. The quickest is a creature the player owns: their character, a creature you lent them, or their companion. Tap it and open the three dots in its action bar's header, which hold **View as** and the player's name, such as **View as Pat** (on a phone, expand the bar to find them). When several players own the creature, the line reads **View as a player** and opens a short list of them to choose from. In the Token panel's **Owners** group, each player has the same icon of a person beside their name, so you can see what any player can see of this creature, owner or not. Monsters and NPCs that no player owns don't have the line, and your players never see any of it.

![Thorn's action bar in the crypt with the three dots in its header open: Details, and View as Pat under it.](dm-guide/token-view-as.webp)

The other way is the DM panel's **Preview**, for a player who has no token on the scene. Once someone has joined, pick them under **View as a player** and press **View as** and their name.

While you look, a line at the top reads "Viewing as Ana. Nothing here is saved. Whispers between players are not shown." The whispers stay out so that you can look in without reading the notes players pass each other. Until their view arrives, the preview says it is loading. If it can't load, it says so, and **Try again** asks for their view once more. If one of the panels in there can't load, its **Reload** first saves any change of your own that is still on its way, and the page comes back in your DM view, so don't press it while your players can see this screen. **Exit**, or Escape, brings you back to the button you pressed.

**Party sight**, under View as a player in the DM panel, works on your own map instead. On a scene with party vision it shades what the party can't see, so you keep working with everything in view and still know what lies in the dark for them.

## Letting players in by request

A room can let people ask to join, and you let each one in or turn them away. Most tables never need it, since everyone with the player link walks straight in, but it helps when a friend turns up without the link, a player on a new phone can't find the password, or you would rather decide for yourself who joins.

### Choosing how new players join

Open the **Menu**, choose **Members**, and look for **Joining** near the top. It has three choices:

- **With the password** is how every room starts. The password and the player link let new devices in, and nobody can ask.
- **With the password, or by asking** keeps the password and the link working, and adds a way in for anyone who doesn't have them. On the join page, under the usual password card, a card titled **No password?** offers **Ask to join**.
- **Only by asking** makes every new device ask. The password and the player link no longer let anyone new in, and the player link now opens the join page, where the newcomer asks. Devices that are already in stay in, and a player you kick stays out, which makes this the mode to pick when you want a kick to stick without changing the password. To kick someone, open **Members**, press **Manage** on their row, then **Kick**.

A kicked player keeps their characters for when they come back. **Remove**, beside **Kick**, takes them off the list for good. A character whose last player you remove stays [in the party](#a-character-nobody-plays-yet), so nobody loses Thorn or his lines in the log. Every player then sees through his eyes, on a **Per player** scene too, and ground shown that way stays on their maps. If you don't want that, hide his token first, or untick **In the party** on his page afterwards.

The choice takes effect at once on every DM device. Switching back to With the password ends any request that is still waiting, and the newcomer's page tells them that requests are off and shows the password card instead.

### What the newcomer sees

A newcomer who asks types a name, picks a color and presses **Ask to join**. Their page then says **Waiting for the DM**, with a spinner that reads "You asked to join as Rowan.", and stays there until you answer. They can lock the phone, reload the page or open the link in another tab, and the request keeps its place for 10 minutes. If nobody answers in that time, the page says so and offers to ask again. Until you answer, they learn nothing about the room: not who is playing, which colors are taken, or even whether you are online.

![The ask card on a phone: the room's name and ID at the top, then Ask to join with its help line, Your name filled in with Quinn, the ten colors with purple picked, and the Ask to join and Back buttons.](dm-guide/ask-to-join.webp)

### Answering a request

When someone asks, every DM device shows a toast such as "Quinn asks to join." with a **Review** button, and the DM tab (on a phone, the Panels button) shows a count. Review opens the DM panel, where a **Join requests** section sits at the top while anyone is waiting, and until you next open the panel after your last answer. If you weren't in the room when they asked, a toast tells you who is waiting as soon as you open it.

![The Join requests section at the top of the DM panel on a computer: Quinn with a purple dot and "Asked just now", Let in as set to Someone new, and the Let in and Turn away buttons.](dm-guide/join-requests.webp)

Each request shows the name and color the newcomer chose and how long ago they asked. Under it are your choices:

- **Let in** adds them to the room. By default they come in as **Someone new**, a new player with the name and color they typed, and everyone's log reads "Quinn joins the room." as it does for any other join.
- **Let in as** is there for a player you already know who is on a new phone. Pick their name instead of Someone new, and the device carries on as that player. Because this hands over that player's characters, tokens and whispers, the panel spells it out ("Their device becomes Pat, with Pat's characters, tokens and whispers. Pick Pat only if you know it is them.") and says whether Pat is online right now. If the newcomer typed a name that matches a player's, the panel mentions it, but it never picks the player for you, because anyone can type any name. Players who were ever DMs aren't offered.
- **Turn away** says no. The newcomer's page tells them, and that device can't ask your room again for 15 minutes.
- **Turn away all** appears when two or more are waiting. It turns away only the requests you can see when you press it, so someone who asks a moment later is never turned away unseen. There is no Let in all on purpose: one careless tap should never let a crowd in.

A request you answer keeps its place in the section, and its row says what happened, such as "Quinn is in." or "Turned away." Nobody else's **Let in** moves up under your finger. The answered rows go the next time you open the DM panel.

While a Let in runs, the request stays in the section with its buttons switched off, on your device and on every other DM device, so two DMs never answer the same person. If it takes longer than usual, the row says "Still letting Quinn in…" and finishes on its own. If it can't happen, the row says why on every DM device, for example that the room already holds its 50 members, and the request goes on waiting so you can answer it again. Once a co-DM's answer is done, the request leaves your list.

You can also ignore a request entirely: it ends by itself after 10 minutes, and the newcomer can't tell whether anyone saw it.

### Limits, and when asking stops working

Asking has limits so that a stranger who knows your room's ID can't flood you with requests. At most 8 requests wait at once from one address and 50 in a room, and one address can ask 30 times an hour in your room (asks you let in don't count). After 20 asks in an hour, every newcomer has to pass a human check, if the server owner turned it on, and your devices stop toasting each request and tell you so once.

If asking ever stops working for your table, switch Joining to **With the password, or by asking** and share the player link. A room you bring in from a backup file starts With the password, as a new room does, because the file doesn't carry the Joining setting.

## Turn alerts

A turn can pass while a player is looking at something else. The app's own "Your turn" pill, buzz and chime work only while its page is open, so a player whose phone is locked, or showing another app, hears nothing, and the table waits. Turn alerts close that gap. When the turn passes to a creature a player plays, their phone shows a notification, even with the screen locked. These are notifications on the player's phone, not the cards that ask for your answers during a fight (see [Alerts during a fight](#alerts-during-a-fight)).

Turn alerts are optional for every player and off until that player turns them on. They also need your server's owner to have switched them on, which [Turn alerts in the self-hosting guide](self-hosting.md#turn-alerts) covers. To see whether yours has, open **This device** yourself: the switch **Alert me on my turn** is there only when the server sends them. The desktop app never does, since a phone's browser offers no notifications over a plain network address (see [Hosting from your computer](#hosting-from-your-computer)). As the DM you get no alerts, and the switch's help says so in your own room.

![A player's phone with This device open: under Turn sound, the switch Alert me on my turn turned on, with its help line and the line "On for every room you play in on this device."](dm-guide/turn-alerts.webp)

**Turning them on.** Each player does this once, on the phone or computer they play on. They open **Menu**, then **This device**, and press **Alert me on my turn**, which sits under **Turn sound**. The browser asks whether RaccoonVTT may show notifications, and once the player agrees, the line under the switch reads "On for every room you play in on this device." The switch covers every room the player is in. If the browser says no, the line under the switch says why and what to change, such as allowing notifications for the site in the browser's settings. A private window can't show alerts at all.

**What arrives.** The notification is titled "Your turn" and carries the room's name under it, such as "Curse of Strahd". It holds nothing else from the room: no creature, no round and no map, so a glance at a phone lying on the table gives away nothing about the game. The browser's push service, which Google, Mozilla, Apple or Microsoft runs, learns roughly when a player's turns come but never what is in the room.

**When it arrives.** The turn must pass to a creature the player plays: their character, a companion, or a creature you lent them. The alert waits 5 seconds first. If the player has the room open and in front of them in that time, on this phone or on another device, they already see their turn, and no device of theirs is alerted. So a player who is watching the table is never buzzed, and one who looked away is. The alert comes only for turns the player's own Initiative strip would call "Your turn". A creature you hid from the players never alerts them, nor does any turn during a blackout, nor a creature on a scene the party isn't on.

Suppose Bree's owl acts right after Bree, and both are Pat's. Pat gets the alert for Bree. A second alert for the room within 15 seconds is dropped, so the owl's turn doesn't buzz the phone twice in a row. Outside that window, a newer alert replaces the older one on the lock screen and buzzes again.

The server never holds an alert back for later, since a late "Your turn" does more harm than none. One it can't send within about half a minute after the wait, or whose turn has already moved on, is dropped. A phone gets at most 40 alerts an hour from any one room, and a room sends at most 300 an hour across all its players' devices, so a player in an unusually long, fast fight may get no alerts for a while, until the hour's count falls again.

Tapping the notification brings the phone's page of the room forward, or opens the room if no page is open. It never takes over a window that shows another room or a table display. The notification goes away by itself when the player opens the room, and also when the turn leaves them while the room is still running in the background.

**On an iPhone or iPad,** only the app added to the Home Screen gets alerts, and only on iOS 16.4 or later. In Safari the switch stays off and the line under it explains why. Tell players with iPhones before the first session: tap Share, then **Add to Home Screen**, and open RaccoonVTT from the new icon. The Home Screen app keeps its own sign-in, so the player joins the room there again with the player link, picks themselves under **Who are you?** to carry on as the same player, and then turns the switch on. The phone's Focus modes and its notification settings for RaccoonVTT still apply, as they do for any app. On Android, the browser alerts from a tab, installed or not. On a computer, alerts come while the browser is running.

**Turning them off.** The switch stops alerts in every room. **Leave room** in the Menu and **Forget** on Home stop them for that room alone, and opening the room again with the switch on starts them again. If the phone is offline when a player leaves, Home says "Turn alerts for that room haven't stopped yet. RaccoonVTT keeps trying while it's open and stops them as soon as it can." The app finishes the job on its own.

## Room limits

Each player has limits of their own on what they add, so that one player can't fill the room for everyone else. On each map a player can have 33 tokens of their characters and companions and 20 areas on creatures, and on each floor 40 other areas and 400 drawings and kept rulers. In a fight they can have 40 rows of their own. The limits count only a player's own things that they can see, never creatures you lend them, and your own limits leave out whatever theirs hold, so their things never use up your room.

**When a player reaches a limit.** They see which one and what to do, such as "Not saved. You can have 400 drawings of your own here. Remove one first.", and the fix is in their hands: they remove something of their own, or press **Clear mine** in the Draw tool's options to clear their drawings on that floor. You don't need to step in. A player who is over a limit because you gave them more companions keeps everything they have, and only their next add of that kind is refused. A player can't add a creature of theirs to the fight while you keep it hidden, and reads "Not saved. The DM adds a hidden creature to the fight.", so add it yourself.

**Your own things have a limit too.** Everything in the room counts as yours except what your players' own limits hold, which is their tokens, areas, drawings, rows and asks, and their companions' stat blocks. Their characters, chat and rolls do count as yours. Yours can take up to 8 MiB of the room and 3 MiB of each scene. When they reach that, your new things, your edits that add, and an Undo or Redo of yours that brings something back are refused with "Not saved. The room is full. Delete scenes you are done with, Per player ones first, or journal pages and drawings you no longer need." or "Not saved. This scene is full. Delete drawings, walls or creatures you no longer need from it.", while your moves, turns, HP, conditions, rolls and chat carry on, and so does hiding, showing and locking. Make room as below.

**The room keeps room for your players.** Your own new things and edits stop before theirs do, with "Not saved. The room is full: it keeps the rest for what the players add. Delete scenes you are done with, Per player ones first, or journal pages and drawings you no longer need.", so the scenes, creatures and notes you add while you prepare never use up your players' room to draw or place an area at the table. How much the room keeps depends on your table. It holds 1 MiB for your players' own play, and room for what the creatures, characters, shared log and roll requests each player gets count toward their limit. With **Who can move any token** set to **No one**, or to **Chosen players** with nobody chosen yet, and **Players can apply damage and healing** off, that is 2.75 MiB in all for 5 to 9 members, you included, and it grows by 0.25 MiB for every four or five members more, up to 5.25 MiB at 50. With either of those on, it is 3.25 MiB for 7 to 11 members, and up to 5.5 MiB from 48. A player's own rolls, asks and rulers come out of their own share, so each keeps more than 0.75 MiB of the room less what those take. Turning either setting on keeps more, as does choosing the first player under **Chosen players**, so in a room already at your limit the change is refused with the same words until you make room. A player who joins can also leave you past your limit, which stops only your own adds. Your adds are counted as if six players had joined, as theirs are, so a room you build while two players have joined keeps their maps' room for them when four more join. Undo and Redo only put back what the room held before, so yours go past the kept room to your players' limit, though your own 8 MiB and 3 MiB still hold them, and **Undo setup** can still bring back a scene you deleted. Make room as below.

**When the room fills up.** A room holds up to 11 MiB, and each scene 6 MiB, of everyone's things together. As a room nears that, new things and edits that add stop first, and a player reads "Not saved. The room is full. Delete a drawing or area of yours you no longer need, or ask the DM to delete scenes they are done with." or "Not saved. This scene is full. Delete a drawing or area of yours you no longer need, or ask the DM to clear some of the scene.", while moves, turns, HP, conditions, rolls and chat carry on, so a fight in progress isn't cut short. Hiding, showing and locking carry on too, with their Undo and Redo, and so does revealing or hiding a name, so even in a full room the bandits you hid along the road still leap out when you show them. A fight sets nothing aside when it starts: starting one meets the limit as any other add does. The walks of the turn under way always count as one fixed share of about 0.3 MiB, in a fight or out of one, and the turns **Previous** steps back through count toward neither limit. Should a room's saved size ever pass 17 MiB, each save first lets go of the room's copy of its oldest log lines that only you see, which the log keeps all the same, and then of the oldest turns **Previous** can step back to, until the room fits. When you or a player see that, make room: delete the scenes you have finished with, those on **Per player** sight above all, and the stat blocks, journal pages and drawings nobody needs. Deleting always works, even in a full room, and you can delete the map the players are on after a question (see [Scenes](#scenes)). If a room is ever over the line, as a large backup can bring it in, your devices say so when they open it: "This room is over its size limit by 2 MiB. New things and edits that add to it are refused until that much is freed."

**When the room's storage is full.** Each room stores up to 1,024 MB of images, videos and sound, with its saved changes, unless the server sets another limit. A room at that limit still takes deletions, but any other change is refused: you read "Not saved. The room is at its storage limit. Free some space in the Library, then try again.", and a player reads "Not saved. The room is at its storage limit. Ask the DM to free some space." Delete the maps, videos and sounds you no longer need from the **Library**, and once the room is back under its limit it takes changes again.

## Characters and their stat blocks

The **Characters** panel lists every character in the room, the party's and the ones you [keep to yourself](#a-character-you-keep-to-yourself). Your players' panels list only the party. A character belongs to the room rather than to one map, so its HP and conditions follow its tokens to every scene. A monster token is different: each one is its own copy.

- **New character…** takes a name, size, level (which you can leave empty), max HP, AC, Speed, Initiative bonus, Passive Perception, and who plays it (**Players**). While "Players can create their own characters" is on, each player can also make up to 3 of their own.
- A new character's page has **First steps** right under its HP: its classes, its stat block, its attacks and its class resources, in the order where each one helps the next. The classes set the level that the stat block starts from, and a weapon takes its attack bonus from the scores in the stat block, so **Attacks** waits until those are in. Each button opens the sheet where you fill that step in, and you can skip any your table does not use. Once the classes, the stat block and one attack are there, the list leaves the page. If the character's numbers live on a sheet elsewhere, give it the link under **Stats** and only its classes are left to add.
- To put a character on the scene you are viewing, open it, press **Place a token**, and tap the map, or press Enter once the [marker](#monsters) stands where you want them. If the character is one of the party and the players haven't reached the floor on your screen, the tool's options warn you before you place it: "Players haven't reached Attic. Placing Thorn here opens it to them."
- A character is one of the party when a player plays it, or when you turn on **In the party** (see [A character nobody plays yet](#a-character-nobody-plays-yet)), which leaves the character yours to run. Any other is one you keep, such as a spy or a villain with a page of its own, and your players meet only the tokens you place of it (see [A character you keep to yourself](#a-character-you-keep-to-yourself)).
- A character counts as one of the party before anyone plays it if you turn on **In the party** (see [A character nobody plays yet](#a-character-nobody-plays-yet)).
- Tap a character to open its page, which reads like the Token panel: the picture, name, level and size, the quick numbers and **Place a token**, then the HP with its entry and spell slots, then a new character's **First steps**, then the stat block, its conditions, then **Uses and rest**, **Companions**, **Notes**, **Image**, **Stats** and **Players**. **Uses and rest** stands open, and so does **Companions** once the character has one. The others are folded until you need them. Your device remembers which ones you open and close. To rename the character, change **Character name** in **Stats**: if it is one of the party, its tokens on the scene you are viewing take the new name too, except one you gave a name of its own, such as a disguise. The tokens of a character you [keep to yourself](#a-character-you-keep-to-yourself) keep their own names. At the foot of the page, **Delete**, at the right, deletes the character with its tokens, its companions and its place in a fight. It asks first and says what will go. A player can delete a character only they play, even in the middle of a fight, and their delete can't be undone, so the page warns them first and your log says who deleted what. A character they share with another player stays yours to delete. The chevron before the character's name at the top of the panel (**Back to Characters**) returns to the list. A player who plays a single character goes straight to its page, until they go back to the list, which then stays until they leave the room or reload the page.

![Thorn's page in the Characters panel, scrolled to his stat block, with his HP and its entry still at the top: the six ability boxes, Strength and Constitution, his proficient saves, outlined, then his skills and his weapons.](dm-guide/pc-stats.webp)

**Stat blocks.** A character can have a stat block of its own: its level, ability scores, save and skill proficiencies, spellcasting, defenses, and its weapons, spells and other rolls, with riders such as Sneak Attack. As in a monster's, an outlined ability box is a saving throw the character is proficient in. A stat block feeds the rest of the app: the Dice panel offers its rolls, **Roll attacks** and **Roll spells**, over its lists of weapons and spells, open the panel right at them, its ability boxes roll right on its page (see [Rolling from a stat block](#rolling-from-a-stat-block)), roll requests know its bonuses, and the group save knows its resistances and Evasion. Only you and the character's own players see the block, never other players or the table display, and only you and they get **Add a stat block**, **Edit**, **Take a shape** and **End the shape**. Folded, the **Stat block** row says what it holds, such as "Level 5, PB +3", or "Wild Shape: Brown Bear" while the character is in a shape.

To fill one in, press **Add a stat block** on the character's page or in its token's panel, then choose where it comes from under **Fill from**:

- **Paste text**: a stat block copied as text, read on your device. Set the level first.
- **D&D Beyond**: a public character's share link or number (press **Get it**), or its JSON pasted in (**Paste its JSON instead**). It reads numbers, proficiencies, weapons, spells and class resources, but never their descriptions. **Jack of All Trades** comes in from D&D Beyond once the bard has reached the feature, and adds half the Proficiency Bonus to skills the character has no proficiency in, Passive Perception included but never Initiative. Other half proficiencies, such as the Champion's Remarkable Athlete, are not read.

**Import review** then lists anything to double-check, what comes in (class resources included, such as "Adds Rage: 3 uses, one back on a Short Rest, all on a Long Rest"), and anything else to set (level, AC, max HP, Speed, senses, sheet link, name), where the AC line reminds you that it was worked out from the armor. When the stat block already holds values of its own, **Overwritten changes** lists each one the import would replace, with **Keep mine** beside it for any you want to keep. **Use it** fills in the editor, and **Save** keeps the result. The D&D Beyond import is best effort, since D&D Beyond can change its format at any time.

When the character changes in D&D Beyond later, such as at a level-up, use [Re-sync from D&D Beyond](#re-sync-from-dd-beyond), which shows what changed on each side before anything comes in.

**Take a shape** turns a character into an SRD creature. A druid's player can set **Druid level** in the picker, beside **Beasts only**, to see only the forms that level allows: nothing above CR 1/4 at levels 2 and 3, CR 1/2 from 4, CR 1 from 8, and no creature with a Fly Speed before 8. The list then runs from the highest CR down. **Any** removes the Druid level filter, which is what Polymorph wants. **Wild Shape** keeps the druid's Intelligence, Wisdom, Charisma and proficiencies, while **Polymorph or another shape** takes all of the creature's numbers. Either way, the token takes the creature's AC, Speeds and attacks, the HP stay the character's own, and the app offers the Temporary HP the 2024 rules give. **End the shape** turns the character back.

**Known forms.** A druid knows four Beast forms for Wild Shape at level 2, six at level 4 and eight at level 8. In **Take a shape**, the druid's player presses **Choose known forms** and taps each form the druid knows, with the search, **Beasts only** and **Druid level** to narrow the list. From then on those forms sit at the top of the picker, where one tap takes the form as Wild Shape, and **Change** beside them picks them again. **Take a shape** stands at the end of the stat block, beside **Edit**. In Wild Shape it stands first, with how many forms the druid knows under it, so she can change to another known form, or change what she knows, without leaving her shape. In Polymorph or another shape it waits until you **End the shape**.

With a **Druid level** picked, the app counts the forms against what that level knows and marks any form above its CR limit or with a Fly Speed too soon, but it never stops one: the rules let you allow other Beasts, so the call is yours. It doesn't track the one form a druid may swap after a Long Rest either. Each device remembers the **Druid level** its player last picked for the character, **Any** included. Until a level is picked on a device, a druid with known forms starts at the character's level, so a player who uses Polymorph picks **Any** once, and the device keeps it. Wild Shape's Temporary HP follow the picked level, which matters for a druid who has taken levels in another class.

![Take a shape for Wren, a level 5 druid, opened from her stat block: her six known forms first, with "6 of 6 at Druid level 5" and Change, then Beasts only and Druid level 5, which allows up to CR 1/2 and no Fly Speed.](dm-guide/known-forms.webp)

### A character nobody plays yet

You often build the characters before the players have joined, and sometimes you run one for the group yourself. **In the party** tells the app to treat such a character as one of the group. Players and the table display always see its token, they share its sight and the light it carries, and its turn shows in their Initiative order from the start of the fight. That also makes it a good way to check a dark scene on your own: put Thorn on the map with a torch, and the TV shows the room as the party will find it.

A character you make with **New character…** starts in the party. Untick **In the party** there for one you'd rather [keep to yourself](#a-character-you-keep-to-yourself), such as a villain you built as a character. A character from a room you made before the app had this switch starts out of the party, so turn it on for the ones you want in.

You can change your mind in three places while no player plays the character:

- **Its page**, in the **Players** group.
- **Its token's panel**, in the **Sight** section.
- **Sight sources**, in the scene's **Fog and vision** settings. Below the party's creatures, it names each character standing on the scene that shares no sight yet. Press **Add to the party** beside the name. The row then says "In the party now", and the character joins the list above the next time you open the panel. Players know the character by name from then on. Where its token goes by another name, the switch and the row say so first: "Players then know Harbor master as Korvath the Spy."

Read the line beside the switch before you turn it on, because some of what it does stays done. Ground the character shows the players stays on their map, even after you take the character out of the party. If its token stands on a floor the players haven't reached, that floor opens to them, and the switch warns you: "Players haven't reached Attic. Thorn stands there, so this opens it to them." **Hide from players** closes a floor you opened by mistake, once nobody in the party stands on it.

The character is still yours to run. Putting it in the party tells everyone its real name and picture, whatever its token is called. Players see it as they see each other's characters, so its sheet, notes and secret rolls stay with you, and **Ask the party…** leaves it out, since there is no player to ask. When a player takes the character over, tick their name under **Players** and the switch goes away, because a character someone plays is always in the party.

Companions don't join with their character. A prepared wizard's owl is still one of your creatures: players see it only where they can see, its turn stays secret until it comes, a trap set to **Others** goes off for it, and the TV doesn't keep it in view. If the party should see through the owl's eyes, turn on **Shares sight with the party** in its own token's panel. That shows them the owl and what it sees, and leaves the rest as it was.

### A character you keep to yourself

A character you keep out of the party is yours alone. Players don't find it in The party, in search or in their log. Put a token of it on the map, and they see a creature like any other: the name, picture and HP you set on that token, for as long as they can see it. Korvath the Spy can have a page full of secrets while the table only ever meets the Harbor master.

To set him up, untick **In the party** as you make him. Then press **Place a token** and tap the map. A new token carries the character's name and picture until you change them, so it goes down hidden: **Hidden from players** is on in the tool's options. If you turn it off, they warn you: "Players will see this name and picture." Under **Token settings**, type "Harbor master" as his token's **Name**, and give it another picture if his own would give him away. Then press **Hidden** in its action bar to show it. The token starts as an NPC with its HP in words, and **Players see HP as** offers more or less. From then on his page and his token each keep their own name and picture: a change to one leaves the other as it is, and a line under the field says so.

At the table he then behaves as a goblin does:

- His lines in your players' Logs come and go with him. A hit while he stands behind a closed door is a line only you read, and the lines from before are back when the door opens. Your own log calls him the Harbor master too, so you read what the table hears.
- He dies at 0 HP while "Monsters die at 0 HP" is on.
- Two tokens of one character share its HP and conditions, so a hit on one shows on both. Give a body double a stat block of its own.
- Lend a player only his token, under **Owners** in its panel, and that player alone sees that it is Korvath the Spy. Everyone else still meets the Harbor master.

When the secret is out, tick **In the party**, which first tells you "Players then know Harbor master as Korvath the Spy.", or tick a player under **Players** to hand him over. Everyone knows him by his own name from then on, and the lines from before keep calling him the Harbor master.

A DM who played a character before they became a DM still owns it, so it stays the party's. The character's **Players** list shows their name, marked "(DM)". Untick it to keep the character to yourself.

### A party member in disguise

When Thorn pulls up his hood, turn on **Hide the name from players** on his token, or place a second token that has it on. That token reads as a stranger to everyone but Thorn's player, and Thorn keeps his place in The party, in the log and on the TV under his own name.

The app never says that the two are the same, but some signs still point at him:

- His HP and conditions leave the party's list while the stranger stands on the players' scene, and come back once you hide it or it leaves the scene.
- The stranger always shows, even in the dark. It shares its sight, opens the floor it stands on, and at 0 HP it goes down and makes death saves.
- With **Monsters use Initiative scores** on, a hero in disguise waits for its player's roll, so roll or type a number before the order shows.
- His player's name stands on the hits and rolls they enter. A roll from Thorn's page says Thorn, so have them roll from the token.
- An effect that counts his turns follows him from one token to the other.
- He shares his HP and his sight with any other token of his: when the stranger goes down, that token stops lending its sight, and once he is dead the fight passes over his row while "Skip defeated creatures" is on. Take his own token off the map while the stranger is on it, or give the stranger a character of its own.

If the table must not guess, use a separate token with its own stat block instead.

### Class resources and rests

Rage, Channel Divinity, Lay on Hands, Bardic Inspiration: the features a character counts out over a session are its **class resources**. They live under **Uses and rest**, on the character's page and in the Token panels of its tokens.

To add them, press **Add a class resource** under **Uses**. **By class** lists a class's resources at the class level you pick, with their counts filled in from the SRD 5.2.1, such as "Rage: 3 uses. One back on a Short Rest, all on a Long Rest." for a level 5 barbarian. A subclass's resources start unticked, and where a count depends on a modifier the stat block doesn't give, the sheet asks for it. **Your own** adds anything else, such as Superiority Dice or a feat's uses. Give it a name, a count and the rest that brings it back, or tick **Spend an amount** for a pool of points.

Each resource then shows its name with its count: for Rage's 3, three pips at the right end of the line, one filled for each use left, and for a count of more than 6 or a pool of points, words at the same place, such as "25 of 25". Under it come **Use**, **Restore** (which gives one back) and **Edit** (a pencil), to change or remove it. A pool such as Lay on Hands has **Use…** and **Restore…**, which ask how many points. When the character's level goes up, a question over the line of **Uses and rest** asks for each class whether to update its counts, and waits there even while that part is shut ("Your level went up. Update Barbarian resources?"), and once the character has classes (below), it asks when that class's own level rises: "Your Barbarian level is now 6. Update Barbarian resources?" Class resources also show in the **Uses** of the character's action bar and tracker row, and on its turn card, so a player can spend Rage without leaving the fight (see [Uses and Legendary Actions](#uses-and-legendary-actions)). Only you and the character's players see them.

![Thorn's page, a level 5 fighter, after one Second Wind: Uses lists Second Wind 2 of 3 and Action Surge 1 of 1, each with Use, Restore and its pencil, then Add your classes and Add a class resource.](dm-guide/class-resources.webp)

A character from D&D Beyond doesn't need its resources typed in at all. The D&D Beyond import and [Re-sync from D&D Beyond](#re-sync-from-dd-beyond) bring in the limited uses of its classes, species and feats, each with its count, the rest that brings it back, and the uses already spent there. Magic items' charges and spells stay out.

**Classes, spell slots and Hit Point Dice.** Give a character its classes and the app counts its spell slots and Hit Point Dice for you. At the foot of **Uses**, press **Add your classes** (or the pencil beside "Classes: Wizard 5, Cleric 1" once it has some), then pick a class and its level. **Add a class** adds a row for each one the character multiclasses into. The sheet shows what the classes give before you save, such as "Spell slots: 4, 3, 3. Hit Point Dice: 1 d8 and 5 d6.", and saving sets the character's level to their sum, and asks first if that lowers it. A class from outside the SRD, such as an Artificer, goes in as an **Other class** with its Hit Point Die: it counts toward the level and the dice, but never spell slots. For an Eldritch Knight or an Arcane Trickster, tick **Its subclass casts spells** on the Fighter or Rogue row. Those slots come from the 2024 Player's Handbook's one-third caster table, which isn't in the SRD, so the app says so beside the tick. A character brought in from D&D Beyond gets its classes from there.

With classes, each spell slot level gets a row under the class resources, such as "Level 3 spell slots" with its pips, and Pact Magic one more. Tap **Use** when a spell is cast, and **Restore** to give one back, which is also how Arcane Recovery or Font of Magic gets its slot back once its own row is spent. Your own taps are steps for the top bar's **Undo**, while a player who tapped by mistake gives the slot back with **Restore**. The quickest way to spend one is the button beside the HP at the top of the character's page or its Token panel: **Slots 4, 2** opens a list of the levels, and a tap on **Level 1, 4 left** spends one. On the turn card and in the action bar's **Uses** on a phone held upright, the slots fold into one **Spell slots** row so the card stays short: **Use a slot…** opens a button for each level. When a player asks you for saves from a spell, their Dice panel offers to spend the slot it was cast at ("Cast at level 3." with **Use a level 3 spell slot**), so the slot and the spell never drift apart. A slot is never spent on its own: a free spell roll in the Dice panel spends nothing.

![Bree's turn card on a phone held upright: the folded Spell slots row with "Left by level: 4, 3", and Use a slot… open with "Level 1, 4 left" and "Level 2, 3 left".](dm-guide/spell-slots-turn.webp)

**Rests.** **Uses and rest** ends with **Short Rest** and **Long Rest**. A Short Rest asks for the HP the player rolled on their Hit Point Dice. For a character with classes it rolls them instead: the card has a row for each die size, and each tap on **Roll d10 + 2** rolls one die with the character's Constitution modifier and heals by it at once, so a player can stop when they're back on their feet. A player who rolls real dice at the table taps **Type a roll…** and types the total, and that spends a die too. The dice add the Constitution modifier the Dice panel rolls with, so for a character with no stat block the card asks for it in a **Constitution modifier** field, which the device keeps. A rolled die is no step for **Undo**: take its heal back from its line in the log, and give the die back with **Restore**. The count shows under the rest choice, "Hit Point Dice: 3 of 5 d10".

A Long Rest restores all HP, ends Temporary HP, removes one Exhaustion level and resets Legendary Resistance. Each rest also gives back the class resources and abilities that come back on it: a Short Rest brings back one use of Rage, say, and every Pact Magic slot, and a Long Rest all of them, with every spell slot and Hit Point Die. Once you pick a rest, it tells you what it will give back before you finish it ("A Long Rest also restores Rage, 3 spell slots and 2 Hit Point Dice."). **Long Rest for the party**, at the foot of the **Characters** list, rests the whole party at once: the characters your players play, and the ones you put in the party yourself (see [A character nobody plays yet](#a-character-nobody-plays-yet)). It gives back every class resource, spell slot and Hit Point Die too. A villain you keep out of the party doesn't rest. Your players read on their own screens that the party finished its rest. While the room has a clock, it can also move the clock on 8 hours (see [Time and the calendar](#time-and-the-calendar)). Only you and the character's players see its classes, slots and dice.

When you finish one creature's rest, a message says what it came to, such as "Morgan finished a Short Rest and is at 20/24 HP, up from 15." The 15 is what Morgan had when the rest was chosen, before any of the dice.

Rolling Initiative interrupts a rest, so while a fight runs your players can't rest or spend Hit Point Dice. Their **Rest** section says so, and works again as soon as the fight ends. You can still rest any creature from its page or its token, which covers the character asleep at the inn while the others fight in the cellar.

![Bree's Short Rest card on a phone held upright: her typed Constitution modifier of 1, then the d8 and d6 Hit Point Dice rows, each with Roll, Type a roll… and Restore, and under the d6 row the result of one roll and the HP it gave back.](dm-guide/short-rest-dice.webp)

### Re-sync from D&D Beyond

Characters level up between sessions, and players keep their sheets in D&D Beyond up to date. **Re-sync from D&D Beyond** brings those changes into the app without throwing away the changes you or the player made here. It sits beside **Edit** once a character has a stat block and a D&D Beyond link, with the date of the last sync under it, and both you and the character's players can use it. As with the first import, the character must be public in D&D Beyond, or you can paste its JSON when the app asks for it.

The app remembers what the last sync brought in, so it can tell a change made in D&D Beyond from one made here. Press **Re-sync from D&D Beyond**, and the app shows **Re-sync review**:

- **Changes from D&D Beyond** lists what changed only in D&D Beyond, such as a higher Wisdom or a new spell. These come in.
- **Other fields** lists the level, the classes, max HP, AC, Speed and senses, ticked, as they are on an import, and the name, unticked. Untick any line you want to leave as it is. The max HP line also says how many HP the character keeps.
- **Kept changes** lists what was changed here since the last sync, such as a druid who casts with Charisma rather than Wisdom, or a weapon the player renamed. Each one stays as it is, with what D&D Beyond says beside it, unless you tick the box beside it, such as **Overwrite with Wisdom**, or tick **Overwrite all**. A change made in both places is marked **Also changed in D&D Beyond**, so you can choose between the two. A roll the player deleted stays deleted, with **Add it back** if they want it again.

![Re-sync review for Wren after a level-up in D&D Beyond: Wisdom 18, a stronger Shillelagh and Moonbeam come in, Level 6, Max HP 45 and Classes: Druid 6 are ticked under Other fields while the name is not, and her Charisma spellcasting and AC 15, changed here, are kept unless a box is ticked.](dm-guide/resync.webp)

Class resources come in the same way, each on a line of its own, such as "Updates Rage: 3 uses, becomes 4" after a level-up. One changed here is kept, with a box to overwrite it, like any other change. Spending them, though, is play rather than the sheet. If a player spent a use here that D&D Beyond still shows as unspent, the review lists it unticked under **Other fields**, such as "Rage 3 of 4 left, becomes 4 of 4", so a re-sync never hands back a use spent in a fight. Tick it to take D&D Beyond's count.

![Re-sync review for Kael, a barbarian who spent a Rage here and then reached level 6 in D&D Beyond: "Updates Rage: 3 uses, becomes 4" comes in, and under Other fields, Level 6, Max HP 78 and Barbarian 6 are ticked while "Rage 3 of 4 left, becomes 4 of 4" is not, so the Rage spent here stays spent.](dm-guide/ddb-resources.webp)

Press **Apply** to make the changes. The app tells you how many came in and how many of your changes stayed, and **Undo the re-sync** takes it all back, the exact HP included, until you close the dialog. For you, a re-sync is also a step in **Setup history**, and so is that Undo. If you press **Undo setup** after the dialog's own Undo, it puts the sync back again, which the top bar's **Undo** never does. See [Undo, Redo and Setup history](#undo-redo-and-setup-history).

A few cases work differently:

- A character imported before re-sync existed has no record of its last sync, so the app can't tell whose change is whose. Most of what differs is then listed under **Unmatched values**, and stays as it is unless you take it. Two things don't wait for you, though: the level, max HP, AC, Speed and senses come in ticked under **Other fields**, as they do on an import, and the rolls that came from the earlier import follow D&D Beyond, so they update or go with the sheet, even where someone changed them here. So before the first re-sync of such a character, read both lists, and untick any Other fields line you want kept.
- If D&D Beyond sends a character with something missing, the review says what it could not read, and those parts stay as they are.
- While the character is in Wild Shape or another shape, its AC and Speed are left out of the comparison, so re-sync again after the shape ends to update them.
- You can re-sync a character while its player has the stat block open. When they press **Save**, the sheet keeps what both of you brought in, and the next re-sync still knows which values came from D&D Beyond.
- A re-sync can change the maximum HP, but it never brings a character back from death or knocks one out, and it never changes the character's size.

## Companions

A companion is a token that belongs to a character: a familiar, a summoned spirit, an animal companion, or an effect with no HP such as Spiritual Weapon. Whoever plays the character controls the companion too, moving it and changing its HP and conditions.

**Adding one.** On a character's page in **Characters**, press **Add a companion** and fill in:

- A **Name**, and what **It is**: **A creature** or **An effect**.
- An optional stat block, from **Choose a stat block**: an SRD creature such as an owl or a wolf, one of the character's own saved blocks, or one you paste. A stat block fills in the numbers it knows ("From the block: Speed 5 ft, Fly 60 ft. Darkvision 120 ft."), and the picture too if you haven't chosen one: an SRD creature's default icon, or a saved block's own picture when it has one.
- Its **Turn** (see below), **Size**, **HP** and **AC**.

**Add and place** puts the companion next to the character's token. When the character has more than one token on the scene, it goes beside the one you have selected, or else the topmost one. Players add their own companions the same way. The form's chevron at the top (**Back to Ivo**, named for the character) or **Cancel** at its foot returns to the character's page, and asks first if you typed anything. To turn a token that is already on the map into a companion, use **Make a companion** in its **Token settings**.

![Add a companion for Ivo, a page of its own with Back to Ivo at the top: Hoot, a creature with the SRD Owl's stat block, taking its own turn, with its size, HP and AC filled in from the block, and the Fireball's area from the fight still drawn on the map behind it.](dm-guide/companion.webp)

**Stat blocks (N)**, on the character's page, opens a page of its own that keeps the character's own companion stat blocks, pasted or typed, up to 100 of them. That way a creature summoned again starts from the same block. An SRD creature doesn't need keeping, since you can pick it again.

**Its turn** decides where the companion acts in a fight:

- **On Bree's turn, listed under Bree**: it acts on its character's turn and is listed under that character's row in the order, with its own Reaction and Ready. This is the default for a creature.
- **On Bree's turn, not listed**: it acts on its character's turn and stays out of the order entirely. This is the default for an effect.
- **Its own turn**: it gets a row of its own, with its own Initiative. If you add it during a fight its character is in, it joins straight away, with its Initiative still to roll. Otherwise its player adds it with **Add Hoot** under **Your creatures**, or you add it with **Add creatures**. **Everyone here** also includes it when you start a fight.

Other players see a companion's token and name, and see its HP as far as "Players see the party's HP" allows. A creature companion lends the party its sight, but an effect doesn't. A companion stays on its scene when the party moves on (see [the travel scenario](#the-party-travels-between-scenes)).

## Ping, Look here and pins

**Ping** (`P`): tap a spot to ping it, with a sound and your color, so everyone looks where you mean. Drag instead for a laser stroke that fades away on its own. With the Select tool, holding a finger still on empty map pings that spot too.

**Look here** is for when pointing isn't enough. Turn it on in the Ping tool's options, and every tap you make also moves every player's view to that spot. They can still pan away afterward. Look here turns itself off when you reload the page.

**Pins** (`M`, behind **Setup** on a phone) mark places on the map. Tap the map to place a pin, and its pane opens. There you set a **Pin label**, a **Linked page** from the Journal, a **Pin color** and **DM only**, and the pane tells you who will see the pin. New pins start DM only, so you can mark your secrets freely. Players see a pin only on their own scene, only where it is out of the fog, and only if they can read its linked page. From the Journal side, a page's **Pin to the map** places a pin linked to that page. With the Select tool, tapping a pin opens its page.

![A new pin in the crypt's hidden room, its pane open with the label, No page, DM only, and "Who will see it: Only the DM".](dm-guide/pin.webp)

## The table display

If your group plays around a table, a TV can show the players' view of the map, with nothing else on screen. Set it up in the **Table display** section of the **DM** panel:

- **Add a TV** shows a code (such as `K7QH 2MXA 4F`), a link and a QR code. The code works once, for 10 minutes. On the TV's browser, open the Home page, choose **Set up this screen** under **Table display (TV)**, and enter the code.
- **Open on this device** opens the display in a new window instead, for a laptop wired to the TV.

![Add a TV in the DM panel: the code to type on the TV and how long it lasts, beside the map.](dm-guide/table-display.webp)

The display shows the players' scene the way the players see it: fog, party vision, tokens, shared areas, drawings, pings and rulers, and handouts shown to everyone. On a scene where each player sees for themselves, it shows only what is seen by creatures that share sight with the party and by characters in the party that nobody plays yet (see [Sight for each player](#sight-for-each-player)). Panels, chat and the Initiative strip stay off it. In a fight the top of the screen says the round and whose turn it is, so everyone at the table can see who is up. A tap or any key opens the display's menu, where **Show whose turn it is** turns that off and **Show the date and time**, which starts off, adds a pill such as "Day 4, 6:00 AM, Dawn" under it. The display remembers what you pick, and the date shows only while you share the clock with players and no blackout is on.

The words on the TV start at a size that goes by the height of its screen, and **Text size** in the same menu changes the names on the map, the turn and the handouts together. If the names crowd each other on a busy map, pick a smaller one.

A handout you show stays on the TV until you close it, or until somebody presses **Close** under the picture. A stray tap or a key on the remote leaves it up. With a remote, the first press of any button moves to **Close** and OK then presses it. Under a handout of several pages the arrows turn the pages instead, and OK moves to **Next page**, or to **Close** on the last one. From **Next page**, the right arrow goes on to **Close**.

To have the display show what your own screen shows, turn on **Show my view on the table display** in the DM panel, then tap the display and pick **Follow the DM**. The display's menu also has its own **View**, so the TV can show the map in Isometric while your screen stays Top-down, or the other way round (see [The isometric view](#the-isometric-view)). On the display, tap the screen and use **Volume** to set how loud the room's sound is on that TV. **Off** keeps the last level, so the next level you pick returns the sound. A room can have up to 4 displays.

## Hosting from your computer

If your group plays around one table, or in one house, you can run RaccoonVTT on your own computer with the desktop app and skip the server. Everyone joins in their own browser over your Wi-Fi, and your rooms, images and backups stay on your computer. A group that plays from different homes needs a hosted server instead, because the desktop app is not meant to be reached over the internet (see [self-hosting](self-hosting.md)).

Opening the app shows a small window and opens your own browser at `http://localhost:3170`. That browser is where you run the game, as on any server. The window is where you run the app.

![The desktop app's window: Running, the address players open with its QR code and the Players on this network can join switch on, the Open RaccoonVTT button, and the first rooms on this computer.](dm-guide/desktop-window.webp)

**Getting players in.** The window's **Players join at** card shows the address and its QR code. A player scans the code with their phone's camera, or types the address (something like `http://10.0.0.20:3170`), and lands on Home. From there they join as on any server, with the room's link or with its ID and password, or by asking you to let them in (see [Letting players in by request](#letting-players-in-by-request)). The card also counts the other devices connected, leaving out your own tabs on this computer. Links and QR codes inside a room, such as the player link and invites, carry the same address, and they follow it if your network gives the computer a new one.

Phones may show "Not secure" beside the address, because the connection is plain HTTP, and a player who has turned on their browser's strictest setting gets a warning page they can click through. The connection is not encrypted, so someone on your network who can watch its traffic can read a room's password or take over a session. Play on a network you trust, and pick a long room password. The [guarantees](self-hosting.md#what-the-desktop-app-guarantees) say exactly what is and is not protected.

![Home on a phone at the computer's network address: Join a room, Table display (TV), then a New rooms card saying new rooms are made on the computer running RaccoonVTT, then DM sign-in.](dm-guide/local-join-only.webp)

A device on the network can join and play but cannot make or import a room. Only the computer running RaccoonVTT can, so a guest on your Wi-Fi can't fill your disk with rooms. If you open the network address in a browser on the host computer itself, Home says so and offers **Open it**, which goes to the page where you make rooms.

![Home opened on the host computer by its network address: the New rooms card says this is the computer running RaccoonVTT, with an Open it button.](dm-guide/local-host-page.webp)

**The switch.** **Players on this network can join** is on at first. Turn it off on any network you don't trust, such as a hotel's or a school's, and only this computer can open RaccoonVTT until you turn it back on. Phones reconnect within a few seconds of the switch turning on. On Windows, a network that Windows calls public, or a work network, never lets players in. The window says so and, for a public network, tells you where to set the network profile to Private if you trust it.

**Your DM link.** Open it only on this computer when you can. Over the network it travels unencrypted, and whoever captures it gets full control of the room, deleting it included. The browser on your computer talks to RaccoonVTT over `localhost`, which never leaves the machine. If you need the DM link on a tablet, that tablet is on the same open connection as your players.

**Keeping the computer awake.** While any device is connected, RaccoonVTT keeps the computer from sleeping, and the window says so. Closing a laptop's lid still puts it to sleep and drops every player, so leave the lid open. A table display (see [The table display](#the-table-display)) can't keep its screen on at the network address, so turn off the TV's own sleep timer.

**When a phone can't connect.** Open **Not working?** in the window. The usual causes are a phone on another network, since guest Wi-Fi often keeps devices apart, and a VPN on the computer that blocks players, which you can turn off or let reach the local network. The fold also lists any other addresses the computer answers at. On Linux with a firewall running, it gives the command that opens the port, and on Windows it says when the Firewall rule is missing and a reinstall adds it.

**Quitting.** Closing the window on Windows or macOS keeps RaccoonVTT running in the notification area or the menu bar, so the game goes on, and the first close says so once. On Linux, closing minimizes the window. **Quit** in the window, or in the tray menu, stops everything cleanly. While other devices are connected it asks first, since quitting ends the game for them.

**Backups and a bad night.** RaccoonVTT backs up your rooms and images every 24 hours it runs, before every update, and when you press **Back up now**. The window's **Backups** card lists them, and **Restore** puts one back, with every room as it was then. Anything changed since is lost, and players are disconnected while it restores, so do it between sessions. Pick the last backup from before the mistake, not the newest one. The date the list shows is when the backup started. The [self-hosting guide](self-hosting.md#desktop-backups) says what is kept and how long.

**A new DM link.** If you cleared your browser or lost a DM link, **Rooms on this computer** lists every room with **New DM link**. It asks first, because every device signed in as DM in that room is signed out, co-DMs become players, and unused DM invites stop working. The new link opens in your browser.

## Music and sound

The **Sound** panel, under **Run the table**, plays music, background sounds and effects for the whole room: a tavern's chatter under the talk, rain on the windows during the night watch, a fanfare as the king enters. The row at its top picks its view: **Now playing**, where you run what plays, and **Library**, where you choose and arrange your music. Every device that plays it starts within a second or two of the others, or a little later on a slow connection, then plays straight through, so a phone on a weak signal never stutters to keep up. When you pause and play again, every device starts again from where you resumed. Your own files need the server's switch, which whoever runs your server turns on. Until then Sound says so, and the five built-in effects still work, since each device makes them itself.

**Three kinds of sound.** **Music** plays one playlist or one track at a time, with repeat, shuffle and a crossfade between tracks. **Background** sounds loop under it, up to four at once, each at its own volume: wind, a crowd, a fire. **Effects** play once with a tap: thunder, a door slamming, a dragon's roar. Each kind has its own Add button: **Add background sounds…** and **Add effects…** sit in their sections of Now playing, and **Add music…** sits at the foot of **Library**. **Edit**, on Background or Effects, turns their buttons into rows that open each sound's page, where you rename it, change what it is used as or delete it.

Pick up to 20 files at a time, and your browser reads each one, evens out how loud it is, and turns it into an MP3 for the room, so a quiet recording and a loud one play at about the same level. Each file shows its progress, and you can cancel any of them. If a file can't be added, its row says why. Music runs 30 seconds to 15 minutes, a background sound 2 seconds to 15 minutes, and an effect 30 seconds at most.

Two kinds of file are read a piece at a time, so any length works on any device: constant bitrate MP3s of 64 to 192 kbps at 44.1 or 48 kHz, and plain WAVs at those same rates. Every other file has to be decoded all at once, and a phone or tablet only has memory for about three minutes of it. So a long file of another kind, such as a 320 kbps, variable bitrate or 32 kHz MP3, may be too big to add from a phone. Add it from a computer instead, which has room for about 16 minutes.

![The Sound panel on a computer while a playlist and two background sounds play: the Now playing and Library row, then the track with its place in the playlist, the seek bar, the transport, Crossfade and Stop the music, Stop all sound under them, Up next folded with the next track, and the effects.](dm-guide/sound-panel.webp)

### The Sound panel

**Now playing** is the player: the music's name, where it stands in its playlist, such as "Tavern night · 3 of 12", and a seek bar, then **Shuffle**, **Previous**, **Pause** (it turns into **Play** while the music is paused), **Skip** and **Repeat**, then **Crossfade** and **Stop the music**. **Stop all sound**, under them, silences everything, effects included. It shows for music (playing or paused), background sounds and effects of 10 seconds or more, so firing a quick sting never makes the rows jump under your thumb, while the X-card's **Stop the sound** covers every effect, however short. Pause sits near the top so that on a phone's half-height sheet it stays in view without scrolling. When nothing plays, the player says "No music is playing. Pick a playlist or a track in Library.", and its **Library** is a link that takes you to Library with the cursor in the search. A line under the player tells you when this device plays no sound: when the device is muted it says so beside **Unmute**, and when the page is waiting for a tap it asks for one.

Drag the seek bar to jump within the track, which happens when you let go, or focus it and use the arrow keys, which move it a second at a time and jump once you stop pressing. **Previous** starts the track over once a few seconds have played, so press it again to go back to the track before. **Shuffle** mixes the order around the track that's playing, which keeps its place. Under Repeat off only the tracks still to come are mixed, so nothing you have already heard comes back, and turning Shuffle off puts the playlist's order back. **Repeat** steps through Repeat all, Repeat one and Repeat off. **Crossfade** sets how long one track blends into the next. When a track will play again, the next line says "Next: this track again", and on the last track of a playlist set to Repeat off it says "Last track". Music moves on by itself: the server starts each next track on time for everyone, even when your device is asleep. When no player or DM device has been in the room for 15 minutes, its sound stops, and a table display alone does not keep it going.

Under the player come **Up next** (see [Up next](#up-next)), then your effects, so a thunderclap is one tap from the music's controls. **Table sound** follows them: it holds the volumes for the whole table, one for the music, one for each background sound with its own Stop, and one for effects, then the scene's own sound, the switch that lets players see what's playing, and **Only DM devices play**. Then come the background sounds, **On this device** and the storage line. **On this device** holds the same volume controls as the speaker on the top bar. The panel's **Guide** link, at its foot, serves both views.

Opening Sound always starts on Now playing at its top, with the search empty. While it stays open, the view and your search stay put, even after you open a track's page and come back, or resize the window across 900 px, where the panel changes place.

Music fades in over two seconds when it starts, resumes or jumps to another track, and fades out over two seconds when you pause or stop it. The last track with Repeat off fades out over its final two seconds. Between tracks, the playlist's **Crossfade** blends them over the time you picked, or, when it is off, plays the next straight away with no fade. Background sounds fade in and out over two seconds in the same way. Effects play exactly as recorded.

Changes to your library, playlists and scenes' sounds are in **Setup history**. Changes to what is playing right now, such as a new order in Up next or a jump within a track, are not: like Pause and Skip, they are part of running the game. If a change of use won't undo because the sound is playing, stop it, then press Undo again.

**A scene's own sound.** A scene's sound belongs to the scene, so it lives in the scene's settings in Scenes, in the **Scene sound** group. When the mood fits a place, tap **Use what's playing**, either there or in **Table sound**, where a line names what the scene you are looking at keeps, such as "The Gilded Boar's sound: Tavern night." The scene keeps the music and background sounds as they are now, volumes included. For music it keeps the playlist itself, or the one track that's playing, so changes you made to the order in Up next stay with tonight's music and are not saved into the scene. With nothing playing, the button is off and the line says "Play something first." **Use silence** keeps silence instead, and **Clear** forgets it, and both live in the Scene sound group, with **Play it**, which plays the scene's sound without a move. From then on, **Move players here** in the Scenes panel plays that scene's sound as the party arrives, and a playlist that is already playing carries on. When your co-DM has moved the party there a moment before you, your press changes nothing, and the music they picked since plays on. A track they pick just after your own move plays on too.

**What your players hear and see.** Each player's phone asks once, the first time there is something to hear, whether to play the room's sound. If everyone sits at one table and you play the sound from a speaker of your own, turn on **Only DM devices play** under Table sound. Players' phones and the table display then play nothing and never ask. To play it from the table display instead, leave it off and have each player answer **Stay muted**. Every device has its own volume, players' phones included. The speaker on the top bar opens the **Volume** slider, whose speaker icon mutes, then **Music**, **Background** and **Effects** levels for that device alone (Music and Background only while your server offers sound files), then the **Turn sound** and **Ping sound** switches, which play even while the device is muted. Press `U` to mute or unmute. A phone's lock screen and a headset's buttons show RaccoonVTT and the room's name, never a track, and their pause mutes that device alone. Players never see your library, your playlists or what comes next. A player's Sound panel is listed while something plays that they hear, and one they have open stays until they close it. It shows what plays as a card. With **Players see what is playing** on, the card names the music and the background sounds playing now, and otherwise it only says "Music is playing". During a blackout players and the table display hear nothing, while your own device plays on.

![The speaker beside the Now playing chip, pressed: its controls open under it with Volume at 100% and its speaker icon, which mutes, then Music, Background and Effects at 80%, a help line, and the Turn sound and Ping sound switches.](dm-guide/volume.webp)

One thing to watch: if a laptop shows the table display in a window (**Open on this device**) and sends its sound to the TV, through an HDMI cable for one, your players hear your device's sound from the TV during a blackout too. A laptop playing on its own speakers is heard only at your seat.

If the table needs a moment, the X-card's card gives you **Stop the sound** beside Pause the game.

To keep a backup small, untick **Include sounds** under **Room settings**, **Backup**. The room comes back without your music, background sounds and effects, and the built-in effects still play.

### Now playing in the top bar

While music or a background sound plays, your top bar shows the **Now playing** chip: **Pause** or **Play** beside the track's name, or "2 background sounds". Press the name to open the player under the chip. It holds the next track, the music's volume, each background sound with its own **Stop**, **Stop all sound**, **Crossfade** and **Open Sound**, which takes you to the Sound panel. On a narrower window the player opens as a card, and on a phone as a sheet over the panel you already have open. The chip is yours alone: players never see it. When the bar fills, it shrinks to its icon and then moves into the DM menu, which keeps a **Now playing** item that opens the same player.

### Library

**Library**, the panel's second view, holds all your music. Type in **Search music** to narrow it down by name, whatever the case or accents, and use the sort button to list your tracks by name, longest first or shortest first. Your device remembers the sort you chose. The search row stays at the top of the panel while the lists scroll, so a long library can be searched from anywhere in it. Your **Playlists** come first, with **New playlist** beside their heading, then all your **Tracks**.

Each row has a **Play** button that starts it straight away: Play on a playlist starts it from the top, and Play on a track plays that track alone. Each row's **More** button holds the rest. **Play next** and **Add to queue** put it into the music that is playing now (see [Up next](#up-next)). **Add to playlist…** adds a track to one of your playlists, **Edit playlist** opens a playlist in the maker, and **Rename or delete…** opens a track's page, where you can rename it, change what it is used as, listen to it on your own device, or delete it. **Back to Sound** on a track's page returns you to Library with your search still in place. A track that is waiting in the queue can be deleted, and it leaves the queue. The track that's playing can't be, and neither can the next one once it is about to start: skip the first, or take the second out of Up next, then delete it. **Add music…** and the storage line sit at the foot of Library.

![The Library view of the Sound panel: the search and the sort, three playlists with Tavern night playing, and the first tracks.](dm-guide/sound-library.webp)

You can pause from Library too. The Play button beside the track that's playing, and beside the playlist that's playing, turns into **Pause** as soon as you press it. Press Pause, and the music pauses for everyone as it does from Now playing. The button then shows Play again, which picks the music up where it stopped rather than starting the track over. Play on any other row starts that playlist or track instead.

### Up next

**Up next** is a fold under the player. It starts folded, with the next track beside its name, such as "Next: The bard's lament", so you always know what is coming without opening it. Tap it to open the list, and your device remembers. Open, it shows what plays after the current track, in order, with how many tracks and minutes are left in this pass through the playlist. Under Repeat all and Repeat one the list carries on with what plays when it does ("Then Tavern night plays again from the top:"), so you can see the whole cycle. Under Repeat off it ends with "Then the music ends.", and the tracks you have already heard are listed under **Played**, so you can still bring one back.

![Up next on a phone, in the Sound sheet: the tracks after the one playing, each with its handle, name and length, and one track's More menu open with Play now, Play next and Remove from queue.](dm-guide/music-up-next.webp)

To change the order, drag a track by the handle at the start of its row. You can also do it from the keyboard: focus a track's handle, then the up arrow moves it one place earlier and the down arrow one place later, `Home` moves it to the first place and `End` to the last, and `Escape`, while you drag, puts the track back where it was. A track's **More** menu offers **Play now**, which jumps straight to it, **Play next**, which moves it to the top of the list, and **Remove from queue**. In Library, **Play next** puts a track, or a whole playlist, right after the one that's playing, and **Add to queue** puts it at the end. Under Repeat off, adding a track you have already heard moves it to the end, so it plays again.

Every change applies at once, for everyone, and the server keeps the new order as the music moves on. If another DM plays, skips or starts something while you are making a change, the panel says "The music changed. Try again.", and a track you were dragging goes back to its place if the music moves on under it, so make the change again. A change made during a crossfade acts on the track that is fading in, and the track fading out ends at once rather than finishing its fade.

Up next changes only the music that is playing now, never the playlist itself. To change a playlist for good, open it in the maker.

### Making a playlist

**New playlist**, beside the Playlists heading in Library, opens the playlist maker in a pop-up over the panel: a wide window on a computer, and a tall sheet on a phone. It opens too when you tap a playlist's row, or choose **Edit playlist** from its More menu. Give the playlist a name, then add its tracks. On a computer your music is listed beside the playlist under **Add tracks**, with a search above it, and on a phone it waits under the **Add tracks** tab. Each track's add button puts it at the end of the playlist. The track keeps its place in the list and says "Added", so you can go down the list and tap one after another. Put the tracks in order just as in Up next, by dragging a handle or with the up and down arrows, `Home` and `End`, and take one out with its cross. The track itself stays in Library. A playlist holds up to 100 tracks. When the maker closes, focus returns to the button or row that opened it.

**Shuffle**, **Repeat** (All, One or Off) and **Crossfade** (Off, 2 s, 5 s or 10 s) set how the playlist plays each time it starts.

![The playlist maker on a computer for Tavern night: its name, Play, Shuffle, Repeat and Crossfade, then its twelve tracks in order, each with a handle and a remove button, and beside them Add tracks with a search and the room's other music.](dm-guide/music-maker.webp)

Nothing is saved until you press **Create playlist**, or **Save** for a playlist you already had, so you can try an order out and change your mind. Both close the maker once they have saved. **Cancel**, the close button and `Escape` close it at once when you have changed nothing. With changes, they first ask "Throw away your changes?". **Discard** throws them away, and **Keep editing** goes back to them, as the close button or `Escape` does while the question stands. On a phone, a swipe down, or **Put away sheet** with a mouse, closes the maker when it holds no changes. With changes it springs back and keeps what you made, without asking anything, so a slip of the finger loses nothing.

Saving sends only what you changed, so if another DM renamed the playlist while you were reordering it, both changes stand. Tracks you both added or took out are put together (see [When two people change the same text](#when-two-people-change-the-same-text)). Creating or saving a playlist is one step in Setup history. **Play** saves the playlist and starts it straight away, as it stands once saved, so another DM's change to anything you left alone plays too. A change to a playlist that is playing takes effect the next time it starts. To change what plays right now, use Up next. **Delete playlist**, at the end of the maker, asks first, and tells you when scenes use the playlist as their sound. The tracks stay in the library.

To add one track to a playlist you already have, you don't need the maker at all: choose **Add to playlist…** from the track's More menu in Library, then pick the playlist. A playlist that already holds the track, or holds 100, is greyed out with the reason, and **New playlist with this track** opens the maker with the track already in it.

## Time and the calendar

The clock lives in the **Time** panel, under **Run the table**, after **Sound**. It keeps the in-game date and time, for the moments a game leans on it: a journey that takes three days, a Long Rest that ends at dawn, or a player asking how long ago the heist was. It stays off until you start it.

The clock never runs on its own. It moves when you move it, when the party takes a Long Rest with the clock box ticked, and when a fight ends, so it always reads what you have told the table, and nothing drifts while you take a break.

### Starting the clock

1. Open **Time**. With no clock yet, it is a short form.
1. Under **Calendar**, pick **Day count** for plain "Day 1, Day 2" dates, or **Months** for a calendar of your own with named months, a week and years. **Months** opens the Calendar dialog, described under [Your own calendar](#your-own-calendar). Its **Save** keeps your calendar on this form, and nothing is sent yet.
1. Under **It is now**, set the date and the time. A new clock starts at Day 1, 8:00 AM.
1. Choose whether players see it with **Players see the date and time**, on by default. With it off, players see neither the date nor the time, and their Chat stops showing the clock's changes, while lines already there stay.
1. Press **Start the clock**. Focus moves to the new date, and the panel scrolls to show it.

Nothing reaches the table before that last press. A clock you start hidden never shows a player anything, not even the line in Chat that says it started.

![The Time panel on a computer, with a Months clock running: Thursday, Deepwinter 4, 1204 AF at 6:10 AM, Dawn, the four steps and Other amount, Set the date and time, the Players see the date and time switch, Calendar…, and the times of Dawn and dusk with Change.](dm-guide/time-panel.webp)

### Moving the clock on

With the clock running, Time's top shows the date, the time and the part of the day. The parts follow dawn and dusk (see [Dawn and dusk](#dawn-and-dusk)), which start at 6:00 AM and 6:00 PM: Dawn is the hour from dawn, Morning runs until noon, Afternoon until dusk, Dusk is the hour from dusk and Night runs until dawn. Under it, **Move the clock on** has four buttons:

- **10 minutes**, **1 hour** and **8 hours** move it on by that much.
- **To dawn** moves it to the next dawn, and its name says the time, such as "Move the clock on to dawn, 5:30 AM". At exactly dawn it goes to the next morning's.

**Other amount** opens a row for a number and a unit, **Minutes**, **Hours** or **Days**, and **Move on** sends it. A single step can be up to 100 years.

Each step applies at once on every device. A Short Rest never moves the clock on its own, so tap **1 hour** yourself when the party takes one. There is no step backward: if you tapped **8 hours** by mistake, press **Undo** in the top bar, which takes the step back, and to turn the clock back on purpose, use **Set the date and time**.

On a computer, a small chip in the top bar shows the date and time, such as "Deepwinter 4, 6:10 AM", from 900 px of screen width. Press it and the four steps open under it, **10 minutes**, **1 hour**, **8 hours** and **To dawn**, with **Open Time** below them. The popover stays open for a second step, and the side panel keeps its tab. It leaves the bar early, right after **Search** shrinks to its icon and, in a fight, the next faces drop, and it comes back once the window is wider or the date is shorter. While it is off the bar, and always on a phone, the **DM** menu's **Time** item opens the same steps, as a sheet on a phone (see [The DM menu](#the-dm-menu)).

![The clock chip pressed in the top bar, between the speaker and Undo: its popover reads "Deepwinter 4, 6:10 AM, Dawn" over 10 minutes, 1 hour, 8 hours, To dawn and Open Time.](dm-guide/time-chip.webp)

### Setting the date and time

**Set the date and time…** opens a dialog with the fields of your calendar. A Day count clock has a **Day** field. A Months clock has **Month**, **Day** and **Year**, and reads the weekday under them ("A Thursday."). **Time** is the phone's own time picker. If a day is past the end of its month, the dialog stays open and says so, such as "Pick a day from 1 to 30." Press **Set** to send it, or **Cancel** to leave.

Set only sends what you changed. Press **Set** without touching a field and the clock stays exactly where it was. Change only the date and the clock keeps its seconds, such as the 18 seconds a three-round fight added. If another DM moves the month you picked while the dialog is open, the field follows it. If they remove or rename it, the **Month** field reads "Pick a month" until you choose another.

### Dawn and dusk

A new clock puts dawn at 6:00 AM and dusk at 6:00 PM. A winter campaign in the far north wants a late dawn and an early dusk, so the **Dawn and dusk** row in Time, after **Calendar…**, shows the two times and has **Change**. Change opens a **Dawn** and a **Dusk** field with **Save** and **Cancel**.

![The Time panel's Dawn and dusk row open: its help line, the Dawn field at 5:30 AM, the Dusk field at 6:00 PM, and Save and Cancel above Stop the clock.](dm-guide/time-dawn-dusk.webp)

Dawn can start from 12:00 AM to 11:00 AM and dusk from 12:00 PM to 11:00 PM, in whole minutes, and a time outside those says "Pick a dawn from 12:00 AM to 11:00 AM." or "Pick a dusk from 12:00 PM to 11:00 PM." under its field. Each lasts an hour. They set the part of the day on the panel and the chip, the time **To dawn** moves to and the light of scenes on Time of day. Players read the part of the day through the same times while they share the clock. Saving is a setup step, "changing dawn and dusk", in **Setup history**, and writes no line to the log.

### Who sees it

**Players see the date and time** is the switch in the **Sharing** group. While it is on, your players get:

- the Time panel, which shows the date, the time and the part of the day and nothing else,
- the chip in the top bar,
- each clock line in **Chat**, and a short toast for each change while neither their Chat nor their Time is on screen. The device that made the change gets no toast.

Turn it off, and Time leaves their panel list and nothing more of the clock reaches them. A player who had Time open keeps it, reading "The DM isn't sharing the date and time now.", until they close it, and the lines a player already read stay in their log, even after a reload. Turn it on again, and they get the clock as it stands, without the lines written while it was hidden.

A blackout holds the clock back too, as it does the fight. While the pause screen is up, players get no date, time or clock lines, and when you lift it they get the clock as it stands, a running fight's seconds included, with the lines written meanwhile. A line written while the clock was shared reaches them at the lift even if you turned sharing off in between, since what players may read of a line is settled when it is written.

### Your own calendar

The app ships no calendar, since the calendars of published settings are not open content. You type in yours. **Calendar…** in the panel opens the dialog, and a Months clock's summary sits beside the button, such as "12 months, 7-day week".

- **Day count** and **Months** are the two kinds. With a clock running, changing the kind sets **Today in this calendar** to the first day (of year 1, for Months), keeping the time of day, even if you had typed another date there.
- **Months** lists one row per month with a **Name** and its **Days**, and **Move up**, **Move down** and **Remove** for each. **Add a month** adds one at the end. A new calendar starts with twelve months, "Month 1" to "Month 12", of 30 days each. A calendar has up to 24 months of 1 to 400 days, and a year of up to 1,000 days. A 1-day month, such as a festival day, shows by its name alone. When a month's name ends in a number, the date puts the day first: "Day 1 of Month 1".
- **Day names** takes the names of the week in order, split by commas. Leave it empty for no week, so dates carry no weekday. There can be up to 14.
- **After the year** takes words that follow the year, such as an era's initials. Leave it empty for none.
- "A year is 360 days." counts the year as you edit the rows. Years count from 0, and there are no leap days.
- **Today in this calendar** shows the clock's current moment read through the calendar as you have edited it. Change it if the new calendar should put today on another date. A date you typed keeps its month as you move rows, and if you remove that month, the **Month** field asks you to pick another.

![The Calendar dialog scrolled down to its end: Day names, After the year, the length of a year, and Today in this calendar with a Thursday read under its date.](dm-guide/time-calendar.webp)

**Save** sends the new calendar, and the dialog closes once the room has it. Renaming months or days writes no line, and old lines keep the names they were written with. The clock only moves when you changed **Today in this calendar** or the kind, and then one line says so. Once you have changed something, **Cancel**, the close button, `Escape` and your phone's Back ask "Throw away your changes?" first. **Discard** throws them away, and **Keep editing** or `Escape` keeps them.

If your co-DM saves a calendar while you are working on yours, **Save** shows both, since the app can't tell a renamed month from a new one. **Use yours** replaces theirs, and **Back to editing** returns you to your rows, so you can add what they changed before you save. A date you typed without touching the calendar belongs to the calendar you saw it in. If that has changed, the app says that it can be another day now and asks before it sets the clock.

Before the clock starts, **Change** beside your Months calendar opens the same dialog. Saving it keeps the date you picked on the form, and says so under the field if a shorter month no longer has that day. Choosing **Day count** there keeps your Months calendar, so picking **Months** again brings it back.

### Fights and Long Rests

A fight moves the clock on 6 seconds a round, the rules' length of a round, and **End the fight** keeps them: the round you ended in counts whole. While the fight runs, the panel and chip read the time with the rounds so far added, which you see once ten rounds make a minute. Under the date the panel says "When the fight ends, the clock moves on 6 seconds for each round." A fight you never started, with no **Start** pressed, adds nothing. If you start or set the clock in the middle of a fight, it reads the time you typed, and only the rounds after that count.

**Long Rest for the party**, in the **Characters** panel, has a checkbox while a clock runs: **Move the clock on 8 hours**, ticked each time. **Finish the Long Rest** then moves the clock on first and rests the party, so each character's rest ends at the new time. One **Undo** takes the whole rest back, as long as nothing else changed in between. A Long Rest of one character, from its own **Rest** section, never moves the clock, since two players resting would move it twice.

The app remembers when each character's last Long Rest ended, and shows it only to you. The rules ask for 16 hours between Long Rests, so when you open the party's rest, or choose a Long Rest for one character, a note says when each character who has one can start the next: "Bree finished a Long Rest at Day 4, 6:00 AM. The next can start from Day 4, 10:00 PM." Characters who finished one at the same moment share one sentence, such as "Bree and Thorn finished a Long Rest at Midwinter, 5:00 PM. The next can start from Thaw 1, 9:00 AM.", and a date in the clock's current year leaves out its weekday and year. The note never stops a rest. Once the time has come it goes away, a little later for a rest that did not move the clock, since the app records when such a rest was finished but not when it began.

### Timed effects

A spell such as Mage Armor lasts 8 hours, and counting turns for it means nothing. While a clock runs, the **Duration** select of a condition's form, in the Token panel or on a character's page, lists **1 minute**, **10 minutes**, **1 hour**, **8 hours**, **24 hours** and **Other length of time**. Other opens a number and a unit, **Minutes**, **Hours** or **Days**, from 1 minute to 365 days.

![Bree's Conditions in the Characters panel: Blessed, lasting 8 hours, to Day 3, 2:20 AM, and Hasted, lasting 90 minutes, to 7:50 PM, each with the time left.](dm-guide/effect-time-span.webp)

The effect ends in the step that brings the clock to its end, whether you move the clock on, set it, take a Long Rest, end a fight or **Undo** a step. It ends as any effect does, with its line in the log and a notice on every device that gets the line, such as "Mage Armor ended on Bree." Setting the clock back gives a running effect more time, and one that already ended stays ended. Editing an effect that already counts down opens its Duration on **Keep current duration**, so **Save** leaves its end as it was.

In a fight the clock moves only as a round starts, so a 1 minute spell cast in round 1 ends as round 11 begins, at 6 seconds a round. The row says so: "Lasts 1 minute, to the start of round 11". **Previous** brings the effect back with the round, unless you have moved the clock past its end since. Use **N rounds** for an effect that must end on a particular creature's turn.

**Stop the clock** ends nothing. An effect on a stopped clock reads "Lasts 1 hour, on a clock that stopped" and waits for you to remove it, and **Undo setup** of the stop brings the clock back, so the effect counts again.

Players with the clock shared see when an effect ends, and can pick a length of time for their own effects. With the clock hidden they see how long an effect lasts and not when it ends, and a length of time they send is refused with "The DM isn't sharing the date and time." With no clock the form lists no lengths and says "Start the clock in Time to count minutes and hours." Group saves and trap rigs still count rounds and turns.

### The Log and the journal

Each change to the clock writes a line to the log with the date as it read then, such as "8 hours pass. It is now Day 4, 6:00 AM.", "8 hours pass in a Long Rest. It is now Day 4, 6:00 AM." or "The DM sets the date and time: Thursday, Deepwinter 4, 1204 AF, 6:00 AM." A fight's seconds, the switch and **Stop the clock** write none. Your own **Undo** and **Redo** of a clock change write one, "The DM undid a clock change. It is now Day 3, 10:00 PM.", unless it took back the end of a fight. Undoing something that never moved the clock's time, such as **Next** in a fight or a month's new name, writes none, even when the time shown changes with it.

In the **Journal**, pages with the same **Folder** sit together. Their text takes Markdown, a few marks typed around the words that show how they should look, so notes you prepared elsewhere keep their shape when you paste them in. Write `**bold**`, `*italic*`, `# The crypt` for a heading, `- a torch` for a line of a list, `1. Open the door` for one of a numbered list and `> Turn back!` for a quote. A link is `[the map](https://example.com)`.

**Add the date**, beside **Add a secret**, adds a heading such as "Day 4, 6:00 AM" to the page while a clock runs, which suits a session's notes. What you type next goes under it.

### Stopping the clock

**Stop the clock**, at the foot of the panel, asks "Stop the clock?" and takes a second tap, and removes the date and time for everyone. Starting and stopping the clock, the calendar and the switch are setup, so **Undo setup** in **Setup history** brings a stopped clock back, with what it held. Moving or setting the time is play, which **Undo** in the top bar takes back.

The clock guards itself as a whole. If you change the calendar and then move the clock on, **Undo setup** refuses to take the calendar back and says "Undo the play step first", because the step after it is in the way. Undo that step first, or open **Calendar…** and change it back yourself. The other way round works the same: after a calendar save, **Undo** refuses a step from before it, and **Set the date and time** puts the time right.

## The Log and its history

**Chat**, the speech bubble at the end of the top bar, holds everything said and done at the table: messages, whispers, and the log of rolls, HP changes, conditions and turns. It opens on the newest lines and follows new ones as they come in while you read at the bottom. Turn on **Messages only** to read what people said without the events between. The room keeps every line for as long as the room exists, so last month's session is still there.

**Whispers.** Pick who a message is for with **To** over the message field: everyone, the DM or one player. When somebody else becomes a DM, Chat asks once more who your next whisper to the DM is for, so it never reaches a person it was not meant for. When someone whispers to you while Chat is closed, a notice shows their words with a **Reply** button. Press it and Chat opens on an answer that goes to that person and nobody else, so with two DMs in the room a player's answer reaches only the DM who whispered. A whisper you read in Chat itself has the same **Reply** at the end of its line. If one comes while you are reading further up, or is pushed out of view while you are in another browser tab, Chat puts **Whisper from Dana** over the message field, and pressing it takes you there. Say a player whispers that they pocket the ring while the others argue: answer from the notice, and the table never knows. Your next lines keep going to them until you press **End reply**. A message you had already begun waits meanwhile, with whoever it was for, and comes back when the reply ends. If the person has left the room by the time your words arrive, Chat says so and gives you the words back, so you can pick someone else or press **Discard**.

**Fixing a message.** For 15 minutes after you send a message or whisper, **Edit** at the end of its line puts its words back in the field. Change them and press **Save**. The message stays where it is with its new words, everyone who got it sees them, and it reads **Edited** next to the time. Press that to read what it said before, which settles whether somebody claimed a 15 or a 25. Your players can edit their own messages in the same way, and nobody can edit another person's, the DM included. A message can be edited 5 times. After that, or once the 15 minutes are over, send a new one. If your connection drops while an edit is being saved, it is saved once you are back, and **Cancel** takes it back before then, unless the room already has it.

If two people at your table use the same name, the app numbers them, "Alex" and "Alex 2", wherever you choose who gets a whisper.

**Reading back.** Press **Show older** at the top of Chat to bring in the lines before the ones you see. The line you were reading stays where it was, and the older ones go in above it. Keep pressing to go further back, until Chat says "This is the start of the log." To keep a phone quick, Chat holds at most 500 lines at once. Once you go back further than that, the newest lines give way and two buttons appear under the list: **Show newer** reads forward again from where you are, and **Back to latest** returns you to the newest lines with the message field ready. Sending a message also takes you back to the latest. Your players read back the same way, and see only what their own Chat may show.

**Saving a session.** **Export…** at the top of Chat lists your evenings at the table, the newest first, with the time each began and ended and how many lines it holds. A gap of more than 4 hours starts a new evening. The newest 25 show first, and **Older sessions**, under them, adds 25 more. **Everything** saves the whole log. Each evening's **Export** saves it as a Markdown file. On a phone or tablet that can share files, once the file is ready, press **Save or share** to open the share sheet, so you can save it to Files or send it on, or **Download** to save it through your browser. A file over 8 MiB says "This file is large. Use Download to save it.", and **Download** then asks the server for it again. Opening the list, each Older sessions and each export or download count toward 10 an hour for each person.

![Chat's Export list over the map: a Markdown file of the log, the evening with the time it began and ended and its line count, and Everything, each with its own Export button.](dm-guide/log-export.webp)

**What a backup carries.** **Download a backup**, in Room settings, saves the whole room to take to another server, but only the log's newest lines go with it. Export the evenings you want to keep before you move a room. On your own server, its nightly backups keep the whole log. A room brought in from a backup keeps its log in the order it was played, with the DM's lines and each player's among the rest, so **Export…** lists each evening once.

## Room settings for fights and maps

Open the Menu, then **Room settings** (DM only). Each switch takes effect at once. A setting with more than two choices is a line that says what is picked, and a press opens its choices. These are the settings that shape maps and fights, each with its default in parentheses:

![Room settings: the Combat settings, each switch with its help line, and Initiative order players see, Critical Hit damage and Turn timer as lines that say what is picked.](dm-guide/room-settings.webp)

- **Players**: **Who can move any token** (No one), **Who can draw** (Every player), **Players can create their own characters** (on), **Players can apply damage and healing** (off), **Players may type their roll totals** (on), **Players see the party's HP** (on) and **Players see each other's areas** (on).
- **Combat**: **Monsters die at 0 HP** (on), **Healing brings back the dead** (on), **Skip defeated creatures** (on), **Use Initiative scores for monsters** (off), **Reveal hidden combatants on their turn** (on), **Initiative order players see** (**Player characters, the rest on their turn** in a new room), **Critical Hit damage** (**Roll the dice twice**), **Turn timer** (Off) and **Opportunity Attack notices** (on, see [Opportunity Attacks](#opportunity-attacks)).
- **Grid and distance**: **Feet per square** (5) and **Diagonal moves**, which can be **Every square is 5 ft** (the 2024 rule, and the default), **Alternate 5 ft and 10 ft**, or **True distance**. **Grid on new scenes** (**Squares**) is the shape a new Battle mat or Map image starts with: **Squares**, **Hex rows** or **Hex columns**. See [Hex grids](#hex-grids).
- **Areas of effect**: **Which squares an area covers** (**At least half the square**, the 2024 rule) and **Which creatures an area catches** (**Any square the creature is in**).
- **New scenes**: **Players see on new scenes** (**Explore** in a new room). See [What players see on new scenes](#what-players-see-on-new-scenes).

With **Players can apply damage and healing** on, a player can use **Damage** and **Heal** on any creature they can see, not only their own. **Temp HP** and **Set** stay with you and the creature's owner.

With **Players may type their roll totals** on, players can roll real dice and type what they got. If you turn it off, players answer every roll you ask for with **Roll**, and the app rolls for them. Their Initiative is rolled too, with the **Roll** in their row. A save still offers **Fail without rolling**, for a player who chooses to fail. Totals players typed before you changed the setting still stand.

**Critical Hit damage** picks how every Critical Hit rolls its damage, riders such as Sneak Attack included:

- **Roll the dice twice**: 2d6+3 becomes 4d6+3. This is the 2024 rule.
- **Max plus a roll**: the dice's maximum plus a normal roll, so 12 + 2d6 + 3.
- **Double the dice rolled**: (2d6 × 2) + 3.
- **Double the total**: (2d6 + 3) × 2, modifier included.

The server uses whichever rule is set at the moment of the roll, and each roll shows how it reached its total, such as "12 max + 2d6+3 (4, 6) = 25".

**Initiative order players see** works separately from **Hidden from players**. Showing a hidden token to players shows its row only where this setting allows, so in a new room a monster's row still waits for its first turn even after you reveal the monster. See [What players see of the order](#what-players-see-of-the-order).

## Undo, Redo and Setup history

The app keeps two histories of your changes, and keeps them apart on purpose. A slip at the table, such as a tap on the wrong token, can be taken back with one tap in the middle of a fight. A change to what a creature or a scene *is* is a different kind of mistake, so the app makes you ask for that one deliberately, and you can't undo a stat block by reaching for the button that takes back a hit.

**Play** is the history of the table and the board. The top bar's **Undo** (`Ctrl+Z`) and **Redo** (`Ctrl+Shift+Z`) work on it, with Cmd in place of Ctrl on a Mac. So do the **Undo** and **Redo** buttons in the map builder's row and the Draw tool. Play takes back damage, healing, death saves, rests and conditions, turns and the fight itself, moves, facing and size, carrying and dragging, taking or ending a shape, doors, fog, drawings, areas, everything the builder paints, tokens you place or remove (a whole encounter dropped on the map too), a group save's Apply, a secret or a handout you showed, moving or setting the clock, and switching a scene to another of its prepared phases. A change belongs to the same history in the middle of a fight and on the night before, because starting a fight doesn't change what a change is.

Rest the pointer on a button, and it names the step it would take, such as "Undo your last play or board change: moving Goblin 2". After you press it, the app says what happened once: "Undid moving Goblin 2." Redo says "Redid" the same way. Your other devices and a co-DM hear "The DM undid moving Goblin 2." instead. If Play has nothing to undo, the button does nothing, and the app never reaches into Setup to find something else.

**Setup history** is the history of what things are. Open the Menu and choose **Setup history**. It holds the saved definitions and settings: stat blocks and character sheets (known forms, resources, classes and level included), a picture's 3D model, companions' stat blocks, monsters in your library, saved encounters, a scene's settings, map, grid and sight, the room's settings, journal pages and pins, your library of handouts, a trap's name, area and rig, and the clock's start, stop, calendar and sharing switch. Creating or deleting any of these counts too.

The sheet shows the next step to take back, with **Undo setup** beside it, and the next step to put back, with **Redo setup** beside that. While the sheet has focus, and you aren't typing in a text field, `Ctrl+Z` is **Undo setup** and `Ctrl+Shift+Z` is **Redo setup** (Cmd on a Mac). `Escape` closes the sheet and returns you to the button that opened it. Each history sheet shows only the result of its own last Undo or Redo, never the other history's.

When you save in one of those editors, the app tells you where the change went: "Saved. To undo it, open Setup history in the Menu." A save too big to keep as a step says "This change is too large to undo." instead. Setup history isn't a backup and doesn't list old versions. It takes back the last thing you saved, then the one before it, and so on.

Both histories remember your last 50 steps in each direction, on every device you use as the same DM. They live in the server's memory, so a restart of the server clears them, and so does everyone leaving the room: about a minute after the last device leaves, the server puts the room away, and its histories go with it. A co-DM has histories of their own.

### Where the line falls

Two things belong to Play even though they look like setup. **Painting a floor or erasing a wall** is undone with the top bar's **Undo**, because a stray stroke needs fixing at once. And **Set maximum HP** in a creature's HP section is Play, since Aid and Life Drain change a maximum during the game. A maximum HP you change by saving a character sheet or a stat block is Setup.

If one save changes both kinds of thing, such as a token's name and its position, the whole save goes to Setup. The app never splits one save between the two histories.

The histories leave some things alone. Dice rolls and chat lines are facts in the log, and so is a member's name or color, which you change directly in **Members**. Dismissing or withdrawing an ask stays final too.

### A move and a fix of AC

Say you move Goblin 2 into the doorway, and then notice its AC is wrong and fix it in its stat block. Press **Undo** (`Ctrl+Z`). Goblin 2 steps back to where it stood, and it keeps the new AC. Undo gave back only its place, facing and size, so a later fix isn't lost. The AC fix is a Setup step. **Undo setup** in Setup history would take that back, and only that.

### A stat block and a hit

The order of steps matters when two of them touch the same creature. Say you change Bree's Charisma in her stat block, and then hit her for 6 damage. Open **Setup history** and press **Undo setup**. The app won't put her old sheet back over her newer HP, so it keeps the step and says "Undo the play step first: damaging Bree." Then:

1. Close the sheet, and press **Undo** (`Ctrl+Z`) in the top bar. The hit comes off.
2. Open **Setup history** again, and press **Undo setup**. Her Charisma goes back.

The same works the other way around. If you took back a setup step and then a play step, the play step's **Redo** may say "Redo the setup step first: changing Bree's stat block." When the step you need is buried under others, the sentence says so: "Undo the play steps through damaging Bree first." Each time, the app names the newest step in the way and which history it is in. It never takes steps you didn't ask for.

### A step that stays

A step the app can't take right now isn't thrown away, if the thing in its way is another step of your own in the other history. It stays at the top of its history, and its sentence offers **Review step**. Review opens the history's sheet (**Setup history**, or **Play history** for a play step) with **Retry** and **Discard this step**. Take the step the sentence names, then press **Retry**. Press **Discard this step** if you would rather forget the step. It asks "Discard this undo step? The game stays as it is.", and after you confirm, it says "Discarded this step. The game stays as it is." The step goes and nothing in the game changes.

If someone else changed the thing since, such as a co-DM, a player answering a roll or a change that records no step, the app can't tell what you would be undoing. It drops the step and says what changed. Offline, a read-only room or a busy server refuses without touching either history, and **Discard this step** isn't offered, since the step is still good. Try again when the room is back.

### Taking the step you saw

Each press takes the step the button showed. If another device or a co-DM changed that step in the meantime, nothing is undone. The app says "Play history changed. Check the next change." (or "Setup history changed…") and shows the new next step. While the app waits to learn the next step it says "Loading undo history…", and the sheet says "Connect to use history." when you are offline. A second tap in one double tap never takes the step after, and neither does holding a key down. A page that has been open since the app was updated says "Reload to use Undo". Reload it, table displays too.

### Redo

**Redo** (`Ctrl+Shift+Z`) puts back what you took back, in the same history. A new step clears only the Redo of its own history. A move doesn't clear what you can redo in Setup history, and a save doesn't clear what you can redo in Play. A chat line, a die or a player's own change that records no step clears neither.

### What Undo can't give back

If a step would make a player's map forget ground, either history asks first: "Players' remembered map here will be forgotten. Go ahead?" **Forget and undo** (or **Forget and redo**) goes ahead, and **Cancel** keeps the step. Whichever you pick, Undo never brings back a map a player forgot, or something they already read or saw, such as a secret you revealed. See [What players' maps hold](#what-players-maps-hold).

### What your players see

When your Undo or Redo changes something a player can see, such as their hit points, a condition, a shape, an ability score or their own token's place, that player gets one line in their log, and the app says it once on their screen: "The DM undid a play change." or "The DM undid a setup change to Bree." They never see your wording of the step, a hidden creature, or a number. A change to a wall, fog, a drawing or someone else's token sends no line. You see the exact step in your own log: "The DM undid setup: changing Bree's stat block."

A correction so large that one log line can't hold every check of who may read it keeps the checks that fit in each player's own copy. If all the checks kept in a player's copy stop allowing them to read it, that copy goes from their log, while other players' copies stay. It never shows a player something new.

### The HP changes list

**Undo** on a line in the log or Initiative's **HP changes** takes back that one change, whoever made it, as long as the creature is still as the change left it. It checks only that one creature's HP, so it works even when the top bar's Undo would be refused for the same creature. It takes back that line only: a condition, another creature hit by the same blow or the note of a damage type stays. To take back a whole group save, with everything it did, use the top bar's **Undo**, the only way to open the save's page again (see [Undo a group save and apply it again](#undo-a-group-save-and-apply-it-again)).

The line's **Undo** has no Redo and no second notice. An older line keeps its **Undo** only while the room still holds what the change needs to be taken back, and a page left open loses the button as that record expires.

### Re-sync

A re-sync from D&D Beyond is a Setup step, and so is the dialog's **Undo the re-sync**. Pressing **Undo setup** after that Undo puts the sync back, which is the one time Undo setup repeats something. The top bar's **Undo** never touches either. A player who re-syncs their own character has only the dialog's Undo, and it ends when they close the dialog.

## When two people change the same text

A co-DM fixes a typo in a journal page while you add a paragraph to it. A player writes in the notes on their character's card while you do. You have the same stat block open on your laptop and your phone. In all of these the app keeps both people's work.

While your editor is open, a line under its title tells you when someone else has saved a change: "This page has changed. Saving keeps those changes and adds yours." Nothing you are typing moves. When you save, the app puts the two changes together, line by line in a text, and entry by entry in a stat block, a list of classes or a playlist.

If you both changed the same line, the app can't know which one is right, so it asks. The room's version and yours stand together with the changed lines marked:

- **Keep both** puts your line under theirs.
- **Use yours** replaces their line with yours.
- **Use the room's** leaves their line and saves the rest of what you changed. It shows only when there is a rest.
- **Discard yours** drops everything you changed.

A number or a name can't hold both, so there you choose between the two. In an editor with a window of its own, **Back to editing** returns you to the fields as you left them. Whatever the other person changed elsewhere stays, whichever you choose. The app doesn't say who made the other change, since it could be you on another device or your own Undo. A name, a number or a switch that you change on its own, such as a scene's name, simply takes the newest change. So does a number on a character's own stat block, such as an ability score. The app does ask about the ones you save together with the rest, such as a page's title, a playlist's name or the lines of a monster's stat block.

**When a page is shared while you write on it.** Say you are adding the villain's plan to a journal page only the DMs can read, and your co-DM shares that page with everyone. The app doesn't save your text over that. It tells you "Everyone can read this page now. Saving shows them what you wrote.", and your text stays in the editor until you press **Save** again. **Who can read it** shows the new setting, so you can also choose **DM only** first and take the page back. When there are two versions to choose from as well, the warning names the buttons that would show your text. It asks in the same way when a secret you are changing has just been revealed, and when you share a page that your co-DM has changed since you opened it. **Reveal** works the same way: if your co-DM rewrites a secret or shares the page in the moment you press it, nothing is revealed, and the app tells you so.

**When a co-DM is a moment faster.** Some buttons end something for everyone or show it to your players: **Move players here**, **Show players**, **End the fight**, **Stop the clock**, **Delete scene** and the button that reveals your fog draft. They count for what was on your screen. Say you press **Show players** for the crypt while your co-DM turns its fog off to work on it. Nobody is moved, the screens stay black, and the app tells you that the map changed as you pressed. Look at it again, and your next press counts for the map as it is now. If you both press the same button, it happens once.

**When you both change one thing on the map.** You drag a torch across the room while your co-DM puts it out, and it ends up moved and out. Each of you sends only what you changed of a light, a stamp or a label, so both changes stay. Where you both drag the torch, the last place counts. If your co-DM deletes it while you drag it, it stays deleted, and the app tells you: "Not saved. That light was deleted."

**When a save doesn't get through.** What you save stays on your device until the room has it, whether you changed something, such as a note or the calendar, or made a new page, stat block, playlist or encounter. If your connection is gone, close the editor and carry on: the change goes out when you are back online. If you close the page first, the app offers you the change when you open the room again, and sends nothing by itself. If someone changed the same line in the meantime, or the room refused the change, you see "Not saved: Card notes of Thorn. Your version is still here." with **Show**. That opens **Unsaved writing**, which you also find in the Menu for as long as something waits there.

If you have the room open in two windows, each looks after its own changes. When you close one while a change of yours is still on its way, the other window shows you that change after a moment and leaves the choice to you. A device whose storage is full can't keep the text through a reload. Unsaved writing then says "This device could not store it. It is only on this page.", and **Copy yours** takes the text somewhere safe. Until the room has it, your browser asks before it closes the page, though Safari on an iPhone often doesn't.

Unsaved writing belongs to you in this room. Another player who uses the same device doesn't see it. It is kept for 30 days, and it goes when you sign out, when you are removed from the room and when the room is deleted. A player who can no longer change something, such as a character that now belongs to someone else, can still copy the text they wrote.

# Scenarios

These scenarios follow situations from real sessions, from building the map to running the scene, and name the tools you use at each step. Read one when you are about to run something like it, or skim them all to see how the tools fit together, and follow a step's link for the rule behind it. The screenshots come from a test room with a party of four level 5 characters: Thorn (fighter), Bree (cleric), Mara (rogue) and Ivo (wizard).

## A forest road ambush

Goblins and wolves wait in the trees beside a road, and the party is about to walk right into them.

**Building it**

1. In **Scenes**, under **New scene**, pick **Map image**, choose the forest road image, and press **Upload and create**. If its file name has no size in it, **Line up grid** opens: fit the box over 3 by 3 squares and press **Apply**.
2. In **Encounters**, press **New encounter…** and name it "Road ambush". Add Goblin Warrior ×4, Goblin Boss ×1 and Wolf ×2. The XP budget shows how hard the fight is for the party. Press **Save**.
3. Open **Placement**, turn on **Hidden from players**, press **Place on the map**, and tap the trees north of the road. Then drag the wolves to the south side. Hidden tokens look translucent to you, and they never reach the players.
4. In **Characters**, use **Place a token** to put each character at the west end of the road.
5. Pick the **Fog** tool with **Remove fog** and **Rectangle**, drag over the road, the party and the trees where the goblins wait, and press **Reveal to players**. Removing the fog doesn't reveal the goblins, because hidden tokens stay hidden even on open ground. You remove the fog from their ground now because a token that is revealed later still can't be seen while it stands under fog.
6. In **Scenes**, open the three dots beside the forest road and press **Move players here**.

![The ambush in round 1, after the first goblin warrior came out on its own turn: the three still hidden and the boss selected, with "Hidden from players" and Show in the group's bar, and their rows tagged Hidden in the tracker, just before the reveal.](dm-guide/ambush-reveal.webp)

**Running it**

1. If the party is surprised, select the four characters (with **Multi-select**), open **Conditions** in the group's bar, and tap **Surprised**. Their Initiative rolls then have Disadvantage, and their rows show **Dis**.
2. In **Initiative**, under **New fight**, press **Everyone here**. Use this rather than "Visible to players", which would leave the hidden goblins out.
3. The players roll their own Initiative. The monsters roll as the fight starts, so the four goblin warriors share one roll ("One per kind"), and so do the two wolves. Then press **Start**.
4. The hidden goblins appear on their first turn, thanks to "Reveal hidden combatants on their turn". If you would rather spring them all at once, select them and press **Show to players** in the group's bar, and their tokens appear together. If one of them has already appeared on its own turn, the button reads **Hide from players** and hides that one again along with the rest, so press it once more to bring them all out. Their rows still join the players' order one by one, on each goblin's first turn, unless you set **Initiative order players see** to **Everyone** in Room settings before the fight (see [What players see of the order](#what-players-see-of-the-order)).
5. On a goblin's turn, its turn card lists its attacks (see [A creature's turn](#a-creatures-turn)), as do its roll options when you tap it and press **Roll** in its bar. On its Scimitar line ("+4 to hit"), press **Attack** to roll against Thorn's AC, then **Damage**, and tap **Apply to Thorn** under the damage. Or tap Thorn, use the **Use 5** chip in his HP entry, and press **Apply**.
6. A wolf hits Mara and knocks her down: open **Conditions** on her token and tap **Prone**.
7. Ivo casts Fireball. His player picks the **Area** tool, searches "fireball", and places the 20 ft Sphere among the goblins. Your screen shows the area, with "In area (4): …" naming who it catches.
8. Press **Save and damage** on the area, and the group save fills itself in from Ivo's stat block (see [The group save](#the-group-save)). Press the roll button, and the goblins roll on the server. Take Ivo's own damage roll ("Use Ivo's 28") or press **Roll**, check the rows, and press **Apply**.
9. Press **Next** through the turns. When the fight ends, press **End the fight** and tap it again to confirm.

![Ivo's Fireball over the goblins: the foot of the group save, with Monsters roll on Server, a row for each creature with Fail, Pass and Skip, and Roll 4 saves and damage beside Discard.](dm-guide/ambush-fireball.webp)

## A dungeon crawl in the dark

The party explores a crypt by torchlight, and the players should see only what their characters can see.

**Building it**

1. In **Scenes**, under **New scene**, pick **Builder**, name it "Crypt", and press **Create**. The builder opens.
2. With **Rectangle room** and Stone, drag out an entry hall, a narrow corridor one square wide, and a large crypt chamber. Walls go up around them on their own.
3. With the **Brush**, paint four Pillar squares in the chamber, then some Rubble for a fallen corner of the hall.
4. Pick **Walls/doors**, then **Door**, and tap the edge where the corridor meets the hall. Tap the edge into the chamber for a second door, then tap that door twice more to lock it (it goes closed, open, locked).
5. Pick **Secret door** and **Hidden**, tap an edge of the chamber's east wall, and build a small room behind it.
6. In **Lights**, pick **Torch** and tap the hall. Place two more torches in the chamber to serve as braziers, then tap each one, rename it "Brazier" and set it **Out**. Put a **Candle** in the hidden room.
7. With **Stamp**, place a table, barrels and a chest. Set the chest to **DM only** until the party finds it.
8. In the scene's **Fog and vision** settings, check that **Players see** is on **Explore**, where a new room starts builder scenes, and in **Light and weather** set **Light** to **Dark**.
9. Place the party in the hall. Thorn has Darkvision out to 60 ft from his senses. To give Mara a torch, tap her token, open **More** in its bar, press **Light**, and pick **Torch**.
10. Place skeletons in the chamber. Under party vision they appear to players only when a character can see them, so they don't need to be hidden.

![The crypt from the DM's side: rooms, corridor, doors, pillars, the secret door marked S, and the lights as suns.](dm-guide/crypt-build.webp)

**Running it**

1. Bring the players to the crypt with **Move players here**, in the three dots beside it in **Scenes**. To check what they see, tap Mara's token, open the three dots in her bar, and press **View as** and her player's name to see the scene as that player sees it, or turn on **Party sight** in the DM panel: the hall by torchlight, and darkness everywhere else.
2. The players move and see more as they go (see [Light and party vision](#light-and-party-vision)), and they can open the closed door themselves, by tapping it or with **Open door** in their token's action bar.
3. The chamber door is locked. When Mara picks the lock, use **Select**, tap the door, and press **Unlock**, then **Open**.
4. When a character lights a brazier, go to the builder's **Lights** mode, tap the brazier, and set it **Lit**. The chamber lights up for everyone who can see it.
5. Someone searches the east wall and finds the secret door. Tap it with **Select** and press **Mark found**, and the players now see a door.
6. Once they are in the room with the chest, turn the chest's **DM only** off.

![The same crypt as a player sees it: the torchlit hall, the corridor, and darkness beyond.](dm-guide/crypt-player.webp)

## A fight across heights

A watchtower stands on a rise above a field, and harpies circle overhead.

**Building it**

1. In **Scenes**, under **New scene**, pick **Builder**, and paint Grass over the field with **Rectangle room**. Set **Automatic walls** to **Around floor only** or **Off**, so the field isn't walled in.
2. Pick **Heights/stairs**, then **Height**, set it to 10 ft up, choose **Area**, and drag out the rise. Then set 30 ft up and drag the tower's top onto the rise.
3. Pick **Stairs** with **Auto**, and paint a run of stairs up the rise and another up the tower. Where a "?" shows, pick an arrow and paint that stair again.
4. Place an archer on the tower. It stands on the tower's top, 30 ft up.
5. Place the harpies and raise them to 40 ft with the **+** of **Elevation**, under **More** in the action bar, or Page Up. Each shows "↑40", with a shadow on the ground under it.

![The watchtower: the rise and the tower with their stairs, Mara on top as the archer, harpies flying at 40 ft, and the Ruler from Mara down to Thorn reading 50 ft.](dm-guide/heights-build.webp)

**Running it**

- With **Walls and ledges block players' moves** on, a character dropped on the tower walks there by the stairs, once the party has seen them, and until then stops at the ledge (see [When walls stop a move](#when-walls-stop-a-move)). A flier passes over.
- Tap the ground with **Select** to read a height. The Ruler and token distances count height as if it were one more diagonal. Under the default rule (every square 5 ft), the larger of the two distances is what counts. So the Ruler from the archer, 30 ft up, to Thorn on the ground 10 squares (50 ft) away reads 50 ft.
- Ivo casts Fireball on the ground under a harpy flying at 40 ft. The shaded squares include the harpy's square, but "In area" leaves it out, since the Sphere reaches only 20 ft up. To catch the harpy, center the Sphere on its token, or raise **Elevation** under **⋯** before placing it (see [Height](#height)).
- When a harpy is knocked out of the air, lower its elevation to the ground, and apply any falling damage through its HP entry. The **Flying** status is only a reminder for you, and it is separate from the token's elevation.

![A Fireball under a flying harpy: the squares under it shaded, but "In area" leaves it out.](dm-guide/heights-fireball.webp)

## A boss with Legendary Actions

The party faces an adult red dragon in its lair. It has Multiattack, Fire Breath (Recharge 5–6), Legendary Resistance and Legendary Actions.

**Setting it up**

1. In **Monsters**, search for "red dragon" and tap **Adult Red Dragon**. On its place card, tick **In its lair**, then press **Place on the map** and tap its spot. In its lair the dragon gets 4 Legendary Actions and 4 Legendary Resistances instead of 3, and its lair XP.
2. Add the dragon to the fight along with the party. It joins with **In lair** on, so its tracker row has a "Lair" tag and "LA 4/4" and "LR 4/4" (see [In its lair](#in-its-lair)). If you forgot to tick **In its lair**, turn on **In lair** in the row's **⋯**, which does the same.

**Its turn**

1. Tap the dragon, then press **Roll** in its bar. Multiattack is a note at the head of its **Actions**: roll each Rend it names with **Attack** and **Damage** (see [Roll options](#roll-options)), and apply each hit with **Apply to** under the damage or the **Use** chip in the target's HP entry.
2. Fire Breath's line in the roll options reads "Recharge 5–6 · DC 21 DEX, half on a pass, 17d6 Fire". Press its **Group save**. Its rows follow what you have selected, so select the characters in the Cone first. Or place a Cone **Area** from the dragon and use its **Save and damage**, which picks them for you. The players are asked to roll. Roll the damage, then press **Apply**. Fire Breath is now marked used, and its row shows a "Fire Breath used" chip.
3. At the start of the dragon's next turn, a card asks for Fire Breath's recharge roll. Press **Roll**, and on a 5 or 6 the mark clears (see [A creature's turn](#a-creatures-turn)). The dragon's turn card lists its Legendary Resistances, counts its Legendary Actions for the other creatures' turns, and shows Fire Breath, ready or used.

**Between turns**

- To take a Legendary Action, tap the dragon and press **Uses** in its action bar, or open its row's **⋯**, and tap the action by name, such as **Fiery Rays**. The count goes down, and Fiery Rays stays off until the start of the dragon's next turn, when they all come back. If you tap the wrong one, **Undo** in the top bar takes it back (see [Uses and Legendary Actions](#uses-and-legendary-actions)).
- When the dragon fails a save in a group save, its row offers **Use Legendary Resistance (4 left)**, and a save-ends or Concentration card offers the same. For a save you roll yourself from its roll options, press **Use** beside **Legendary Resistance** in its **Uses**.

![The dragon's turn after a Rend: its action bar with "Use 18 (Rend damage)" and the breakdown of that roll, which every HP entry now offers, and the Dice panel with the Rend damage on top, Apply to for the four characters, Rend's Attack, Damage and Critical, and Fire Breath with its Used switch.](dm-guide/boss.webp)

## Spirit Guardians and a summoned companion

Bree casts Spirit Guardians and wades into the goblins, while Ivo's owl familiar scouts ahead on its own turn.

**Spirit Guardians**

1. Bree's player picks the **Area** tool. With Bree on the scene, it reads "From Bree". They search for "spirit guardians", which gives a 15 ft Emanation around Bree, attached so it moves with her, with the **Enters**, **Ends its turn in it** and **Once a turn** reminders on. They press **Place**.
2. From Bree's **Conditions**, give her **Concentrating** with the spell "Spirit Guardians".
3. When a goblin moves into the aura, Bree walks up to one, or a goblin ends its turn inside, the log says so ("Goblin Warrior 1 entered Spirit Guardians.") and you get a notice (see [Reminders](#reminders)).
4. Resolve it. For one goblin, select it, roll its Wisdom save from its roll options, and apply Bree's 3d8 Radiant damage (half on a pass) with the **Use** chip. For several at once, press **Save and damage** on the aura and **Skip** the rows that weren't affected this time.
5. When Bree takes damage, her player gets the Concentration save. If it fails, delete the aura from the **Areas** panel, because areas don't end on their own when Concentration does.

![Spirit Guardians around Bree among the goblins: the attached aura, its card in the Areas panel listing the four goblins in the area, and a goblin warrior's move into it marked Moved 20 ft, 10 ft left with Dash.](dm-guide/guardians.webp)

**The familiar**

1. Ivo's player opens **Characters**, which opens straight onto Ivo's page, since Ivo is the only character they play, and presses **Add a companion**. They name it "Hoot", pick **A creature**, and under **Choose a stat block** pick the SRD Owl. Under the 2024 rules a familiar rolls its own Initiative, so they set **Turn** to **Its own turn**. **Add and place** puts the owl next to Ivo.
2. Since Ivo is in a running fight, Hoot joins it at once, in a row of its own that reads "Companion of Ivo", and its player rolls its Initiative (see [Companions](#companions) for one added outside a fight).
3. Under party vision, the owl lends the party its sight, so it can scout a dark room ahead of everyone else.
4. The next time Ivo summons a familiar, his player picks the SRD Owl again. A pasted or typed stat block would be kept under **Stat blocks** on Ivo's page instead.

A companion that acts on its character's turn, such as a summoned spirit or a steed, is listed under its character's row instead, and an effect such as Spiritual Weapon takes **On Bree's turn, not listed**.

## The party travels between scenes

The fight on the road is over, and the party heads for the crypt. When the next place is another level of the same building, such as the tower's upper floor, make it a floor of the scene instead, and the party climbs to it by the stairs (see [Several floors](#several-floors)).

1. **Prepare ahead.** In **Scenes**, tap the crypt's row. You see the crypt while the players stay on the road, so you can build it, place monsters and set the fog while they play. The Outliner on the crypt reads as the players will see it once they arrive.
2. **Move the players.** Open the three dots beside the crypt and press **Move players here**, and every player's view switches to it, while their tokens stay on the road (see [Scenes](#scenes)). Place each character on the crypt with **Characters**, **Place a token**, or let the players place their own. Their HP and conditions come with them, since characters belong to the room. Delete the old tokens on the road when you're done there.
3. **Bring them to the start.** **Save current view**, in the **Size and view** group of the crypt's settings, sets where the scene opens. Or frame the map yourself and use **Bring everyone here** in the DM panel.
4. **Companions left behind.** Ivo's owl stayed on the road. Open the road scene, press `/`, and type "companion". Once Ivo's token is gone from the road, the owl's row reads "Away from Ivo". Delete its token there, and Ivo's player adds it again on the crypt with **Add a companion** and the Owl.
5. **Monsters left behind** are their own copies, and they stay where they were. If you want a clean copy of a scene to come back to, duplicate it (from its **⋯**, **Duplicate…**) before a fight changes it.

![The Outliner on the road after the party left: searching "companion" finds the owl, marked Away from Ivo.](dm-guide/travel-outliner.webp)

## A secret door and a reveal

The party finds a hidden vault, and you want the players to see it all at once.

1. Build the vault behind a **Secret door** set to **Hidden**, and keep it under fog.
2. When the party finds the door, tap it with **Select** and press **Mark found**.
3. Before they open it, turn on **Black out players' screens**, in the **DM** panel or in the **DM** chip's menu in the top bar. The players' screens go black (see [DM panel](#dm-panel)).
4. While the screens are dark, reveal the vault with the **Fog** tool, place or unhide its guardian, and switch to a night phase if the map has one.
5. Use **Show a handout**, in the **DM** panel or the **DM** chip's menu, to show the vault's inscription to **Everyone**.
6. Turn **Black out players' screens** off, or press **End the blackout** in the **Players see black** menu. The players see the room and the handout together. If you set the vault up on its own scene, open the **Players see black** menu instead and press **Show players** and the vault's name (see [The DM menu](#the-dm-menu)).

![A player's phone during the blackout: "The DM has paused the game." and the X-card.](dm-guide/reveal-blackout.webp)

## A pit at the crypt's door

The crypt's builders left a pit just inside the chamber's door, and the party is about to find it, one way or another.

**Setting it up**

1. While the players are still on another scene, open the crypt and pick the **Trap** tool. Under **Start from**, pick **Hidden Pit**, and set **Party level** to **Levels 5–10**, which makes it a 30 ft pit that deals 3d6 Bludgeoning damage. Tap the first square inside the chamber's door.
2. In the trap's pane, open **Finding and disarming**. The SRD finds a hidden pit with an Intelligence (Investigation) check, which a character has to ask for. If you want a watchful character to have a chance of noticing it without searching, add a Wisdom (Perception) check too, such as DC 14 for "the seams in the floor", and then tick **Hint when a creature's Passive Perception would notice it**, which stays off on this trap until you do (see [Found traps, searching and disarming](#found-traps-searching-and-disarming)).
3. Close the pane. The pit waits, hatched in red on your map and nowhere on the players'.

**Running it**

1. Bring the players to the crypt with **Move players here**. When Mara ends a walk within 10 feet of the pit, her Passive Perception of 14 meets the DC, and a toast tells you she would notice "the seams in the floor". If you tell her, press **Mark found**. The players then see the pit's outline and name, and a drag across it warns them. If you'd rather keep quiet, let the toast go.
2. If you kept quiet, Thorn's player drags him straight into the chamber. The pit stops him once he stands wholly over it, opens, and drops him 30 ft (see [Pits](#pits)). You get the trap's toast and its card among your alerts, and his player reads "The floor gives way!"
3. On the card, press **Save and damage**. The Hidden Pit has no save, so the group save opens on "No save: everyone takes it" with 3d6 Bludgeoning for Thorn. Roll the damage and press **Apply**, which also settles the card.
4. **Undo move** leaves Thorn's bar, since the pit has already happened, so a change of heart is your call (see [When a trap goes off](#when-a-trap-goes-off)).
5. Getting out is up to the table, and the trap's note reminds you what it takes. The pit is ground 30 ft down now, with no stairs, so Thorn can't walk out of it on a scene where walls and ledges stop players' moves. When his climb succeeds, or a rope comes down, drag him out yourself, since your own moves are never stopped. The pit stays open afterwards, so the next creature through the door had better go around it.

# Reference

This part is for quick lookups during play, starting with the keys that save a DM the most time.

## Shortcuts

Press `?` (or open the Menu, then **This device**, then **Shortcuts**) for the full list of shortcuts for your role. You can also learn them as you go: every button that has a key names it when you rest the pointer on it, as [Where things are](#where-things-are) describes.

![The shortcut list the ? key opens, from Select down: each tool beside its key and Change, Ping moved to K with Reset under its Change, and "Already Fog." under Trap with Swap and Cancel, after Trap's Change and a press of F.](dm-guide/shortcuts.webp)

These are the keys a DM uses most:

- A tool's key picks it: `V` for Select, `R` for Ruler, `A` for Area, `F` for Fog, `D` for Draw and `P` for Ping. For the setup tools, it is `T` for Add token, `M` for Pin, `X` for Trap, `B` for Map builder and `G` for Line up grid.
- Press a tool's key again while you are using it to move to the next option of its main choice: the next shape for Area, the next drawing tool for Draw, Straight or Walking for the Ruler, Remove fog or Add fog for Fog, the next mode for the Map builder, the next blank token for Add token, and the next zone for Trap. With Shift, a letter key goes back one instead. If the tool's options are hidden, the same press shows them. When the tool has no choice to move at that moment, the press only shows its options: Area while you have a placed area picked, for example. While you drag, or while a change would lose something you started, such as a shape with corners, unfinished text or an area from a spell, the key leaves the choice alone. Select, Ping, Pin and Line up grid have no such choice, so a second press of their key only shows their options.
- `N` moves to the next turn once Initiative has rows, and starts the fight if it hasn't started yet.
- `H` hides or shows the selected tokens, `L` locks them, and Delete or Backspace deletes them. `C` opens their Conditions, and a digit from `1` to `9` starts an HP change with that number, which Enter applies (see [HP, damage and conditions](#hp-damage-and-conditions)).
- The arrow keys move the selection a square, or a hex on a hex scene. Page Up raises it 5 ft, and Page Down lowers it 5 ft.
- `Ctrl+K` (`Cmd+K` on a Mac) opens the search for the whole room, even from a one-line field (see [Finding anything](#finding-anything)), and `/` searches the scene in the Outliner.
- `Ctrl+Z` is Undo, and `Ctrl+Shift+Z` is Redo, for play and board changes (Cmd in place of Ctrl on a Mac). Inside the **Setup history** sheet the same two keys are **Undo setup** and **Redo setup**.
- `0` fits the map to the screen, `+` zooms in and `-` zooms out. `S` hides or shows the side panel, and `O` switches to the other of two panels.
- `I` switches between Top-down and Isometric, `Q` turns the isometric view left and `E` turns it right.
- `[` shows the floor below and `]` the floor above, on a scene of several floors. `}` goes up and `{` goes down the stairs or ladder the one selected creature stands on, or flies it up or down through an opening it is in the air over (see [Flying through](#flying-through)).
- `U` mutes or unmutes this device's sound, and `W` turns full screen on or off, where the browser allows it.
- Escape, pressed while you drag a token, a pin, a light, a label or a stamp, puts it back where it was, and pressed while you draw with a tool, such as a fog stroke, drops what you were drawing. At any other time it closes the newest pop-up, sheet or action bar. In a text field it leaves the field first, throwing away what you typed where leaving would save it, and the next Escape closes what holds the field.
- `Shift+F10` or the `ContextMenu` key, on a focused roll button, opens its one-roll menu. With a mouse, right-click the button, and on a phone hold it.
- `Enter`, on a focused ability box in a stat block, opens that ability's rolls (see [Rolling from a stat block](#rolling-from-a-stat-block)).
- Left and Right, in a picture's 3D model sheet with the preview focused, turn the model a view at a time (see [3D models](#3d-models)).
- A part you hide on the Features page takes its keys off the list, and they do nothing until you show it again (see [Keeping the app simple](#keeping-the-app-simple)).

![The shortcut list's Toolbar section: The tool's key, for the tool in use, shows its hidden options and goes to its next main choice, such as Area's next shape, and with Shift on a letter key goes back one.](dm-guide/shortcuts-toolbar.webp)

These are the default keys. On any device with a keyboard, you can move a shortcut to another key from the shortcut list: press **Change** beside it, then press the new key. The change stays on that device, so your players keep their own keys, and **Reset all keys** at the bottom of the list brings the defaults back. If a new version of the app gives a shortcut a key you had already given to another one, yours stays where you put it, and the new shortcut shows **No key** until you give it one with **Change**, or press its **Reset** to take that key back.

With a mouse, Shift or Ctrl and a click adds a token to the selection, and Shift or Ctrl and a drag on empty map draws a selection box. To move the map, drag with the right or middle button, or hold Space and drag.
