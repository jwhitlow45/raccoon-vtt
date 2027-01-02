# Design notes

These notes are how raccoon-vtt was designed and built, one feature at a
time. Each one says what was asked for, the rules the feature follows, the
cases it was tested against, and where the build went its own way. Code
comments and tests cite them by file name and section, so a note keeps its
name once it is written.

Start with [design.md](design.md), the technical design of the app as it
stands. The notes below each add one feature or one pass to it. For what
the app does today in plain words, read [FEATURES.md](../../FEATURES.md),
and for how to use it, the [DM guide](../dm-guide.md).

## The core

- [design.md](design.md): the whole app's technical design, from rooms and
  sign-in to the board, sync, storage and security.
- [mvp.md](mvp.md): the planning list behind FEATURES.md. It sorts every
  feature into MVP, v1, Later or Skip, and says why each skipped one was
  skipped.
- [design-v1-maps-vision.md](design-v1-maps-vision.md): waves 3 and 4, with
  maps, walls, party vision, lights and raised ground.
- [design-v1-dm-tools.md](design-v1-dm-tools.md): wave 5, with the DM tools,
  notes and safety tools, image sources, device settings and stat blocks.
- [design-v1-log-history.md](design-v1-log-history.md): keeping the room's
  log history, and reading back older lines.
- [design-v1-join-requests.md](design-v1-join-requests.md): join requests
  the DM approves, and the three ways new players can join a room.
- [design-v1-room-count.md](design-v1-room-count.md): the room count, so that
  the numbers a player's device receives never reflect the server's private
  bookkeeping.
- [design-v1-player-limits.md](design-v1-player-limits.md): player limits,
  each player's own limits on what they add, counted over their own copy of
  the room, with the DM's limits over the rest, a far size line for every
  room, and create ids taken once.
- [design-v1-local-app.md](design-v1-local-app.md): RaccoonVTT on your own
  computer, a desktop app for Windows, macOS and Linux that runs the server,
  its database and its backups, with players on the same network joining in
  their own browsers.

- [design-v1-turn-alerts.md](design-v1-turn-alerts.md): turn alerts, a
  "Your turn" notification on a locked or backgrounded phone through the
  browser's push service, behind a server switch that is off by default.

## Maps and the board

- [design-v1-grid-detect.md](design-v1-grid-detect.md): finding the grid
  drawn on a map image when it is imported.
- [design-v1-paste.md](design-v1-paste.md): pasting images from the
  clipboard.
- [design-v1-starter-art.md](design-v1-starter-art.md): the openly licensed
  starter packs DMs can pick art from.
- [design-v1-pdf-handouts.md](design-v1-pdf-handouts.md): PDF handouts.
- [design-v1-movement.md](design-v1-movement.md): movement that walks around
  walls and counts difficult terrain.
- [design-v1-snap-off.md](design-v1-snap-off.md): dropping a token between
  squares for one drag, drawn off its square while every rule still counts it
  in the square.
- [design-v1-heights-readout.md](design-v1-heights-readout.md): how players
  see the height of raised ground.
- [design-v1-per-player-vision.md](design-v1-per-player-vision.md): each
  player seeing only what their own character sees.
- [design-v1-map-discovery.md](design-v1-map-discovery.md): the map as the
  party discovers it, and setting up a scene.
- [design-v1-traps.md](design-v1-traps.md): triggers and traps.
- [design-v1-hex-grids.md](design-v1-hex-grids.md): hex grids beside
  squares.
- [design-v1-isometric-view.md](design-v1-isometric-view.md): an isometric
  view of the board.
- [design-v1-iso-area-shapes.md](design-v1-iso-area-shapes.md): areas drawn
  as their real shapes in the isometric view.
- [design-v1-iso-hex-relief.md](design-v1-iso-hex-relief.md): raised hexes
  in the isometric view.
- [design-v1-relief-pan.md](design-v1-relief-pan.md): keeping the raised
  ground's picture smooth while the board pans.
- [design-v1-iso-depth.md](design-v1-iso-depth.md): depth in the isometric
  view, stairs as steps first, then doors and windows in frames.
- [design-v1-area-from-character.md](design-v1-area-from-character.md): a
  player's area of effect placed from their own character.
