# raccoon-vtt: Interface sizes past 130%

Status: built (2026-12-21), from design draft 6 at review consensus. Decisions D-261220-004 to D-261220-039 and D-261221-001 to D-261221-006 (section 12), with the build's own in "As built". Builds on D-261220-001 (six fixed sizes, with 160% and 200% asked for) and D-261220-002 (a screen too small for the chosen size shows the largest that fits), and argues one part of 001 with measurements: the fifth size is 150%, not 160% (3.1). Code is cited from main d1673355 (v0.6.6). "As built" says where the build went its own way.

## The owner's words

2026-12-20, from the accessibility sweep: "Interface sizes past 130% (160%, 200%), since a room stops page zoom by design (design.md, pointer events). Every layout and the alignment sweeps at the new sizes." Its ranked item reads: "a low-vision phone user cannot pinch past Interface size's 130% in a room."

## 1. Summary

- **Six sizes:** 85%, 100%, 115%, 130%, 150% and 200%, as six even options in This device, three by three on a narrow phone.
- **The fit rule:** a size past 130% shows only where its layout is at least as wide as the narrowest the full alignment sweep measures, 246 px (a 320 px phone at 130%), and at least as tall as its shortest, 300 px (a 390 px sideways phone at 130%). So 150% needs a window at least 370 px wide and 450 tall, and 200% one at least 493 wide and 600 tall. Elsewhere the room shows the largest size that fits, never under 130%. 85% to 130% always show as chosen, as before.
- **In practice:** phones held upright from 370 px wide (iPhones from the 375 px SE up) show 150%. Phones held sideways show 130%. Tablets and computers show 200%.
- **This device says so.** The chosen option stays chosen, and under it a status line reads "This screen is too small for 200%, so the room shows at 150%." The folded group and the search say "200%, shown at 150%". A choice that moves the layout across 900 px keeps This device open and focus on the radio.
- **The table display** offers the six sizes for its map text and takes no fit, since none of its chrome zooms.
- **Board marks** follow the size shown, as they follow 130% today. A board pill's text is capped to the visible board, and a trap's name keeps off other traps' badges, at every size.
- **What breaks** is small once each side of the layout keeps its swept floor: a tracker tag under its box, a pill wider than a small board, a trap's name touching a badge, sub-pixel offsets that 200% doubles past 1 px in a few shared parts, one row that leaves Play alone at 200%, the Menu's page lost across 900 px, and test-side gaps (section 6).
- **Versions:** none. No op, no room state, no snapshot change. The size stays in `rvtt.uiScale` on the device.

## 2. Today

- **The setting** (`client/features/device/settings.ts`): `UI_SCALES = [0.85, 1, 1.15, 1.3]`, stored as `rvtt.uiScale`, anything else read as 1. A change calls `setBoardInterfaceScale` (`lib/boardScale.ts`). This device shows a `grow` Segmented, its folded summary is `uiScaleLabel` and its search value the same. Another window's change is not followed, and that stays.
- **How it scales** (`features/device/layout.ts`): each piece of chrome takes CSS `zoom`, never the map canvas. Layout reads the window over the scale, so every breakpoint in `lib/theme.ts` (wide 900, tablet 600, chip name 1100), the dialog's phone line (600) and the container rules in `client/globals.css` work in layout px. `steadySize` holds the layout while a touch device types on a page its browser shrinks.
- **Readers:** 55 calls of `uiScale()`, `useUiScale()`, `subscribeUiScale()` or Room.tsx's alias in 37 files outside tests. All want the size shown. Only This device's row, its summary, its search value and the display's menu want the size chosen.
- **What zooms:** the room's chrome, its dialogs and About. Home, Join, /docs and the guide do not, and a pinch zooms them (`RoomChrome.tsx` stops the page's zoom only in a room). For Home, Join and the DM link pages this is superseded by D-261222-540 and 541: they draw at the size a room would show, with a button for it in their header, and still pinch.
- **The Menu's page** is MenuPanel's own state. The Menu lives in the side panel from 900 layout px and in a sheet under it, two trees, so a crossing remounts it at its root.
- **One media query reads the screen:** `globals.css`, `@media (max-height: 600px)`, takes a roll's "why" line out of sight on short screens.
- **Board marks** (`lib/boardScale.ts`): every size but the ring is multiplied by the interface size. A board pill's line is cut at `screenPx(240)` (`features/measure/pillPlace.ts`).
- **The table display**: a Text size row of four buttons, stored as `rvtt.displayUiScale` and taken with `applyUiScale` for its page only. It scales the map's marks. Its menu uses TV type and never zooms.
- **Swept today** (`e2e/alignmentRoom.ts`): the full sweep at 390 x 844, 360 x 740, 320 x 568, 844 x 390, 820 x 1180 and 1440 x 900, at 100% and 130%. Its narrowest layout is 246 px (320 x 568 at 130%) and its shortest 300 px (844 x 390 at 130%).

## 3. The fit rule

### 3.1 Why 150% and the swept floor (D-261220-004 to 006)

A throwaway build that only added 160% and 200% was swept at the pairs below.