- [design-v1-dungeon-generator.md](design-v1-dungeon-generator.md): making a
  whole dungeon from a few choices and a seed, as a Builder scene.
- [design-v1-dungeon-stock.md](design-v1-dungeon-stock.md): stocking a
  generated dungeon's rooms with hidden SRD monsters for the party.

## Tokens and characters

- [design-v1-token-panel.md](design-v1-token-panel.md): the Token panel, the
  stat summary and AC on tokens.
- [design-v1-token-panel-groups.md](design-v1-token-panel-groups.md): the
  Token panel grouped by use.
- [design-v1-token-sections.md](design-v1-token-sections.md): what each
  section of a token holds.
- [design-v1-token-window.md](design-v1-token-window.md): the resizable token
  window, and changing a creature's size on the fly.
- [design-v1-bar-dock.md](design-v1-bar-dock.md): the token action bar,
  docked to the screen's edge.
- [design-v1-bar-compact.md](design-v1-bar-compact.md): a smaller resting
  token bar on upright phones.
- [design-v1-attach.md](design-v1-attach.md): attached tokens, such as a
  rider on a mount or a torch on a character.
- [design-v1-token-models.md](design-v1-token-models.md): a 3D model on a
  token, drawn once into 8 views that stand in the isometric view.
- [design-v1-pc-stats.md](design-v1-pc-stats.md): stat blocks for player
  characters.
- [design-v1-prepared-party.md](design-v1-prepared-party.md): a character
  in the party before a player plays it, and the warning before a character
  opens a floor to players.
- [design-v1-audience-previews.md](design-v1-audience-previews.md): the DM's
  View as the party and View as the TV, which show the players' scene before
  anyone has joined.
- [design-v1-companion-stat-blocks.md](design-v1-companion-stat-blocks.md):
  full stat blocks for companions.
- [design-v1-stat-block-file.md](design-v1-stat-block-file.md): the stat
  block's shape and text rules read from core, with the test beside
  OP_VERSION that holds them, and Open a stat block file in the monster
  editor, a `.statblock.json` file picked or dropped that fills every
  field, read on the device by core's reader.
- [design-v1-creature-numbers.md](design-v1-creature-numbers.md): creature
  numbers the table gives as the party sees creatures, and the bracketed
  numbers on the DM's board.
- [design-v1-creature-numbers-order.md](design-v1-creature-numbers-order.md):
  the order creatures met together take their numbers in, by place where
  the party shares its sight and by id where players see for themselves.
- [design-v1-ddb-resources.md](design-v1-ddb-resources.md): class resources
  imported from D&D Beyond.
- [design-v1-slots.md](design-v1-slots.md): a character's classes, spell
  slots and Hit Point Dice, counted from the SRD tables.
- [design-v1-resync.md](design-v1-resync.md): syncing a character from D&D
  Beyond again, keeping the changes made by hand.
- [design-v1-known-forms.md](design-v1-known-forms.md): the Wild Shape forms
  a Druid has prepared.
- [design-v1-monster-uses.md](design-v1-monster-uses.md): how a monster's
  limited uses show.

## Dice and combat

- [design-v1-dice.md](design-v1-dice.md): dice rolled on the server, the
  contract every roll follows.
- [design-v1-dice-ui.md](design-v1-dice-ui.md): a pass on the Dice panel and
  stat blocks.
- [design-v1-dice-pass.md](design-v1-dice-pass.md): the Dice page's
  collapsible sections and creature card.
- [design-v1-roll-animation.md](design-v1-roll-animation.md): the roll
  animation.
- [design-v1-roll-mode-menu.md](design-v1-roll-mode-menu.md): a menu on a
  roll button to make one roll with advantage, with disadvantage or in
  secret.
- [design-v1-roll-options.md](design-v1-roll-options.md): rolling from a
  creature's stat block, and the group save.
- [design-v1-roll-request.md](design-v1-roll-request.md): the DM's roll
  request, made shorter.
- [design-v1-stat-block-rolls.md](design-v1-stat-block-rolls.md): rolling
  from a stat block's ability boxes.
- [design-v1-token-roll-header.md](design-v1-token-roll-header.md): the
  Dice panel's result line and dice on a token's panel and a character's
  page.
- [design-v1-player-save-spell.md](design-v1-player-save-spell.md): a
  player casting a spell that calls for a save.
- [design-v1-combat-flow.md](design-v1-combat-flow.md): changes to running a
  fight in the tracker, such as the sticky round header and auto
  initiative.
- [design-v1-combat-controls.md](design-v1-combat-controls.md): a creature's
  combat uses in the combat section, such as legendary actions, recharge
  and class resources.
- [design-v1-undo-scope.md](design-v1-undo-scope.md): Undo during play, and
  reopening a group save.
- [design-v1-damage-source.md](design-v1-damage-source.md): the words of a
  fight's Log lines, and where each HP change came from, as far as its
  reader may know.
- [design-v1-roll-clarity.md](design-v1-roll-clarity.md): what a roll means:
  Apply to chips that keep their places, an attack read against the likely
  targets' AC for the DM alone, and one roll that lands on a creature once.
- [design-v1-one-roll-once.md](design-v1-one-roll-once.md): one roll that
  lands once on a creature, whichever device applied it, and presses, such
  as Show players and End the fight, that name what they were pressed on.
- [design-v1-two-at-once.md](design-v1-two-at-once.md): two people who
  change one thing at once, whose changes both stay or whose second is told,
  and the Concentration saves a page opened later still asks.

## Panels, tools and layout

- [design-v1-layout-hierarchy.md](design-v1-layout-hierarchy.md): the
  screen's layout and what stands out on it.
- [design-v1-panel-tabs.md](design-v1-panel-tabs.md): the side panel's tabs
  in one row, with a More menu.
- [design-v1-split-panel.md](design-v1-split-panel.md): two panels open at
  once in the side panel.
- [design-v1-panel-groups.md](design-v1-panel-groups.md): the DM's panels in
  three groups, one Ambiance panel for the room's time and sound, and
  sections that fold and remember in Ambiance, the DM panel, Scenes and This
  device.
- [design-v1-scenes-reorg.md](design-v1-scenes-reorg.md): a scene's settings
  in six groups by what the DM is doing, weather beside the light, and a
  scene's own sound in its settings.
- [design-v1-sound-layout.md](design-v1-sound-layout.md): Time and Sound as
  panels of their own instead of Ambiance, the player at the top of the
  Sound panel's Now playing view with Library as its second view, the
  playlist maker as a pop-up, and plainer Table sound labels.
- [design-v1-qol.md](design-v1-qol.md): the quicker table: a room search
  on Ctrl+K, menus from the DM, Players see black and player chips, apply
  chips under a damage roll, Next and End turn within thumb reach, keys for
  HP and conditions, and recent DCs, handouts and conditions.
- [design-v1-side-headers.md](design-v1-side-headers.md): short, matching
  headers in the side panel.
- [design-v1-sheet-swipe.md](design-v1-sheet-swipe.md): swiping a phone's
  bottom sheet down to close it or up to fill the screen.
- [design-v1-panel-size.md](design-v1-panel-size.md): a side panel that
  widens from its edge, and step arrows and a mouse drag for sheets.
- [design-v1-tool-options.md](design-v1-tool-options.md): a tool's options
  in one row.
- [design-v1-tool-cycle.md](design-v1-tool-cycle.md): pressing a tool's key
  again to move through its main choice.
- [design-v1-calendar.md](design-v1-calendar.md): the in-game calendar and
  time of day, with the Time panel in the side panel and a chip in the top
  bar.
- [design-v1-calendar-c2c3.md](design-v1-calendar-c2c3.md): effects that
  last a length of time and run out with the clock, the table display's date
  and time, and scene light that follows the time of day, with dawn and dusk
  set in the Time panel.
- [design-v1-floors.md](design-v1-floors.md): several floors in one scene,
  with a Floors group in the scene's settings, a Floor button and menu, a
  player's screen that follows their character between floors, Move to
  floor for the DM, stairs and ladders that players take themselves, floors
  made from Universal VTT files and generated dungeons, a walking ruler
  carried over stairs, and Move to floor in the search.
- [design-v1-features.md](design-v1-features.md): Features in This device,
  hiding the parts of the app a device does not use, with the ways back
  where each part lived.