- **160% upright on a 390 px phone lays out 243.75 px wide**, 2.4 px under the swept 246. The full sweep there measured 220 screens. Two broke from the width alone: Import a Universal VTT's footer stacked Close over Create scene, and the death save pips left one alone. So 246 is a real floor, and 160% would need it lowered for the most common phone.
- **150% lays out a 390 px phone 260 px wide**, and a 375 px one 250, both at or over the swept width. The same sweep at 390 x 844 at 150% measured the same 220 screens and found one line, a trap's name touching another trap's badge by 1.1 px. The footer and the pips held. 150% also reaches the 375 px iPhones, which 160% never would. 140% would reach 360 px Androids but give 390 px phones less than 150%.
- **Sideways, a 390 px phone at 160% is 244 px tall**, under the full sweep's 300. There the tool's options stacked over the map instead of joining the toolbar's row, its hint line covered the "Starting view" notice and took Cancel's tap, and the stop note stood under the resting bar's "Scroll for more" strip. At 150% it would be 260 tall, still under 300. So the height floor is the swept 300, and a phone held sideways shows 130%.
- **200% stays** for tablets and computers, which meet WCAG 1.4.4's 200% there. Their layouts at 200% (410 x 590 on an upright tablet to 960 x 540 on a 1080p monitor) keep both floors.

D-261220-002 then holds as written, with no floor lowered.

### 3.2 The rule (`client/features/device/fit.ts`, D-261220-007 to 010)

```ts
/** The narrowest and the shortest layout the full alignment sweep measures: a 320 px phone and a 390 px sideways phone, each at 130%. */
export const FIT_FLOOR = { width: 320 / 1.3, height: 390 / 1.3 };
/** The size a room shows for the chosen one on a window this size (CSS px, the steady size of 3.3). */
export function fitScale(chosen: UiScale, screen: { width: number; height: number }): UiScale;
```

- Chosen at or under 130%: the chosen size, on any screen.
- Chosen past 130%: the largest size at or under the chosen one, and at least 130%, whose layout keeps both floors. A screen too small for 150% shows 130%, as a 130% choice shows there today, even where 130% itself breaks a floor (300 x 600 at 200%, 480 x 320 at 150%).
- Exact, in whole numbers: a size of `p` percent fits where `width * 130 >= 320 * p` and `height * 130 >= 390 * p`. So 150% from 370 x 450 (369.2 x 450), 200% from 493 x 600 (492.3 x 600).
- **Each floor is per side.** A layout that keeps both may still be narrow and short at once, such as 400 x 460 at 150% (267 x 307), a pair the sweep does not run, as 130% on odd windows is not run today.
- Only the six sizes, never an in-between zoom such as 156%. No hysteresis: the result is a function of the chosen size and the screen alone. With no window (a server render, a unit test), the chosen size.
- **Properties** (`fit.prop.test.ts`, fast-check): the result is one of the six and never above the chosen size. It equals the chosen size at or under 130%. Past 130% it is at least 130%, and a result past 130% keeps both floors. It is the largest such: the next size up, at or under the chosen one, breaks a floor. It never shrinks as the width, the height or the chosen size grows. The thresholds hold exactly at 369 and 370 px wide, 449 and 450 tall, 492 and 493 wide, and 599 and 600 tall.

### 3.3 Where it reads the screen (D-261220-029, 030)

- **The steady size moves to screen px.** `steadySize` keeps the window's size while a touch device types on a page its browser shrinks, and the fit reads that held size, so a keyboard never steps the size down mid-word.
- **The fit runs only outside render**, in two places: the one window resize listener that `layout.ts` registers when it loads, before any component's, and `setUiScale` on a change of the chosen size. At load the module fits once to the window as it is. So the size follows a resize with nothing mounted (About over Home).
- **`readSteady()` stays a pure read:** the held screen divided by the last fitted size. `useLayoutSize` and `pageHeldShort()` call it in render, so it must never notify (a render must not change a store other components read). Between the window's change and its resize event a render may divide the new screen by the old size, and the listener's fit then notifies every reader at once.
- **A crossing** (a window dragged, a phone turned, full screen, a split view) changes the size once, and the map's stage remounts as any change of size makes it do today (`stageMountKey`). A phone turned steps between 150% upright and 130% sideways. A computer window made shorter than 600 px steps 200% to 150%, and under 450 px to 130%.
- **Browser zoom** (Ctrl and plus on a computer) shrinks the window in CSS px, so the fit reads it as a smaller screen. On a 1440 x 900 laptop with 200% chosen: browser zoom 150% leaves 960 x 600 and shows 200% (300% in all), 175% leaves 823 x 514 and shows 150% (262.5%), 200% leaves 720 x 450 and shows 150% (300%), 250% leaves 576 x 360 and shows 130% (325%). So a step of browser zoom can show a smaller interface size at a crossing. Past 130%, more browser zoom lays out under both floors, as it does with 130% today. The guide tells computer users who want fine steps to keep Interface size at 100% and use browser zoom. Declined: a rule that more browser zoom never shows smaller text (D-261221-002).

### 3.4 The code (D-261220-011)