- [design-v1-interface-sizes.md](design-v1-interface-sizes.md): Interface
  size past 130%, with 150% and 200%, the largest size that fits a small
  window, a line in This device that says what the room shows, and the
  board marks and tracker tag that kept their room at the larger sizes.

## The look

- [design-v1-visual.md](design-v1-visual.md): the first visual design pass
  across the app.
- [design-v1-look-pass.md](design-v1-look-pass.md): the look pass that made
  the screens one product.
- [design-v1-look-pass-2.md](design-v1-look-pass-2.md): the second look
  pass, for the features that came after the first.
- [design-v1-design-pass.md](design-v1-design-pass.md): the design pass over
  the whole app.
- [design-v1-polish.md](design-v1-polish.md): a polish pass, checked by
  measurement.
- [design-v1-polish-pass.md](design-v1-polish-pass.md): the polish pass over
  the Later-list features and the headings of the whole app: whole summaries,
  weather rules in lines, a wider dungeon dialog, aligned swatches and 33
  shorter headings.
- [design-v1-spacing-pass.md](design-v1-spacing-pass.md): the spacing pass.
- [design-v1-icons.md](design-v1-icons.md): icons across the app.
- [design-v1-icons-2.md](design-v1-icons-2.md): the second icon pass.
- [design-v1-guide-look.md](design-v1-guide-look.md): the DM guide laid out
  like a printed guide.
- [design-v1-look-pass-1.md](design-v1-look-pass-1.md): locked controls that
  look locked, roll menus that fit a small screen, toasts kept clear of an
  open sheet, and long damage formulas that break between terms.
- [design-v1-light-theme.md](design-v1-light-theme.md): a light theme each
  device picks in This device, with the board kept dark and member colors
  made readable on light ground.
- [design-v1-weather.md](design-v1-weather.md): weather over the map, one per
  scene, with a wind, the SRD's roll rules where they need no judgment, and
  each device's choice of how it looks.
- [design-v1-weather-zoom.md](design-v1-weather-zoom.md): weather that
  stays with the ground through a zoom, its particles in the stage's plane
  at two levels of the zoom, and a step-down that never reads a gesture's
  or an animated map's redraw as the weather's cost.
- [design-v1-animated-maps.md](design-v1-animated-maps.md): a WebM or MP4
  loop over a map's still, off until the server's owner turns it on, with
  a header check that zeroes metadata in place and each device's choice of
  Moving or Still.
- [design-v1-video-turns.md](design-v1-video-turns.md): animated maps
  that turn, mirror or stretch their picture, as phone videos do, and an
  iPhone's MOV, rewritten plain at upload and drawn turned by the app.
- [design-v1-music.md](design-v1-music.md): synced music, background
  sounds and effects the DM plays from the Sound panel, off until the
  server's owner turns it on, with a frame check that decodes nothing and
  each device's choice to play.
- [design-v1-music-player.md](design-v1-music-player.md): the Music
  window, a dialog with Library beside Now playing and a queue the DM
  edits under Up next, and a playlist maker that pops up, with the Sound
  group keeping a compact Now playing.
- [design-v1-sound-dm-only.md](design-v1-sound-dm-only.md): Only DM
  devices play, a switch in Table sound for a table that hears the sound
  from one speaker, and a next track that a change of crossfade keeps
  shared only within its 20 second window.
- [design-v1-volume.md](design-v1-volume.md): each device's volume
  from a speaker on the top bar, a master level with a mute in place of
  the Room sound switch, the same controls in This device and Sound, U to
  mute, and a table display's Off to 100%.
- [design-v1-uvtt-export.md](design-v1-uvtt-export.md): Export as VTT
  file beside Export as image, a scene or every floor as Universal VTT
  files with the map, walls, doors, windows and lights, a player view
  that holds nothing hidden, and this app's own import check as a note.
- [design-v1-opportunity-attacks.md](design-v1-opportunity-attacks.md):
  Opportunity Attack notices when a move on a creature's own turn leaves
  an enemy's reach, on the drag's label with rings, on the turn card
  with Reaction used and in the DM's toast, never rolling or stopping a
  move, behind a room switch and a Features part.