- `fit.ts` holds `UI_SCALES` (now six), `UiScale`, `parseUiScale`, `uiScaleLabel`, `FIT_FLOOR`, `fitScale` and `fitNote` (the line's words). `settings.ts` re-exports the first four, so no import moves.
- `settings.ts` keeps the chosen size in today's store and names its reads `chosenUiScale()` and `useChosenUiScale()` (`setUiScale`, `applyUiScale` and `restoreUiScale` as today). Beside it, the shown size: `uiScale()`, `useUiScale()` and `subscribeUiScale()` keep their names and give the shown size, so all 55 readers stay right with no edit. `fitUiScaleTo(screen)` recomputes it, and a change calls `setBoardInterfaceScale`.
- While the display holds a page-only size (`applyUiScale`), that size shows as chosen, with no fit.

## 4. What the DM and players see

### 4.1 This device (D-261220-012 to 014, 038, 039)

- **Interface size** keeps its help: "The bars, panels and the names and marks on tokens. The map keeps its own zoom: pinch or use the wheel." Its Segmented becomes six `even` options and so takes the existing six-option rule (`globals.css`): one row from 284 px of row, three by three under it. A phone's sheet at 150% gives the row about 226 px, so three and three. Rejected: `grow`, which breaks six labels four and two.
- The chosen option stays chosen wherever the room shows another size. Rejected: checking the shown one (it would move under the user as the phone turns), and disabling what does not fit here (D-261220-002 rejected hiding for the same reason).
- **The fit line:** a `role="status"` element under the options is mounted, empty, whenever This device shows, since one inserted with its text is often not announced (VoiceOver on iOS in particular). While the shown size differs it reads "This screen is too small for 200%, so the room shows at 150%." (`fitNote`, with the two sizes filled in), and the radio group's `aria-describedby` names it only while it holds text. Segmented renders its own description only while it has one, so the element sits beside the group in ThisDevice. The text goes when the window grows or the choice changes.
- **Folded**, the group reads "200%, shown at 150%", and so does the search's value for Interface size. Otherwise both read the chosen size, as today.
- **The Menu keeps its page through a crossing.** Choosing 200% on a 1440 x 900 laptop at 100% moves the layout from 1440 to 720 px, so the Menu moves from the side panel to a sheet. The same holds on 1180 x 820 choosing 150% or 200%, back down on each, and for a window made shorter across 600 px.
  - **The page:** MenuPanel's subpage moves from `useState` to a scoped slot (`state/scope.ts` `scopeSlot`), so This device stays open in the other tree.
  - **The reset:** a scoped slot lives as long as the room, so Room clears the page when the Menu goes from open to closed, reading `panelIsOpen(local, "menu", wide)` as `useEndRevealsOnClose` does. That reader does not change as the layout crosses 900 px, so a crossing keeps the page, while closing the Menu, or moving to another side panel tab, brings it back at its root next time, as today.
  - **Focus:** the slot also holds a one-shot flag, "focus the checked Interface size radio". Two places set it, each where it computes that the layout crosses 900 px: `layout.ts`'s resize listener, and the fit after a change of the chosen size. Each compares the old and new layout width against the wide breakpoint, and sets the flag only while focus is inside the Interface size group, before it publishes. The resize case covers a crossing at an unchanged size (1440 x 900 at 150% made 1348 x 900 lays out 960 then 898.7 px wide). The intent is recorded while the old tree still holds focus, since after it unmounts focus is on the body. The remounted group focuses its checked radio and clears the flag. So every flag set is taken by the remount its crossing causes, and none needs clearing. A change of size that crosses nothing, such as any choice on a phone, sets no flag, and focus stays on the radio in the same tree.
- No new key: Ctrl and plus is the browser's zoom on a computer (3.3).

### 4.2 By device

| Window | 150% | 200% |
| --- | --- | --- |
| 320 x 568 or 360 x 740 phone | 130% (246 or 277 wide) | 130% |
| 375 x 667 phone | 150% (250 x 445): phone layout, bottom sheets | 150% |
| 390 x 844 phone | 150% (260 x 563) | 150% |
| 844 x 390 or 932 x 430 sideways | 130% (649 x 300, 717 x 331) | 130% |
| 820 x 1180 tablet | 150% (547 x 787) | 200% (410 x 590): phone layout |
| 1180 x 820 tablet | 150% (787 x 547) | 200% (590 x 410): sideways sheets, every tool on the toolbar |
| 1280 x 720 laptop window | 150% (853 x 480) | 200% (640 x 360): as 1440 x 900 |
| 1366 x 657 laptop window | 150% (911 x 438): side panel | 200% (683 x 328): sideways sheets, the DM's tools in a menu |
| 1440 x 900 laptop | 150% (960 x 600): side panel, map 600 | 200% (720 x 450): sideways sheets, every tool on the toolbar |
| 1920 x 1080 monitor | 150% (1280 x 720) | 200% (960 x 540): side panel |

Every layout in the table is at least 246 px wide and 300 tall, so each side is one the sweep measures at some size today. At 200% a laptop gets the large-phone-sideways layout: no side panel, and panels as 340 px sheets. The toolbar keeps every tool, the DM's setup tools behind Setup, and a tool's options stand in the toolbar's row where they fit it, or else in a row above it. Only a window so short that the row above would leave the map under 166 px between the bars, such as 1366 x 657, shows Select and the last tool used, with the rest in the toolbar's menu (docs/design/design-v1-tool-options.md 4.1). In a fight the turn strip takes the band under the top bar as soon as the bar runs short, before anything in it folds, on every such layout at least 380 px tall between the safe areas, and Full screen stands on the bar there while it fits.

### 4.3 The table display (D-261220-015, 016)

- Text size offers the six sizes, shown as chosen on any display, since its chrome never zooms and its marks need no layout.
- Its row takes the Volume row's pattern: the label at the start while all six fit beside it, else above them, and six buttons in one row from 6 x 52 + 5 x 8 = 352 px (`VOLUME_RADIO_MIN`), else three by three. A 1920 x 1080 TV's 560 px menu keeps one row. "Open on this device" in a 390 px window gets three and three. Rejected: `auto-fit` columns (five and one).

### 4.4 Board marks (D-261220-017, D-261221-001)

- Names, HP words, chips, badges, the HP bar, counters, pills and ruler readings follow the size shown, and the ring does not, as at 130% today. At 200% and the pin zoom a name is 24 px over a 40 px cell. The label placement (`lib/boardText.ts`) gives way as at any zoom, HP first, so a crowded map at its widest zoom shows fewer names until a pinch brings them back.
- **A pill's text fits the board, at every size.** `pillGeometry` caps a line at `screenPx(240)` and then adds padding, and the slide keeps `EDGE_PX` (4 px) on each side, so a capped pill needs more board than the cap. Today at 320 x 568 at 130% a capped name is 312 px of text in a 328 px box and needs 336 px of a 320 px board. At 150% it is 360 px in a 378 px box and needs 386 px of a 375 px board. The cap becomes the smaller of `screenPx(240)` and the visible board's width less 2 x padding, the 1.5 px stroke and 2 x `EDGE_PX`.
- **The width is a pill prop, `boardPx`**, set where the board's view is read, so drawing, single and stack placement, `pillReach` and the floor links read one cap. A test checks that a pill's drawn box equals its placed box, and a sweep screen renders a name past the cap.
- **A trap's name keeps off other traps' badges** by its drawn box, so two traps close together never touch at a larger size.

## 5. Privacy, model and versions

Nothing leaves the device. No op, permission or stored room field, so OP_VERSION and SNAPSHOT_VERSION stay. `rvtt.uiScale` and `rvtt.displayUiScale` may now hold "1.5" or "2". An older build (a desktop app not yet updated) reads either as 100%, its default. Room export and import are untouched.

## 6. What breaks, and the fix for each class

Measured by the alignment sweep at 160% and 200% on 390 x 844, 844 x 390, 820 x 1180, 1180 x 820 and 1440 x 900, at 150% on 390 x 844, 1180 x 820 and 1440 x 900, and at 200% on 1920 x 1080, plus the follow-up and settings files, `layout.e2e.ts`'s sideways steps, both reach sweeps, and a browser probe of End turn at 10 pairs and of the why line at 13. With the rule of 3.2 the width and height classes of 3.1 never arise. What is left, besides 4.1's Menu page and 4.4's pill and trap name:

1. **Sub-pixel offsets that 200% doubles past 1 px.** Each is under 0.8 px at 130% and under 1 px at 150%. Fixed at the root in each shared part, so the limit stays 1 px on screen at every size (D-261220-018):
   - `components/Checkbox.tsx`: a checkbox with help sits 1.2 px off its label's first line, on 24 screens. The box and the label's first line share one grid row, so no computed length has to match the line.
   - `components/Menu.tsx`: a group's label stands 2 px off its items.
   - Rows of one kind 2 px apart in height: Party sight's list and Floors' list, each pair differing by one layout px.
   - The recharge row's "Mark Acid Breath used" 1.1 px off its row's middle, and the admin Rooms card's long name 2 px off its column.
2. **End turn on a phone at 150% is the documented fallback** (D-261220-034, D-261221-006). The quick row fits End turn right after the HP entry, in its one-line form, else its stacked form, else not at all. Its room in layout px is 205 at 320 x 568 at 130%, 219 at 390 x 844 at 150%, 235 at 360 x 740 at 130%, 245 at 430 x 932 at 150% and 258 at 390 x 844 at 130%. The stacked form fits from 235. So at 205 and at 219 alike the quick row holds no End turn, and it is in the expanded bar's play row, as FEATURES.md says for 320 x 568 at 130%. No product change. Rejected: narrowing the HP entry below its field's least width to make room (the entry is the strip's reason to be, and it would be harder to tap at the size meant to make it easier). The checks take one rule: End turn is drawn in the quick row, or else in the play row, reached by the bar's own scroll or by Expand, and each says which it found.
3. **The tracker row's tag under its initiative box:** in a 390 px phone's sheet at 150% (226 px of panel), "Secret until its turn" runs under the box that holds the initiative. The tag cuts with an ellipsis inside its column, its whole words kept as its name (D-261220-035). The sweep missed it because no check looked inside a row's line, so a sweep screen now checks each row's state line.
4. **One row that leaves an item alone:** the playlist maker's transport row at 720 x 450 put Play alone under Shuffle, Repeat and Crossfade. Play leads the row, and the row wraps between its groups (D-261220-020).
5. **The roll's why line at large sizes: no change** (D-261220-019). The screen rule reads the window, so at 1440 x 900 at 200% it keeps the line in a 450 px layout. Measured: the line showed at 390 x 844 at 150%, 1440 x 900 at 200% and 1920 x 1080 at 200%, no card scrolled, and Roll was in reach at every pair. Rejected: a second rule out of the flow past 130% at a layout 568 px tall or less (it hid the line with no measured need), and a layout threshold alone (it would change 375 x 667 and 1280 x 720 at 130%).
6. **Test-side gaps**, no product change:
   - The edge rule read More's and the DM menu's separator as a row 20 px off at 160% and 200%. Every menu draws its separators full width by design, so the helper skips `role="separator"`.
   - Steps that tap a fixed cell found it under the taller bars. Where a pair puts a cell under the chrome, the step first moves the camera to clear it.
   - Steps keyed on the screen's size expect a wide layout's chips, and at 1440 x 900 at 150% the layout is 960 px and the top bar's clock chip gives way, as designed for that width. Those steps key on the layout's width.
   - The size lists gain the new sizes, and a step finds its sizes by name, not by width.

## 7. Keyboard and screen readers

- The six options are the Segmented's radio group: arrows move and choose, as today. Each choice rescales the room at once. Where it moves the layout across 900 px, the Menu keeps This device and focus returns to the checked radio (4.1). Closing the Menu still brings it back at its root.
- The fit line's status element is there, empty, before any choice, so choosing 200% on a phone is followed by "This screen is too small for 200%, so the room shows at 150%." The group's description names the line while it holds text.
- A resize that changes the shown size says nothing unless This device is open, where the line changes.
- Screen readers read the same tree at every size: CSS zoom changes no name, role or order. Focus rings and 44 px targets grow with the zoom.
- No key or pointer change, so the shortcut sheet and FEATURES.md's Shortcuts tables stay.
- The a11y sweep's `meta-viewport` entry stays a choice, its reason now "scales the rest up to 150% on a phone held upright and 200% on a tablet or a computer".

## 8. Performance

`fitScale` is a few comparisons per resize. A crossing remounts the stage once, as a change of size does today. Nothing grows.

## 9. Tests

- **Unit:** `fit.test.ts` (each row of 4.2's table, the thresholds, section 11's cases, no window, `fitNote`'s words), `fit.prop.test.ts` (3.2's properties), `layout.test.ts` (the steady size in screen px keeps the fitted size while typing, `readSteady()` never notifies, a crossing notifies once), `settings.test.ts` ("1.5" and "2" parse, "1.6", "1.50001" and "3" read as 1, the display's page-only size takes no fit), `menuPage.test.ts` (the page through a crossing, the reset on close, the focus flag), `summaries.test.ts` and `search.test.ts`, `Pill.test.ts` (a capped name at 320 px at 130%, 375 px at 150%, 493 px at 200% and the display's 390 px window at 200%, with its drawn geometry equal to its placed box), `nameLayer.test.ts` (trap names against badges at 150% and 200%) and the tracker row's test.
- **E2E:** `alignment-large.e2e.ts` (`f4-c1` to `f4-c4`: 390 x 844 at 150%, then 1180 x 820, 1440 x 900 and 1920 x 1080 at 200%), `f4-tracker-rows` and `f4-pill-cap` in the sweep at every pair, `layout.e2e.ts` (`f4-a` for This device and `f4-b` for a resize across 600 px and 900 px), `reach.e2e.ts` and `reach-player-150.e2e.ts` (End turn in the quick row or the play row, and which), and `f4-display` in `display.e2e.ts` for the Text size row.
- **Mutation checks:** the width floor alone fails the sideways rows. Without the 130% bottom, 300 x 600 at 200% shows 115% and 480 x 320 at 150% shows 100%. `>` for `>=` fails the 450 and 600 px tall rows. Checking the shown radio, a `useState` page in MenuPanel, or a slot Room never resets, fails the This device case. A fit inside `readSteady()` fails the no-notify check. The cap without the board's width fails each of `Pill.test.ts`'s boards.

## 10. UI checklist

- **Loading:** nothing new is slow. A crossing redraws the map as a change of size does today, with the stage's own loading state.
- **Keys and focus:** no new key. Focus stays on the radio through a change of size, and returns to the checked radio when the Menu moves between the side panel and a sheet. A closed Menu reopens at its root.
- **Screen readers:** the line is a polite status, mounted empty before any choice. The radios are named by their percentages.
- **Large interface sizes:** every changed screen is measured at 390 x 844 at 150%, 1440 x 900 at 200% and 1920 x 1080 at 200%, beside the usual 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%.
- **Words shown:** "85%", "100%", "115%", "130%", "150%", "200%". "This screen is too small for 200%, so the room shows at 150%." (any chosen and shown pair). Folded and in search: "200%, shown at 150%". The display's Text size with the six.
- **Contrast and motion:** unchanged.

## 11. Cases

| Case | Expected | Test |
| --- | --- | --- |
| 390 x 844, 150% chosen | 150%, no line, three by three | fit.test, alignment-large (`f4-c1`) |
| 390 x 844, 200% chosen | 150%, "...so the room shows at 150%.", "200%, shown at 150%" | fit.test, layout.e2e (`f4-a`) |
| That phone turned to 844 x 390, then back | 130%, the line says 130%, then 150% | fit.test, layout.e2e (`f4-b`) |
| 375 x 667, 150% | 150% (250 x 445) | fit.test |
| 369 x 800, 150% | 130% | fit.test (threshold) |
| 320 x 568, 200% | 130% | fit.test |
| 300 x 600, 200% | 130%, though 130% breaks the width floor there | fit.test |
| 480 x 320, 150% | 130%, though 130% breaks the height floor there | fit.test |
| 300 x 600, 130% | 130%, as today | fit.test |
| 1440 x 900, 200% | 200% (720 x 450), sideways sheets, no side panel | alignment-large (`f4-c3`) |
| 1440 x 900 at 100%, This device open, 200% by keyboard | This device in a sheet, focus on 200%. Back to 100%: side panel, focus on 100% | layout.e2e (`f4-a`) |
| Made 1440 x 599, then 1440 x 449 | 150%, then 130%, map redrawn each time | fit.test (the thresholds), layout.e2e `f4-b` (590 and 440 tall) |
| Browser zoom 175% on 1440 x 900, 200% chosen | Window 823 x 514 CSS px: 150%, 262.5% in all, under the 300% at browser zoom 150% | fit.test |
| Browser zoom 200% on 1440 x 900, 200% chosen | Window 720 x 450 CSS px: 150% (480 x 300) | fit.test |
| A browser that shrinks the page for its keyboard, 390 x 844 to 390 x 400, typing | The held 390 x 844 keeps 150%, and no read notifies | layout.test |
| Thorn's turn on 390 x 844 at 150% | No End turn in the quick row, the play row's after Expand, the strip's at the top | alignment-settings (`qe-d`), reach-player-150 |
| A capped pill name on a 375 px board at 150% | Box and edge room inside the board | Pill.test |
| Roll waiting, 1440 x 900 at 200% | Why line shown (a 900 px screen) | measured once, no step asserts it. alignment-large measures the card |
| Menu closed and opened again, or another side panel tab and back | The Menu's root, as today | menuPage.test, layout.e2e (`f4-a`) |
| A capped name drawn on a 320 px board at 130% | Drawn box equals placed box, inside the board | Pill.test, `f4-pill-cap` |
| Table display in a 390 px window at 200% | 200% marks, buttons three by three | display.e2e (`f4-display`) |
| `rvtt.uiScale` "2" read by an older build | 100% | settings.test (today's rule) |
| `rvtt.uiScale` "1.6" or "1.50001" | 100% | settings.test |
| 200%, then 150% chosen on a 390 px phone | Line goes, summary "150%" | layout.e2e (`f4-a`) |
| This device open while the window crosses 600 px tall | Line appears or goes, said politely, and the status that holds the line at 1440 x 900 made 590 tall came into the page empty | layout.e2e (`f4-b`) |
| Checkbox with help at 200% | Within 1 px of its first line | alignment-large |
| Playlist maker at 1440 x 900 at 200% | Play leads, no item alone | alignment-large |
| This device's size radio focused, window 1440 x 900 at 150% made 1348 x 900, then back | This device stays open, focus on the checked radio both ways, no flag left after the next frame | menuPage.test, layout.e2e (`f4-b`) |
| 390 x 844 phone: choose 200%, close This device, reopen it | No flag left, focus not moved to the size radio | menuPage.test, layout.e2e (`f4-a`) |
| A screen reader choosing 200% on a phone | Hears the line | layout.e2e (`f4-a`, status mounted first) |

## 12. Decisions

The ones that carry the rule, with what was rejected. The rest of D-261220-004 to 039 are named where they apply above.

- **D-261220-001, 004** Six sizes, the fifth 150%, not 160% (3.1). Rejected: 160% (it would lower the width floor for the most common phone), 140% (390 px phones get less than 150%).
- **D-261220-002, 005, 006, 008** A size past 130% shows the largest size that keeps both swept floors, and never under 130%. Rejected: lowering a floor, stepping down to 100%.
- **D-261220-009, 010** Only the six sizes, no hysteresis. Rejected: a fitted zoom such as 156%, holding a size a few px past its line.
- **D-261220-011** `uiScale()` keeps its name and gives the size shown, and `chosenUiScale()` is new. Rejected: renaming 55 reads that already mean the size shown.
- **D-261220-012, 013** The chosen option stays chosen, and a status line says what shows. Rejected: checking the size shown, disabling what does not fit.
- **D-261220-014** Six even options, three by three under 284 px. Rejected: `grow`, a select.
- **D-261220-015, 016** The display's Text size takes the six sizes and no fit, in one row from 352 px, else three by three.
- **D-261220-017** Board marks follow the size shown, the ring excepted. Rejected: capping marks at 130%.
- **D-261220-018** Sub-pixel offsets are fixed in their shared parts, and the limit stays 1 px on screen. Rejected: a limit in layout px.
- **D-261220-019** The roll's why line stays as it is. D-261220-020, the playlist maker's Play leads its row. D-261220-033, at 200% a laptop gets the sideways-sheets layout, not the side panel.
- **D-261220-026, 027** No new key. Home, Join, /docs and the guide stay unzoomed. Rejected: a key to step the size, zooming those pages (a pinch works there). 027 is superseded by D-261222-540 and 541 for Home, Join and the DM link pages, which take the size. /docs, the guide, the server admin page and a table display's setup stay unzoomed.
- **D-261220-029, 030, 031** The fit reads the steady window, runs only in the resize listener and on a change of the chosen size, and shows the chosen size with no window. Rejected: fitting in `readSteady()` (it runs in render), each reader fitting on its own.
- **D-261220-032** The stored values are "1.5" and "2". "1.6" is never shipped, so it reads as 100%.
- **D-261220-034, D-261221-006** End turn on a 390 px phone at 150% takes the documented fallback, with no product change.
- **D-261220-035** The tracker's tag cuts inside its column. Rejected: wrapping it under the box, dropping it on narrow panels.
- **D-261220-038** The Menu's subpage and a one-shot focus flag live in a scoped slot, so This device survives the side panel to sheet swap. Only a computed 900 px crossing sets the flag. Rejected: leaving it (choosing 200% on a laptop would drop the user at the Menu's root with focus lost), a slot never reset (the Menu would reopen on its last page).
- **D-261220-039** The fit line's status element is mounted, empty, whenever This device shows. Rejected: mounting it with its text.
- **D-261221-001** A pill's text cap is the smaller of `screenPx(240)` and the visible board less padding, stroke and edge room, at every size, through a `boardPx` prop. Rejected: passing the width to placement only, a cap only past 130%, a smaller fixed cap.
- **D-261221-002** A step of browser zoom may show a smaller interface size at a crossing. Rejected: a rule that more browser zoom never shows smaller text (six fixed sizes step 1.15x to 1.33x while browser zoom steps about 1.1x, and `devicePixelRatio` folds browser zoom into the screen's own ratio, so the room cannot tell them apart).

## As built

Built in lanes: A (the rule and the setting), B (board marks), C (the tracker tag), F (shared parts at 200%), D (CSS and sweeps) and E (these docs). Where the build went its own way:

- **Lane A, the rule and the setting.** Three commits: the six sizes and the fit (`fit.ts`, `settings.ts`, `layout.ts`), This device's line with the Menu's page and focus, and the display's Text size row.
  - The 900 px crossing is compared in one place, `fitUiScaleTo` in `settings.ts`, which `setUiScale` and `layout.ts`'s resize listener both call, and which tells crossing listeners (`subscribeWideCrossing`) before the size is published (D-261221-020). `applyUiScale` and `restoreUiScale` call it too, so a page-only size takes no fit.
  - The Menu's page and focus flag live in `panels/menuPage.ts`, a module of its own, so Room reads the slot without pulling in the lazily loaded MenuPanel (D-261221-021). Its test is beside it.
  - The remounted size group focuses its checked radio one animation frame after it mounts, since the panel's subpage focus moves focus to the page title after the Menu publishes its header (D-261221-022).
  - A Menu that closes also drops an untaken focus flag with its page, for a crossing that leaves another panel in the sheet, which remounts no group (D-261221-023).
  - `fit.ts` also holds `fitSummary` ("200%, shown at 150%"), shared by the folded group and the search's value (D-261221-024).
  - The display's Text size row is a flex row like Volume's, its buttons' box the container, and `.rvtt-display-sizes` in `globals.css` sets only the columns (six, or three under 352 px) (D-261221-025). The row's class belonged to lane D in the design and moved to lane A, so A never waited on D.
  - The mutation check on `fit.ts` killed 9 of 11 mutants. The two that survive are equivalent: `>` for `>=` on the width, which no whole number of px can tell apart (369.2 and 492.3 are never met exactly), and a floating point floor.
  - At 150% on a 390 px phone, This device's Features row title cut to "Featu…", as it did at 320 x 568 at 130%. Lane F fixed it (below).
- **Lane B, board marks.** `boardPx` is the board's width in screen px, the canvas less the bar insets, carried by `BoardViews`, `IsoGround` (a new `boardPx` field) and `IsoNames`, and independent of pan and pinch. Every pill geometry function (`drawnBox`, `clearOfMarkers`, `placeEnds`, `trapNamePill`, `trapNameMarkers`, `areaNameRoom`, `ghostTagStands` and `pillObstacles`) takes it after `scale`. The compiler found more callers than the design listed: `canvas/Stage.tsx`, `canvas/relief/IsoBoard.tsx`, `context.ts`, `stand.ts`, `canvas/dragTag.ts`, `canvas/boardView.ts`, `features/floors/LinkLayer.tsx` and `features/measure/TurnStartLayer.tsx`.
  - Top-down trap names had no badge rule at all, though the design assumed one, so one was added. A wire or door name tries under its badge, then over it, each centered then leaning, and a square's name tries its existing spots, keeping the first that meets no other trap's badge (D-261221-040). Rejected: shrinking the name, a bigger fixed offset.
- **Lane C, the tracker tag.** The secret tag uses `Tag`'s `cut="100%"`, so its whole words stay in the page and in its title (D-261221-041). Rejected: wrapping it under the box (D-261220-035).
- **Lanes B and C, measuring.** Neither measured alignment in a browser, since no sweep pair at 150% or 200% existed until lane D. Unit tests cover their geometry.
- **Review fixes (lane A).** The fit line and its gap come a frame after This device's status mounts, so a remount across 900 px still announces it, and `f4-b` marks each status as it enters the page and checks it came in empty. A focus flag no remount took is dropped by the group still standing on its side, after that group's next render, which follows React's commit and not a timer. A lone trap skips the name spot search, since with no other trap's badge the first spot always won. A test keeps a square trap's name over its top edge off another trap's badge at 150%.
- **Lane F, shared parts at 200%.** One commit for each class. Where the cause was not the design's guess:
  - **Checkbox.** The 22 px box is taller than its 19.6 px first line, so centered on it the box rose 1.2 layout px over the row's top padding while the help met the bottom. The slot is now a band of `max(22px, 1lh)` and the label stands down by half what the band adds, both through `lh` (D-261221-060).
  - **Menu.** Items draw a clear 1 px border and group headings had none. A zoomed border is floored to whole CSS px (1 at 130% and 150%, 2 at 200%), so headings now take the same side border (D-261221-061).
  - **Party sight, Floors and other lists.** The first row had no top border, so the same flooring made it 1 px shorter. `lineAbove(first)` in `components/Row.tsx` gives every row the border, clear on the first, and the same fix covers `RowList`, the scenes list and recent handouts (D-261221-062). The Floors list lives in `features/scenes/FloorsGroup.tsx`, not `features/floors`.
  - **Recharge row.** A wrapped line holding only the 13 px numbers kept the block's 16 px strut, so the run now takes its own 13 px type (D-261221-063).
  - **Playlist maker.** Play leads, and the row is two pairs, Play with Shuffle and Repeat with Crossfade, that wrap whole (D-261221-064). **Admin Rooms card.** The row draws no border, since its clear 1 px border kept the name 1 px in from its column (D-261221-065).
  - **Features row.** Its value ends the title's line and wraps under it at the row's end, as a group's summary does, which fixed the "Featu…" cut at 390 x 844 at 150% and 320 x 568 at 130% (D-261221-066). The value was beside the chevron before.
  - Files beyond the design's list: `components/Row.tsx`, `features/scenes/FloorsGroup.tsx`, `features/scenes/SceneList.tsx`, `features/handouts/HandoutsSection.tsx` and `features/modules/FeaturesPage.tsx`, each with its test.
- **Lane D, CSS and sweeps.** The display's row class moved to lane A, so lane D's `globals.css` change is none.
  - `sweepTest(id, size, scale)` runs the sweep by pair and `atName` names it, with `FU30_AT` found by name. The End turn rule for qe-d and reach lives in a new `e2e/helpers/endTurn.ts`, since `alignmentRoom.ts` cannot import `reachRoom.ts` without its side effects (D-261221-082). qe-d expects End turn in the bar only on an upright layout, under 600 layout px wide and no wider than tall (D-261221-081). The desk clock chip must show from 1100 layout px (`chipNameMinWidth`), may give way from 900, and never under 900 (D-261221-080).
  - `alignment-large.e2e.ts` runs steps `f4-c1` to `f4-c4` (390 x 844 at 150% and a sideways tablet, a laptop and a monitor at 200%), with More at all four pairs and the shape picker where the Dice pass runs. Undo history, the group save page, join requests and Opportunity Attacks run at the phone's and the laptop's pairs (D-261221-083). `reach-player-150.e2e.ts` is new.
  - `f4-tracker-rows` and `f4-pill-cap` run at every pair. `f4-pill-cap` also checks the pill's 4 px edge room, since the 1 px line limit passed a name 0.8 px from the board's side at 320 x 568 at 130% without lane B's cap.
  - `f4-a` (a phone, then a computer and a tablet) and `f4-b` (a resize and a turned phone) are in `layout.e2e.ts`, and `f4-display` in `display.e2e.ts`. `f4-b` resizes to 590 and 440 px tall, under the 600 and 450 thresholds, which `fit.test.ts` holds exactly.
  - The 820 x 1180 sweep at 150% and 200% runs once outside CI (D-261221-005). `e2e/durations.json` gains `alignment-large` and `reach-player-150`.
- **Lane E, the docs.** The guide's picture `theme.webp` shows This device's Interface size row, so it was retaken with `scripts/guide-theme.ts` and now shows the six sizes in one row. `music-maker.webp` was retaken with `scripts/guide-music.ts` for lane F's Play-first order in the playlist maker. FEATURES.md puts the fit, the line and the Menu's page in sub-bullets under Interface size.
