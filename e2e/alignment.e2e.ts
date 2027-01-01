import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { type Locator, type Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { ROOT, waitFor } from "./harness.ts";
import { PALETTES } from "../client/lib/theme.ts";
import { alignmentLines, badgeGapsInPage, disabledLookLines, headerLines, headerPlaces, leadLines, LIMIT_PX, measureAlignment, menuWordLines, pillLines, proficiencyLines, toastLaneLines } from "./helpers/alignment.ts";
import { measureSpacing, spacingLines, type SpacingFinding } from "./helpers/spacing.ts";
import { undoSaveAlignmentTests, undoScopeAlignmentTests, alignmentFile, joinRequestAlignmentTests, noErrorsTest, opportunityAlignmentTests, roomTest, sizeTests, someSizesTest, Sweep, dmContext, markedUnit, SIZE_STEPS, ops, resetThorn, atName, openAt, pat, run, canvasAt, dmSocket, selectToken, shots, escapeAll } from "./alignmentRoom.ts";

const CASES = `
<!doctype html>
<style>
  body { margin: 0; font: 14px/1.4 sans-serif; color: #eee; background: #222; }
  * { box-sizing: border-box; }
  [data-case] { width: 330px; margin: 0 0 16px; }
  button { font: inherit; height: 44px; min-width: 44px; padding: 0 12px; border: 1px solid #888; background: #333; color: inherit; border-radius: 10px; }
  input, select { font: inherit; height: 44px; box-sizing: border-box; border: 1px solid #888; background: #111; color: inherit; }
  .chip { border-radius: 999px; }
  /* Fixed widths, so a wider fallback font cannot move a part to another line. */
  .card { background: #333; padding: 8px 10px; margin-bottom: 4px; }
  .nudge { background: #333; height: 44px; padding: 0 10px; display: flex; align-items: center; }
  .fixed { flex: none; width: 60px; overflow: hidden; white-space: nowrap; padding: 0; }
  .box { background: #333; }
  /* A name over smaller words, as client/globals.css [data-lines] sets them. */
  .over { display: flex; flex-direction: column; gap: 2px; font-weight: 600; line-height: 1.2; text-align: start; padding-block: calc((1lh - 1cap) / 2); }
  .over > span { text-box: trim-both cap alphabetic; }
  .over > :first-child { padding-bottom: calc((1lh - 1cap) / 2); }
  .over > :last-child { padding-top: calc((1lh - 1cap) / 2); }
</style>
<!-- First, so the board stays inside the window for the pill cases. -->
<div id="board" style="width: 300px; height: 160px; background: #111"></div>
<div data-case="min-width-wrap" style="display: flex; flex-wrap: wrap; gap: 8px; width: 90px">
  <button style="flex: none; width: 28px; min-width: 0; padding: 0">A</button>
  <button style="flex: none; width: 44px; min-width: 44px; padding: 0">B</button>
  <button style="flex: none; width: 60px; min-width: 60px; padding: 0">C</button>
</div>
<div data-case="kin-tall">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="height: 52px">Three</button></div>
</div>
<div data-case="kin-even">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button></div>
</div>
<div data-case="kin-icon">
  <div style="display: grid; gap: 4px"><button><svg width="16" height="16"></svg> One</button><button><svg width="16" height="16"></svg> Two</button><button style="height: 52px">Three</button></div>
</div>
<div data-case="kin-subgroup">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button><button style="height: 70px">Four<br>more</button><button style="height: 60px">Five<br>more</button></div>
</div>
<div data-case="corner-even">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; bottom: 8px">Look closer</button><button style="position: absolute; right: 8px; bottom: 8px">Reroll</button></div>
</div>
<div data-case="corner-high">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; bottom: 8px">Look closer</button><button style="position: absolute; right: 8px; bottom: 38px">Reroll</button></div>
</div>
<div data-case="corner-side-in">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; top: 8px">Drawing</button><button style="position: absolute; right: 24px; bottom: 8px">Reroll</button></div>
</div>
<div data-case="kin-lines">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="height: 64px">Three<br>more</button></div>
</div>
<div data-case="kin-held-lines">
  <ul style="list-style: none; margin: 0; padding: 0; display: grid; gap: 4px"><li><button style="display: block; width: 100%; height: auto; padding: 8px 12px">Ash<br>Not on this scene</button></li><li><button style="display: block; width: 100%">Cato</button></li><li><button style="display: block; width: 100%">Wren</button></li></ul>
</div>
<div data-case="kin-held-tall">
  <ul style="list-style: none; margin: 0; padding: 0; display: grid; gap: 4px"><li><button style="display: block; width: 100%">Cato</button></li><li><button style="display: block; width: 100%; height: 64px">Wren</button></li></ul>
</div>
<div data-case="kin-padding">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="padding-left: 20px">Three</button></div>
</div>
<div data-case="kin-gap">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button><button style="margin-top: 6px">Four</button></div>
</div>
<div data-case="kin-gap-spacer">
  <div style="display: flex; align-items: center; gap: 4px; width: 400px"><button>One</button><button>Two</button><div style="flex: 1"></div><button>Three</button></div>
</div>
<div data-case="kin-gap-fixed">
  <div style="display: flex; align-items: center; gap: 4px; width: 400px"><button>One</button><button>Two</button><div style="flex: none; width: 40px"></div><button>Three</button></div>
</div>
<div data-case="kin-group-gap">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button data-group-start style="margin-left: 6px">Three</button><button>Four</button><button data-group-start style="margin-left: 6px">Five</button></div>
</div>
<div data-case="kin-group-gap-uneven">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button data-group-start style="margin-left: 6px">Three</button><button>Four</button><button data-group-start style="margin-left: 12px">Five</button></div>
</div>
<div data-case="kin-group-gap-unmarked">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button style="margin-left: 6px">Three</button><button>Four</button></div>
</div>
<div data-case="pad-uneven">
  <div class="box" style="padding: 8px 10px 3px">Uneven room</div>
</div>
<div data-case="pad-even">
  <div class="box" style="padding: 6px 10px">Even room</div>
</div>
<div data-case="foot-uneven" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 4px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-even" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="kin-gap-lines" style="display: flex; flex-wrap: wrap; gap: 8px 24px; width: 200px"><button style="width: 80px">Party</button><button style="width: 80px">Traps</button><button style="width: 80px">Notes</button><button style="width: 80px">Log</button></div>
<div data-case="kin-gap-lines-uneven" style="display: flex; flex-wrap: wrap; gap: 8px 24px; width: 200px"><button style="width: 80px">Party</button><button style="width: 80px">Traps</button><button style="width: 80px">Notes</button><button style="width: 80px">Log</button><button style="width: 80px; margin-top: 12px">Dice</button><button style="width: 80px; margin-top: 12px">Rules</button></div>
<div data-case="foot-high" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: calc(8px + var(--pane-pad-bottom)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-scrolls-uneven" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <button>First row</button>
    <button>Second row</button>
    <button>Third row</button>
    <button>Fourth row</button>
    <button>Fifth row</button>
    <div style="margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 4px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-scrolls-even" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <button>First row</button>
    <button>Second row</button>
    <button>Third row</button>
    <button>Fourth row</button>
    <button>Fifth row</button>
    <div style="margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="row-heights">
  <div style="display: flex; align-items: center; gap: 4px"><button>Tall</button><button style="height: 40px">Short</button></div>
</div>
<div data-case="row-button-tall">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button>20</button></div>
</div>
<div data-case="row-button-short">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 40px">Name</button><button>20</button></div>
</div>
<div data-case="row-button-beside">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button>20</button><button style="height: 40px">More</button></div>
</div>
<div data-case="row-button-off">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button style="margin-top: 6px">20</button></div>
</div>
<div data-case="row-over-even">
  <div data-row-build="over" style="position: relative; display: flex"><button data-row-button="" style="flex: 1; height: auto; padding: 4px; display: grid; align-items: center"><span>Name</span><span style="min-height: 44px; display: flex; align-items: center">20/20</span></button><div style="position: absolute; right: 8px; bottom: 5px"><button>20</button></div></div>
</div>
<div data-case="row-over-off">
  <div data-row-build="over" style="position: relative; display: flex"><button data-row-button="" style="flex: 1; height: auto; padding: 4px 4px 14px; display: grid; align-items: center"><span>Name</span><span style="min-height: 44px; display: flex; align-items: center">20/20</span></button><div style="position: absolute; right: 8px; bottom: 15px"><button>20</button></div></div>
</div>
<div data-case="row-even-heights">
  <div style="display: flex; align-items: center; gap: 4px"><button>One</button><button>Two</button></div>
</div>
<div data-case="mixed-start">
  <div style="display: flex; align-items: flex-start; gap: 8px"><span style="width: 90px">Two lines of words</span><div class="box" style="width: 40px; height: 39.2px"></div><span style="align-self: center">Mid</span></div>
</div>
<div data-case="mixed-center">
  <div style="display: flex; align-items: center; gap: 8px"><span style="width: 90px">Two lines of words</span><span>Mid</span><div class="box" style="align-self: flex-start; width: 40px; height: 39.2px"></div></div>
</div>
<div data-case="lone-short" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button style="flex: 1 1 auto">Ask to search</button><button style="flex: 1 1 auto">Ask to disarm</button><button style="width: calc(100% - 2px)">Set it off</button></div>
</div>
<div data-case="squares-25">
  <div style="display: flex; flex-wrap: wrap; gap: 4px; width: 100px"><button style="width: 44px; border-radius: 25%">A</button><button style="width: 44px; border-radius: 25%">B</button><button style="width: 44px; border-radius: 25%">C</button></div>
</div>
<div data-case="circles-50">
  <div style="display: flex; flex-wrap: wrap; gap: 4px; width: 100px"><button style="width: 44px; border-radius: 50%">A</button><button style="width: 44px; border-radius: 50%">B</button><button style="width: 44px; border-radius: 50%">C</button></div>
</div>
<div data-case="edge-far"><div>First row</div><div>Second row</div><div style="padding-left: 25px">Third row</div></div>
<div data-case="edge-near"><div>First row</div><div>Second row</div><div style="padding-left: 4px">Third row</div></div>
<div data-case="edge-apart"><div>First row</div><div style="padding-left: 10px">Second row</div><div style="padding-left: 30px">Third row</div></div>
<section data-case="edge-sheet-notice"><header style="padding-left: 8px">Sound</header><div data-rvtt-modal-notices style="padding-left: 16px"><div>A notice</div></div><div style="padding-left: 16px">The body</div></section>
<section data-case="edge-sheet-header"><header style="padding-left: 8px">Sound</header><div style="padding-left: 16px">A row</div><div style="padding-left: 16px">The body</div></section>
<div data-case="edge-notice"><div>First row</div><div>Second row</div><div class="box" style="padding: 8px 12px">A notice in its own box</div></div>
<div data-case="edge-centered"><div>First row</div><div>Second row</div><div style="text-align: center">Centered words</div><button style="width: 100%">Full width</button><div>Last row</div></div>
<div data-case="edge-grid-centered"><div>First row</div><div>Second row</div><div style="display: grid; justify-items: center"><div class="box" style="width: 80px; height: 80px"></div><span style="text-align: center">Words under it</span></div><div>Last row</div></div>
<div data-case="edge-grid-own-start"><div>First row</div><div>Second row</div><div style="display: grid; justify-items: center"><span style="justify-self: start; margin-left: 6px">Words of its own</span></div><div>Last row</div></div>
<div data-case="edge-grid-slot"><div>First row</div><div>Second row</div><div style="padding-left: 6px"><span style="display: grid; justify-items: center; width: 40px"><span class="box" style="width: 40px; height: 40px"></span></span></div><div>Last row</div></div>
<div data-case="edge-centered-drift"><div>First row</div><div>Second row</div><button style="width: 100%">Full width</button><div style="padding-left: 2px">Last row</div></div>
<div data-case="edge-end"><div>First row</div><div>Second row</div><div style="display: flex; justify-content: flex-end"><input style="width: 96px"></div><div>Last row</div></div>
<div data-case="edge-group"><div>First row</div><div>Second row</div><ul style="margin: 0; padding-left: 24px"><li>A nested item</li></ul><div>Last row</div></div>
<div data-case="edge-indent"><div>First row</div><div>Second row</div><div style="padding-left: 24px">An indented row</div><div>Last row</div></div>
<div data-case="labels-inner"><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0">One</label><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0">Two</label><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0 0 0 6px">Three</label></div>
<div data-case="li-inner"><ul style="list-style: none; padding: 0; margin: 0"><li><span>One</span></li><li><span>Two</span></li><li><span style="margin-left: 6px">Three</span></li></ul></div>
<div data-case="mixed-rows"><div>Plain one</div><label style="display: flex"><span style="margin-left: 6px">Label two</span></label><div>Plain three</div></div>
<div data-case="chosen-frame" style="display: grid; gap: 12px"><div role="radiogroup" aria-label="Add from" data-kind-frame="" style="display: flex; border: 1px solid #889; border-radius: 10px; background: #334"><label style="flex: 1; text-align: center"><input type="radio" name="chosen-frame" style="position: absolute; opacity: 0">From a class</label><label style="flex: 1; text-align: center; background: #445"><input type="radio" name="chosen-frame" checked style="position: absolute; opacity: 0">Your own</label></div><div>Name</div><div>Spend an amount</div><div>Count</div></div>
<div data-case="chosen-frame-drift" style="display: grid; gap: 12px"><div role="radiogroup" aria-label="Add from" data-kind-frame="" style="display: flex; border: 1px solid #889; border-radius: 10px; background: #334; margin-left: 3px"><label style="flex: 1; text-align: center"><input type="radio" name="chosen-frame-drift" style="position: absolute; opacity: 0">From a class</label><label style="flex: 1; text-align: center; background: #445"><input type="radio" name="chosen-frame-drift" checked style="position: absolute; opacity: 0">Your own</label></div><div>Name</div><div>Spend an amount</div><div>Count</div></div>
<div data-case="chosen-option" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-option-drift" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 3px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-in-12" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 12px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-in-13" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 13px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-checked" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="position: relative; padding: 0 12px"><input type="radio" name="hits-c" style="position: absolute; inset: 0; opacity: 0; margin: 0">The creature that set it off</label><label style="position: relative; padding: 0 12px; background: #445"><input type="radio" name="hits-c" checked style="position: absolute; inset: 0; opacity: 0; margin: 0">Everyone in an area</label><label style="position: relative; padding: 0 12px"><input type="radio" name="hits-c" style="position: absolute; inset: 0; opacity: 0; margin: 0">No one</label></div>
<div data-case="chosen-current"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Hall</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><button aria-current="true" style="display: block; width: 100%; text-align: left; border: none; background: none">Open cave</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Crypt</button></div></li></ul></div>
<div data-case="chosen-current-drift"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Hall</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><button aria-current="true" style="display: block; width: calc(100% - 3px); margin-left: 3px; text-align: left; border: none; background: none">Open cave</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Crypt</button></div></li></ul></div>
<div data-case="chosen-current-controls"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid transparent"><div style="display: flex; gap: 4px"><button style="flex: 1; text-align: left; border: none; background: none">Hall</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><div style="display: flex; gap: 4px"><button aria-current="true" style="flex: 1; text-align: left; border: none; background: none">Open cave</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid transparent"><div style="display: flex; gap: 4px"><button style="flex: 1; text-align: left; border: none; background: none">Crypt</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li></ul></div>
<div data-case="chosen-bar-drift" style="padding-left: 8px"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0"><button>Hall</button><button>More</button></div></li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0 4px 3px; margin-left: -3px"><button aria-pressed="true">Open cave</button><button>More</button></div></li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0"><button>Crypt</button><button>More</button></div></li></ul></div>
<div data-case="chosen-bar-alone" style="padding-left: 8px"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0">Hall</li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0 4px 3px; margin-left: -3px"><button aria-pressed="true">Open cave</button><button>More</button></div></li><li style="padding: 4px 0">Crypt</li></ul></div>
<div data-case="chosen-mark"><div>Pin label</div><div>Linked page</div><div role="radiogroup" aria-label="Pin color" style="display: flex; gap: 4px; margin-left: -8px"><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-e5484d" checked style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid #eee; background: #222"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #e5484d"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-30a46c" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #30a46c"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-3e63dd" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #3e63dd"></span></span></label></div></div>
<div data-case="chosen-mark-drift"><div>Pin label</div><div>Linked page</div><div role="radiogroup" aria-label="Pin color" style="display: flex; gap: 4px; margin-left: -5px"><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-e5484d" checked style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid #eee; background: #222"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #e5484d"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-30a46c" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #30a46c"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-3e63dd" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #3e63dd"></span></span></label></div></div>
<div data-case="foot-pinned" style="height: 220px; overflow-y: auto; padding: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div style="position: sticky; bottom: 0; z-index: 1; background: #444; display: flex; align-items: center; gap: 12px; min-height: 72px; padding-top: 8px; margin-top: -8px; padding-bottom: 16px; margin-bottom: -16px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div>
  </div>
</div>
<div data-case="foot-pinned-uneven" style="height: 220px; overflow-y: auto; padding: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div style="position: sticky; bottom: 0; z-index: 1; background: #444; display: flex; align-items: center; gap: 12px; min-height: 72px; padding-top: 12px; margin-top: -8px; padding-bottom: 16px; margin-bottom: -16px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div>
  </div>
</div>
<div data-case="picture-drawn-row"><div style="display: flex; align-items: center; gap: 12px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div></div>
<div data-case="box-beside-button"><div style="display: flex; align-items: center; gap: 12px"><span style="flex: none; display: grid; place-items: center; width: 72px; height: 72px; border-radius: 10px; background: #444">AB</span><span style="flex: 1">Pick an icon</span><button>Use</button></div></div>
<div data-case="menu-check-note" role="menu" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div role="group" aria-label="Handouts" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">HANDOUTS</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Show a handout</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Hide Map</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">showing</span></div></div><div role="group" aria-label="Players' screens" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">PLAYERS' SCREENS</div><div role="menuitemcheckbox" aria-checked="false" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Black out players' screens</span></div><div role="menuitemcheckbox" aria-checked="true" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Follow me</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">only on Citadel gate</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Move players here</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">on Crypt</span></div></div><div role="group" aria-label="Time" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">TIME</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Start the clock</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Calendar</span></div></div></div>
<div data-case="menu-check-note-drift" role="menu" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div role="group" aria-label="Handouts" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">HANDOUTS</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Show a handout</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Hide Map</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">showing</span></div></div><div role="group" aria-label="Players' screens" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">PLAYERS' SCREENS</div><div role="menuitemcheckbox" aria-checked="false" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Black out players' screens</span></div><div role="menuitemcheckbox" aria-checked="true" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px 0 15px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Follow me</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">only on Citadel gate</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Move players here</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">on Crypt</span></div></div><div role="group" aria-label="Time" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">TIME</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Start the clock</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Calendar</span></div></div></div>
<div data-case="cards-even"><div class="card">Card one</div><div class="card">Card two</div><div class="card">Card three</div></div>
<div data-case="cards-words-drift"><div class="card">Card one</div><div class="card">Card two</div><div class="card" style="padding: 8px 13px">Card three</div></div>
<div data-case="cards-box-drift"><div class="card">Card one</div><div class="card">Card two</div><div class="card" style="padding: 8px 7px; margin-left: 3px">Card three</div></div>
<div data-case="notice-lone"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px">A notice set in</div><div>Plain four</div></div>
<div data-case="notice-lone-drift"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px; margin-left: 3px">A notice set in</div><div>Plain four</div></div>
<div data-case="notice-inner-6"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px"><span style="margin-left: 6px">A notice set in</span></div><div>Plain four</div></div>
<div data-case="notice-pad-18"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 18px">A notice set in</div><div>Plain four</div></div>
<div data-case="ul-pad"><div style="padding-left: 12px">Row one</div><div style="padding-left: 12px">Row two</div><ul style="padding-left: 14px; margin: 0; list-style: none"><li>Item</li></ul></div>
<div data-case="group-pad"><div style="padding-left: 12px">Row one</div><div style="padding-left: 12px">Row two</div><div role="group" aria-label="Grouped" style="padding-left: 16px"><span>Grouped</span></div></div>
<div data-case="group-step"><div>Row one</div><div>Row two</div><div role="group" aria-label="Grouped" style="padding-left: 12px"><span>Grouped</span></div><div>Row four</div></div>
<div data-case="edge-disclosure"><div>First row</div><div>Second row</div><div><button aria-expanded="true" style="border: none; background: none; padding: 0 0 0 20px">Folded group</button></div><div>Last row</div></div>
<div data-case="edge-separator" role="menu" style="display: grid"><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">First item</div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Second item</div><div role="separator" style="height: 2px; margin: 4px 0; background: #888"></div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Third item</div></div>
<div data-case="edge-separator-bar" role="menu" style="display: grid"><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">First item</div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Second item</div><div style="height: 2px; margin: 4px 0; background: #888"></div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Third item</div></div>
<div data-case="shift-outer">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><span style="position: relative; top: 3px"><span>Shifted words</span></span></div>
</div>
<div data-case="shift-two">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><span style="position: relative; top: 2px"><b>Shifted two</b></span></div>
</div>
<div data-case="shift-valign">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px">Plain words <span style="vertical-align: 4px">raised</span></div>
</div>
<div data-case="nudge-none"><div class="nudge"><div style="flex: 1"><span>Nudged words</span></div></div></div>
<div data-case="nudge-down"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: 1.5px">Nudged words</span></div></div></div>
<div data-case="nudge-up"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: -1.5px">Nudged words</span></div></div></div>
<div data-case="nudge-1-4"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: 1.4px">Nudged words</span></div></div></div>
<div data-case="nudge-transform"><div class="nudge"><div style="flex: 1"><span style="transform: translateY(3px)">Nudged words</span></div></div></div>
<div data-case="valign-down-3"><div class="nudge"><div style="flex: 1"><span style="vertical-align: -3px">Nudged words</span></div></div></div>
<div data-case="valign-up-1-4"><div class="nudge"><div style="flex: 1"><span style="vertical-align: 1.4px">Nudged words</span></div></div></div>
<div data-case="font-rounding">
  <div class="box" style="height: 54.96px; padding: 15px 10px; font-size: 20.8px; line-height: 24.96px"><span><span>A zoomed title</span></span></div>
</div>
<div data-case="placed-sole">
  <button style="position: relative; width: 120px"><span style="position: absolute; left: 10px; top: 2px; height: 20px">Placed</span></button>
</div>
<div data-case="placed-badge">
  <button style="position: relative; width: 120px">Words<span style="position: absolute; right: 0; top: 0; width: 10px; height: 10px; background: red"></span></button>
</div>
<div data-case="baseline-row">
  <div style="display: flex; align-items: baseline; gap: 8px"><span style="font-size: 24px">30</span><span>of 38 HP</span></div>
</div>
<div data-case="picture">
  <button style="display: flex; align-items: center; justify-content: center"><span role="img" aria-label="Armor Class 12" style="display: block; height: 30px; padding-top: 2px; line-height: 12px">12</span></button>
</div>
<div data-case="open-disclosure">
  <ul style="margin: 0; padding: 0; list-style: none"><li class="box" style="padding: 4px 8px 20px"><button aria-expanded="true" style="border: none">Ability scores</button><p style="margin: 0">Wisdom 18</p></li></ul>
</div>
<div data-case="own-line" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; gap: 8px"><input style="width: 100px"><input style="width: 100px"><div style="flex-basis: 100%">A hint under the row</div></div>
</div>
<div data-case="radio-wrap" style="width: 200px">
  <div role="radiogroup" aria-label="Zone" style="display: flex; flex-wrap: wrap; gap: 4px"><label class="box" style="padding: 12px">Squares</label><label class="box" style="padding: 12px">Trip wire</label><label class="box" style="padding: 12px">Door</label></div>
</div>
<div data-case="heading-above" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px"><h3 style="flex: 1 1 auto; margin: 0; font-size: 13px">DIFFERENT FROM D&amp;D BEYOND (1)</h3><button>Overwrite all</button></div>
</div>
<div data-case="sentence-above" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px"><p style="margin: 0">D&amp;D Beyond says 16.</p><button>Overwrite with Wisdom 16</button></div>
</div>
<div data-case="scrolled-hidden">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><div style="height: 20px; overflow: hidden">The first line shows<br>a second line is cut<br>and a third</div></div>
</div>
<div data-case="tick-dropped">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <input type="checkbox" style="width: 22px; height: 22px; margin: 2px 0 0; flex: none">
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4">AC 12, now 15</span><span style="font-size: 13px; line-height: 1.4">Worked out from the armor. Check it against the sheet before you apply it.</span></span>
  </label>
</div>
<div data-case="tick-on-first-line">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">AC 12, now 15</span><span style="font-size: 13px; line-height: 1.4">Worked out from the armor. Check it against the sheet before you apply it.</span></span>
  </label>
</div>
<div data-case="tick-zoomed" style="zoom: 1.3; width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">A creature steps onto it</span><span style="font-size: 13px; line-height: 1.4">A trap on squares goes off at least one way.</span></span>
  </label>
</div>
<div data-case="tick-wrapped" style="width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">A Dexterity save at the end of each of its turns ends it</span><span style="font-size: 13px; line-height: 1.4">Rolled for each creature it holds.</span></span>
  </label>
</div>
<div data-case="choices-first-row" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 44px">Skill</span>
  <div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div>
</div>
<div data-case="choices-first-row-off" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 20px">Skill</span>
  <div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div>
</div>
<div data-case="choices-in-block" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 44px">Skill</span>
  <div style="container-type: inline-size; width: 184px"><div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div></div>
</div>
<div data-case="choices-in-block-off" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 20px">Skill</span>
  <div style="container-type: inline-size; width: 184px"><div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div></div>
</div>
<div data-case="tick-wrapped-middle" style="width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 2lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4">A Dexterity save at the end of each of its turns ends it</span><span style="font-size: 13px; line-height: 1.4">Rolled for each creature it holds.</span></span>
  </label>
</div>
<div data-case="name-control-wrapped" style="width: 220px">
  <div style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; column-gap: 12px">
    <svg width="48" height="48" style="display: block; margin-top: 0px"></svg>
    <div style="display: grid; gap: 4px; padding-top: 10.5px"><h3 style="margin: 0; font-size: 22px; line-height: 27px"><button style="display: inline; height: auto; margin: -8px 0; padding: 8px 22px 8px 0; border-radius: 0; background: transparent; border: none; font: inherit; text-align: left">Adult White Dragon</button></h3><span style="font-size: 13px; line-height: 20px">Monster, CR 13</span></div>
  </div>
</div>
<div data-case="name-control-middle" style="width: 220px">
  <div style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; column-gap: 12px">
    <svg width="48" height="48" style="display: block; margin-top: 3px"></svg>
    <div style="display: grid; gap: 4px; padding-top: 0px"><h3 style="margin: 0; font-size: 22px; line-height: 27px"><button style="display: inline; height: auto; margin: -8px 0; padding: 8px 22px 8px 0; border-radius: 0; background: transparent; border: none; font: inherit; text-align: left">Adult White Dragon</button></h3><span style="font-size: 13px; line-height: 20px">Monster, CR 13</span></div>
  </div>
</div>
<div data-case="zoom-narrow" style="zoom: 1.3"><div role="button" style="display: flex; align-items: center; justify-content: center; width: 10.5px; height: 60px; border-top: 40px solid #888"><span style="width: 4px; height: 6px; background: #eee"></span></div></div>
<div data-case="zoom-narrow-off" style="zoom: 1.3"><div role="button" style="display: flex; align-items: flex-start; justify-content: center; width: 10.5px; height: 60px; border-top: 40px solid #888"><span style="width: 4px; height: 6px; margin-top: 5px; background: #eee"></span></div></div>
<div data-case="name-over-line"><button style="display: flex; align-items: center; height: auto; min-height: 44px; padding-top: 6px; padding-bottom: 6px"><span class="over" data-lines=""><span>Restrained</span><span style="font-size: 13px; font-weight: 400; line-height: 1.4">Until the end of the turn</span></span></button></div>
<div data-case="name-over-line-low"><button style="display: flex; align-items: center; height: auto; min-height: 44px; padding-top: 9px; padding-bottom: 6px"><span class="over" data-lines=""><span>Restrained</span><span style="font-size: 13px; font-weight: 400; line-height: 1.4">Until the end of the turn</span></span></button></div>
<div data-case="hidden-row"><div data-bar-row="play" style="display: none"><button>Attach</button></div></div>
<div data-case="label-alone" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 0">DC</label>
    <div style="flex: 1 1 160px; min-width: 0; display: flex; justify-content: flex-end"><input style="width: 96px"></div>
  </div>
</div>
<div data-case="label-beside" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 0">DC</label>
    <div style="flex: 1 1 auto; min-width: 0; display: flex; justify-content: flex-end"><input style="width: 96px"></div>
  </div>
</div>
<div data-case="sentence-stacked" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px">
    <div style="flex: 1 1 180px; min-width: 0"><p style="margin: 0">Nothing left.</p></div>
    <button>Undo setup</button>
  </div>
</div>
<div data-case="label-stacked" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 min(110px, 40%); min-width: 0">It lasts</label>
    <div style="flex: 1 1 160px; min-width: 0; display: flex; justify-content: flex-end"><div style="min-width: 100%; max-width: 160px; display: flex; gap: 8px; align-items: center; justify-content: flex-end"><select style="flex: 1; min-width: 0; width: 100%"><option>Until the start of the next turn</option></select></div></div>
  </div>
</div>
<div data-case="label-room" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 120px; min-width: 0">Rounds</label>
    <input style="flex: none; width: 140px">
  </div>
</div>
<div data-case="label-held" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 60px; min-width: 60px">Thorn</label>
    <span style="min-width: 50px"></span>
    <input style="flex: none; width: 160px">
  </div>
</div>
<div data-case="label-not-held" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 60px">Thorn</label>
    <span></span>
    <input style="flex: none; width: 160px">
  </div>
</div>
<div data-case="remove-alone" style="width: 300px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <input style="width: 120px" value="2d10"><select style="width: 150px"><option>Poison</option></select><button aria-label="Remove this damage">x</button>
  </div>
</div>
<div data-case="remove-held" style="width: 300px">
  <div style="display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px">
    <div style="display: flex; flex-wrap: wrap; gap: 8px"><input style="width: 120px" value="2d10"><select style="width: 150px"><option>Poison</option></select></div>
    <button aria-label="Remove this damage">x</button>
  </div>
</div>
<div data-case="picture-alone" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <span style="flex: none; width: 100px; overflow: hidden; white-space: nowrap">Armor Class and hit points</span><span style="flex: 1 0 70px; min-width: 0; overflow: hidden; white-space: nowrap">Speed and senses</span><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg>
  </div>
</div>
<div data-case="picture-under-name" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <span style="flex: 1 1 190px; min-width: 0">Speed</span><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg>
  </div>
</div>
<div data-case="fu41-c-unnamed-pictures" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <svg width="16" height="44" viewBox="0 0 16 44" style="flex: none; margin-right: 174px"><rect width="16" height="44" fill="#aaa"/></svg><button style="flex: none; width: 60px">On</button><button style="flex: none; width: 60px">Off</button>
  </div>
</div>
<div data-case="icon-label-alone" style="width: 300px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg><span style="flex: 1 1 240px; min-width: 0">Light</span><button style="flex: none; width: 60px">On</button><button style="flex: none; width: 60px">Off</button>
  </div>
</div>
<div data-case="reach-over"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-high"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; align-content: start; height: 60px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-painted"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-wrapped"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; width: 130px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto; display: flex; align-items: center"><span style="flex: none; width: 60px">Pat</span><button style="flex: none; width: 60px; padding: 0; margin: -12px 0; border: none; background: none">Edited</button></span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-line"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><div style="flex: none; margin: -12px 0"><div data-line="" style="display: flex; align-items: center"><button style="border: none; background: none">Edit</button></div></div></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-line-high"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; align-content: start; height: 60px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><div style="flex: none; margin: -12px 0"><div data-line="" style="display: flex; align-items: center"><button style="border: none; background: none">Edit</button></div></div></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="hint-high">
  <div style="height: 44px; padding: 6px 10px; background: #333; overflow: hidden"><div style="font-size: 13px; line-height: 1.4; white-space: nowrap">Drag to measure. Tap to add a waypoint.</div></div>
</div>
<div data-case="hint-centered">
  <div style="height: 44px; padding: 6px 10px; background: #333; overflow: hidden; display: grid; align-content: center"><div style="font-size: 13px; line-height: 1.4; white-space: nowrap">Drag to measure. Tap to add a waypoint.</div></div>
</div>
<div data-case="summary-under" style="width: 214px">
  <button style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; align-content: center; column-gap: 8px; width: 214px; height: auto; min-height: 48px; padding: 14.4px 0; border: none; border-radius: 0; background: none; text-align: left">
    <span style="display: flex; align-items: center; height: 19.2px"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#aaa"/></svg></span>
    <span style="display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; min-width: 0"><span style="flex: none; width: 150px; overflow: hidden; white-space: nowrap; font-size: 16px; font-weight: 700; line-height: 1.2">Save</span><span style="flex: none; width: 40px; margin-left: auto; overflow: hidden; white-space: nowrap; text-align: right; font-size: 13px; line-height: 1.4">None</span></span>
  </button>
</div>
<div data-case="summary-under-high" style="width: 214px">
  <button style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; align-content: center; column-gap: 8px; width: 214px; height: auto; min-height: 48px; padding: 10px 0 18.8px; border: none; border-radius: 0; background: none; text-align: left">
    <span style="display: flex; align-items: center; height: 19.2px"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#aaa"/></svg></span>
    <span style="display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; min-width: 0"><span style="flex: none; width: 150px; overflow: hidden; white-space: nowrap; font-size: 16px; font-weight: 700; line-height: 1.2">Save</span><span style="flex: none; width: 40px; margin-left: auto; overflow: hidden; white-space: nowrap; text-align: right; font-size: 13px; line-height: 1.4">None</span></span>
  </button>
</div>
<div data-case="value-on-baseline" style="width: 260px">
  <button style="display: flex; align-items: center; width: 260px; min-height: 64px; padding: 0; border: none; border-radius: 0; background: none; text-align: left"><span style="flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 12px"><span style="font-size: 28px; font-weight: 700; line-height: 1.2">Uses</span><span style="font-size: 14px; line-height: 1.27">None yet</span></span></button>
</div>
<div data-case="value-on-baseline-high" style="width: 260px">
  <button style="display: flex; align-items: center; width: 260px; min-height: 64px; padding: 0 0 8px; border: none; border-radius: 0; background: none; text-align: left"><span style="flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 12px"><span style="font-size: 28px; font-weight: 700; line-height: 1.2">Uses</span><span style="font-size: 14px; line-height: 1.27">None yet</span></span></button>
</div>
<div data-case="icon-over-words">
  <button style="display: flex; align-items: flex-start; column-gap: 8px; height: 44px; padding: 0 12px; border: none; box-sizing: border-box"><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none; margin-top: 4px"><rect width="16" height="16" fill="#aaa"/></svg><span style="margin-top: 22px; font-size: 13px; line-height: 18px; white-space: nowrap">Attach</span></button>
</div>
<div data-case="chips-wrap" style="width: 200px">
  <div role="group" aria-label="On a fail" style="display: flex; flex-wrap: wrap; gap: 4px"><button class="chip">Poisoned</button><button class="chip">Blinded</button><button class="chip">Restrained</button></div>
</div>
<div data-case="buttons-wrap" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><button>Set it off</button></div>
</div>
<div data-case="buttons-pair" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><div data-line="" style="display: flex; flex-wrap: wrap; gap: 4px"><button>Set</button><button>Undo</button></div></div>
</div>
<div data-case="buttons-pair-one" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><div data-line="" style="display: flex; flex-wrap: wrap; gap: 4px"><button>Set it off</button></div></div>
</div>
<div data-case="buttons-share" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button style="flex: 1 1 auto">Ask to search</button><button style="flex: 1 1 auto">Ask to disarm</button><button style="flex: 1 1 auto">Set it off</button></div>
</div>
<div data-case="kind-dragging" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px">
    <span class="fixed">Carrying</span><button class="fixed">Lantern</button><button class="fixed">Put down</button><span class="fixed">Dragging</span><button class="fixed">Prisoner</button><button class="fixed">Let go</button>
  </div>
</div>
<div data-case="kind-rows" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: grid; gap: 4px">
    <div style="display: grid; grid-template-columns: 72px minmax(0, 1fr); align-items: center"><span>Carrying</span><div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Lantern</button><button>Put down</button></div></div>
    <div style="display: grid; grid-template-columns: 72px minmax(0, 1fr); align-items: center"><span>Dragging</span><div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Prisoner</button><button>Let go</button></div></div>
  </div>
</div>
<div data-case="kind-carrying-only" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: flex; align-items: center; gap: 4px"><span>Carrying</span><button>Lantern</button></div>
</div>
<div data-case="windows">
  <div role="dialog" aria-label="Thorn actions" aria-labelledby="w1" style="border: 1px solid #888; height: 120px; overflow: hidden"><div style="padding: 4px 12px; height: 100%; overflow: auto">
    <div data-sticky-header style="display: flex; align-items: center; margin: -4px -12px 0; padding: 4px 12px 0; min-height: 48px"><strong id="w1" style="flex: 1; line-height: 1.2">Thorn</strong><button aria-label="Close">x</button></div>
  </div></div>
  <div role="dialog" aria-label="Goblin actions" aria-labelledby="w2" style="border: 1px solid #888; height: 120px; overflow: hidden; margin-top: 8px"><div style="padding: 4px 12px; height: 100%; overflow: auto">
    <div data-sticky-header style="display: flex; align-items: center; margin: -4px -12px 0; padding: 6px 12px 2px; min-height: 52px; box-sizing: border-box"><strong id="w2" style="flex: 1; line-height: 1.2">Goblin</strong><button aria-label="Close">x</button></div>
  </div></div>
  <div role="dialog" aria-label="Edit trap" aria-labelledby="w3" style="border: 1px solid #888; padding: 4px 12px; margin-top: 8px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w3" style="flex: 1; line-height: 1.2">Hidden Pit</strong><button aria-label="Close">x</button></div>
  </div>
</div>
<div data-case="windows-two-line" style="width: 220px">
  <div role="dialog" aria-label="Lizard actions" aria-labelledby="w4" style="border: 1px solid #888; padding: 4px 12px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w4" style="flex: 1; line-height: 1.2">Gigantic Armored Riding Lizard</strong><button aria-label="Close">x</button></div>
  </div>
  <div role="dialog" aria-label="Lizard actions, title set high" aria-labelledby="w5" style="border: 1px solid #888; padding: 4px 12px; margin-top: 8px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w5" style="flex: 1; align-self: flex-start; line-height: 1.2">Gigantic Armored Riding Lizard</strong><button aria-label="Close">x</button></div>
  </div>
</div>
<div data-case="toasts" style="position: relative; width: 390px; height: 300px">
  <div style="position: absolute; left: 82px; right: 8px; top: 0; display: flex; flex-direction: column; gap: 8px"><div data-alert="rolls" style="display: contents"><section style="height: 60px; background: #333">Trip Wire went off</section></div></div>
  <div style="position: absolute; top: 72px; left: 12px; right: 12px"><div data-toast="" style="background: #444; height: 44px">Trip Wire went off: Thorn.</div></div>
</div>
`;

/** pl3-0: the helper on drawn cases, which needs no room. */
export function helperTest(): void {
  test("fu41-c-optional-race. optional measurement survives roots disappearing after the visible count", async () => {
    const absent = { count: async () => 0, or() { return this; } };
    const vanished = {
      filter() { return this; }, count: async () => 1,
      evaluateAll: async (fn: (roots: never[], options: unknown) => unknown, options: unknown) => fn([], options),
      locator: () => absent, and: () => absent,
    } as unknown as Locator;
    const sweep = new Sweep("fu41-c-optional-race", false);
    const page = { locator: () => absent } as unknown as Page;
    await sweep.measure(page, "optional", vanished, { optional: true });
    assert.deepEqual(sweep.lines, []);
    await assert.rejects(() => sweep.measure(page, "required", vanished), /no roots matched/);
  });
  test("fu52-badge. a trap name with no words matches no pill, and a name matches the pills that start with it", () => {
    const box = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });
    const node = (r: ReturnType<typeof box>) => ({ isVisible: () => true, getAbsoluteOpacity: () => 1, getClientRect: () => r });
    const pill = (words: string) => ({ ...node(box(40, 0, 60, 20)), getTag: () => ({ ...node(box(40, 0, 60, 20)), pointerDirection: () => "down" }), getText: () => ({ ...node(box(40, 0, 60, 20)), text: () => words }) });
    const stage = { container: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }) }), find: (s: string) => (s === "Circle" ? [node(box(90, 5, 20, 20))] : [pill("Spike pit"), pill("Needle")]) };
    const g = globalThis as unknown as { Konva?: unknown };
    const was = g.Konva;
    g.Konva = { stages: [stage] };
    try {
      assert.deepEqual(badgeGapsInPage([20, [""]]), [], "an empty name is no prefix of a pill");
      assert.deepEqual(badgeGapsInPage([20, ["  "]]), []);
      assert.deepEqual(badgeGapsInPage([20, ["Spike pit"]]).map((b) => b.text), ["Spike pit"]);
      assert.deepEqual(badgeGapsInPage([20, ["", "Needle"]]).map((b) => b.text), ["Needle"], "an empty name beside a real one adds nothing");
    } finally {
      g.Konva = was;
    }
  });
  test("fu41-c-font. unbundled glyphs fit their frame at 130% while clipped frames still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<div id="fallback" style="font:20px/2 monospace;color:#eee;background:#222;padding:20px;zoom:${scale}">${markedUnit("prof", "HMMMM", { style: "padding:4px" })}</div>`);
        const root = page.locator("#fallback");
        assert.deepEqual(await proficiencyLines(root, "fu41-c-font"), []);
        await root.locator("[data-proficiency-mark]").evaluate((node) => {
          (node as unknown as { style: { cssText: string } }).style.cssText += ";display:inline-block;height:2px;padding:0;text-box:normal";
        });
        assert.match((await proficiencyLines(root, "fu41-c-clipped-font")).join("\n"), /crosses its own words/);
      }
    } finally {
      await page.close();
    }
  });
  test("fu41-c-roots. missing selectors fail both measurement helpers unless explicitly optional", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent('<div id="present">Measured words</div>');
      for (const measure of [measureAlignment, measureSpacing]) {
        await assert.rejects(() => measure(page.locator("#presnet")), /no roots matched/);
        assert.deepEqual(await measure(page.locator("#presnet"), { optional: true }), []);
        assert.deepEqual(await measure(page.locator("#present")), []);
      }
    } finally {
      await page.close();
    }
  });
  test("lk1-disabled-look. an off control with bright or faded words fails, a select the browser's own sheet fades included, and a checkbox or radio whose label draws bright, hidden under it or not, while dim words, wordless controls, dim labels, a field's heading, the two marks and a readonly mark on a state inside a control pass", async () => {
    const page = await dmContext.newPage();
    const dim = PALETTES.dark.textDisabled;
    const bright = PALETTES.dark.text;
    try {
      await page.setContent(`<div id="look" style="font:14px/20px sans-serif;background:#222">
        <button disabled style="color:${dim}">Roll</button>
        <fieldset disabled style="border:0;margin:0;padding:0"><button style="color:${dim}">Half</button><input value="12" style="color:${dim}"></fieldset>
        <div role="menuitem" aria-disabled="true" style="color:${dim}">Advantage</div>
        <button disabled style="color:${bright}"><svg width="16" height="16"><rect width="16" height="16"/></svg></button>
        <label style="position:relative;color:${dim}"><input type="checkbox" disabled style="position:absolute;inset:0;opacity:0">Secret</label>
        <button disabled data-disabled-look="busy" style="color:${bright}">Send</button>
        <button disabled data-disabled-look="readonly" style="color:${bright}">Pip</button>
        <button disabled style="color:${dim}">Seraphina <span data-disabled-look="readonly" style="color:${bright}">Unconscious</span></button>
        <select disabled aria-label="Skill" style="color:${dim};opacity:1"><option>Stealth</option></select>
        <label style="color:${dim}"><input type="checkbox" disabled>Players see the DC</label>
        <label style="position:relative;color:${dim}"><input type="radio" name="dim" disabled style="position:absolute;inset:0;opacity:0">Half</label>
        <label style="color:${dim}"><input type="checkbox" disabled>Ana <span data-disabled-look="readonly" style="color:${bright}">Stable</span></label>
        <label for="lasts" style="color:${bright}">It lasts</label><input id="lasts" disabled value="1 minute" style="color:${dim}">
        <label style="color:${bright}"><input type="checkbox">Live box</label>
        <button style="color:${bright}">Live</button>
      </div>`);
      const root = page.locator("#look");
      assert.deepEqual(await disabledLookLines(root, "lk1-disabled-look"), []);
      await page.setContent(`<div id="look" style="font:14px/20px sans-serif;background:#222">
        <fieldset disabled style="border:0;margin:0;padding:0"><button style="color:${bright}">Frightened</button><input value="13" style="color:${bright}"></fieldset>
        <button disabled style="color:${dim}">Rounds <span style="color:${bright}">2</span></button>
        <div role="button" aria-disabled="true" style="color:${dim};opacity:0.35">Marked</div>
        <div style="opacity:0.5"><button disabled style="color:${dim}">Inside a fade</button></div>
        <button disabled data-disabled-look="dim" style="color:${dim}">Unknown mark</button>
        <input disabled aria-label="Bonus" placeholder="+0" style="color:${dim}">
        <button disabled style="color:${dim}">Zoom <span style="opacity:0.5">100%</span></button>
        <button disabled style="color:${dim}">Ana <span data-disabled-look="readonly" style="color:${bright}">Stable</span> <span style="color:${bright}">+3</span></button>
        <select disabled aria-label="Ability" style="color:${dim}"><option>Dexterity</option></select>
        <label style="color:${bright}"><input type="checkbox" disabled>Secret block</label>
        <label style="position:relative;color:${dim}"><input type="radio" name="bright" disabled style="position:absolute;inset:0;opacity:0"><span style="color:${bright}">Advantage</span></label>
        <div style="opacity:0.5"><label style="color:${dim}"><input type="checkbox" disabled>Faded row</label></div>
      </div>`);
      const lines = (await disabledLookLines(root, "lk1-disabled-look")).join("\n");
      for (const miss of [/"Frightened" is off but draws "Frightened" in rgb\(241, 239, 233\)/, /input "" is off but draws its words in rgb\(241, 239, 233\)/, /"Rounds 2" is off but draws "2"/, /"Marked" is off but faded to opacity 0\.35/, /"Inside a fade" is off but faded to opacity 0\.5 by its div/, /data-disabled-look="dim", which is neither busy nor readonly/, /input "Bonus" is off but draws its words in rgb\(117, 117, 117\)/, /"Zoom 100%" is off but its "100%" is faded to opacity 0\.5/, /"Ana Stable \+3" is off but draws "\+3" in rgb\(241, 239, 233\)/, /select "Ability" is off but faded to opacity 0\.7/, /label "Secret block" is off but draws "Secret block" in rgb\(241, 239, 233\)/, /label "Advantage" is off but draws "Advantage" in rgb\(241, 239, 233\)/, /label "Faded row" is off but faded to opacity 0\.5 by its div/]) assert.match(lines, miss);
      assert.doesNotMatch(lines, /Stable"|Unconscious/, "words inside a readonly mark pass");
      assert.equal(lines.split("\n").length, 13, lines);
    } finally {
      await page.close();
    }
  });
  test("fl5-d. radio card groups keep their outer edge, while moved groups, card boxes and contents still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        // RadioCards paints every card's border. ViewMenu paints only the chosen label, with the native radio hidden over it.
        for (const quiet of [false, true]) {
          await page.setContent(`<style>
            * { box-sizing: border-box }
            #cards { width: 260px; font: 14px/20px sans-serif; zoom: ${scale} }
            [role="radiogroup"] { display: grid; gap: 4px }
            label { position: relative; display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 8px; border: 1px solid ${quiet ? "transparent" : "#777"} }
            label.chosen { background: #333; border-color: #777 }
            input { width: 20px; height: 20px; margin: 0; flex: none; ${quiet ? "position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0" : ""} }
          </style><div id="cards">
            <div>Players see</div><div>Choose a view</div>
            <div role="radiogroup" aria-label="Players see">
              <label class="chosen"><input type="radio" name="view" checked><span>Explore</span></label>
              <label><input type="radio" name="view"><span>Guide</span></label>
              <label><input type="radio" name="view"><span>Show all</span></label>
            </div>
          </div>`);
          const root = page.locator("#cards");
          const group = root.getByRole("radiogroup");
          const card = group.locator("label").first();
          const lines = async () => alignmentLines(await measureAlignment(root), `fl5-d ${scale} ${quiet ? "quiet" : "bordered"}`);
          assert.deepEqual(await lines(), [], "card padding must not move the group's outer edge");
          for (const target of [group, card]) {
            for (const shift of [-3, 3]) {
              await target.evaluate((el, x) => { (el as unknown as { style: { transform: string } }).style.transform = `translateX(${x}px)`; }, shift);
              assert.ok((await lines()).some((line) => line.includes(": edge ")), `a card or group moved ${shift}px must fail`);
            }
            await target.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
          }
          for (const padding of [5, 11]) {
            await card.evaluate((el, px) => { (el as unknown as { style: { paddingLeft: string } }).style.paddingLeft = `${px}px`; }, padding);
            assert.ok((await lines()).some((line) => line.includes(": edge ")), `card content moved to ${padding}px padding must fail`);
          }
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fl5-c. grouped and ungrouped menu rows share an edge, and shifted groups or rows still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<style>
          * { box-sizing: border-box }
          [role="menu"], [role="group"] { display: grid; grid-template-columns: minmax(0, 1fr) }
          [role="menu"] { width: 200px; font: 14px/20px sans-serif; zoom: ${scale} }
          [role^="menuitem"] { display: flex; align-items: center; min-height: 44px; padding: 0 12px; border: 1px solid transparent }
          [aria-checked="true"] { background: #333; border-color: #777 }
          .heading { padding: 8px 13px 4px }
        </style><div role="menu">
          <div role="menuitemcheckbox"><span>Two panels</span></div>
          <div role="group" aria-label="Prepare">
            <div class="heading">Prepare</div>
            <div role="menuitemradio"><span>Monsters</span></div>
            <div role="menuitemradio" aria-checked="true"><span>Encounters</span></div>
          </div>
          <div role="menuitem"><span>Menu</span></div>
        </div>`);
        const menu = page.getByRole("menu");
        const group = menu.getByRole("group");
        const lines = async () => alignmentLines(await measureAlignment(menu), `fl5-c ${scale}`);
        assert.deepEqual(await lines(), [], "a transparent group must preserve its rows' content edges");
        for (const shift of [-3, 3]) {
          await group.evaluate((el, x) => { (el as unknown as { style: { transform: string } }).style.transform = `translateX(${x}px)`; }, shift);
          assert.ok((await lines()).some((line) => line.includes(": edge ")), `a group moved ${shift}px must fail`);
        }
        await group.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
        for (const padding of [9, 15]) {
          await group.getByRole("menuitemradio").first().evaluate((el, px) => { (el as unknown as { style: { paddingLeft: string } }).style.paddingLeft = `${px}px`; }, padding);
          assert.ok((await lines()).some((line) => line.includes(": edge ")), `a grouped row with ${padding}px padding must fail`);
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fu43a-1. the centering check measures what a display: contents element holds, as a passed save's Saved line sits in one", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        // The wrapper draws no box, so the words and the button inside it belong to the painted card around it.
        await page.setContent(`<style>
          * { box-sizing: border-box }
          #card { width: 240px; height: 80px; padding: 0 12px; display: flex; flex-direction: column; justify-content: center; background: #333; font: 14px/20px sans-serif; color: #eee; zoom: ${scale} }
          .wrap { display: contents }
          #saved { display: block; height: 20px }
        </style><div id="card"><div class="wrap"><span id="saved">Saved</span></div></div>`);
        const card = page.locator("#card");
        const lines = async () => alignmentLines(await measureAlignment(card), `fu43a-1 ${scale}`);
        assert.deepEqual(await lines(), [], "the words in the wrapper sit in the middle of the card");
        for (const shift of [-12, 12]) {
          await page.locator("#saved").evaluate((el, y) => { (el as unknown as { style: { transform: string } }).style.transform = `translateY(${y}px)`; }, shift);
          assert.ok((await lines()).some((line) => line.includes(": center ")), `words in a display: contents wrapper moved ${shift}px must fail`);
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fl5-a. the menu word check catches a word squeezed below the menu's width, but accepts word boundaries and an oversized word", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent('<div role="menu" style="width: 200px; font: 20px monospace"><div role="menuitem" style="width: 65px; overflow-wrap: anywhere">Monsters</div></div>');
      const menu = page.getByRole("menu");
      assert.ok((await menuWordLines(menu, "fl5-broken")).some((line) => line.includes('"Monsters"')));
      await page.getByRole("menuitem").evaluate((el) => {
        const item = el as unknown as { textContent: string; style: { overflowWrap: string; width: string } };
        item.textContent = "Two panels";
        item.style.overflowWrap = "break-word";
        item.style.width = "95px";
      });
      assert.deepEqual(await menuWordLines(menu, "fl5-whole"), []);
      await page.getByRole("menuitem").evaluate((el) => { (el as unknown as { textContent: string }).textContent = "Encounters"; });
      assert.ok((await menuWordLines(menu, "fl5-squeezed")).some((line) => line.includes('"Encounters"')));
      await page.getByRole("menuitem").evaluate((el) => { (el as unknown as { textContent: string }).textContent = "W".repeat(80); });
      assert.deepEqual(await menuWordLines(menu, "fl5-oversized"), []);
      assert.ok((await menuWordLines(page.locator(".missing"), "fl5-missing")).length > 0);
    } finally {
      await page.close();
    }
  });

  test("pl3-0. the helper on drawn cases: each shape the polish pass found is caught, and the shape its fix gives passes", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setViewportSize({ width: 390, height: 1600 });
      await page.setContent(CASES);
      const lines = async (name: string) => alignmentLines(await measureAlignment(page.locator(`[data-case="${name}"]`)), name);
      const caught = async (name: string, check: string) => {
        const found = await lines(name);
        assert.ok(found.some((l) => l.startsWith(`${name}: ${check} `)), `${name}: no ${check} line in ${JSON.stringify(found)}`);
      };
      const passes = async (name: string) => assert.deepEqual(await lines(name), [], `${name} should pass`);
      // FU39-C, FU33-O6: B and C cannot share 90 px once their minimum widths count.
      for (const zoom of [1, 1.3]) {
        await page.locator('[data-case="min-width-wrap"]').evaluate((el, z) => {
          (el as unknown as { style: { zoom: string } }).style.zoom = String(z);
        }, zoom);
        assert.deepEqual((await lines("min-width-wrap")).filter((line) => line.startsWith("min-width-wrap: wrap-orphan ")), [], `minimum widths at ${zoom * 100}%`);
      }
      // The box with help stands in a band as tall as itself or the label's first line, whichever is taller, and the label stands down to share its middle (components/Checkbox.tsx, a band of max(22px, 1lh)).
      await caught("tick-dropped", "row");
      await passes("tick-on-first-line");
      // A label wrapped onto two lines over its help is met at its first line, so a box there passes and a box centered on both lines is caught.
      await passes("tick-wrapped");
      await caught("tick-wrapped-middle", "row");
      // A name beside a ring of choices on two rows and more stands by the first of them.
      await passes("choices-first-row");
      await caught("choices-first-row-off", "row");
      await passes("choices-in-block");
      await caught("choices-in-block-off", "row");
      // A name on two lines that a press renames is read as its words: a picture meets its first line, and one between the two is caught.
      await passes("name-control-wrapped");
      await caught("name-control-middle", "row");
      await caught("label-alone", "wrap-label");
      await passes("label-beside");
      // A FieldRow's label stacked over a field that fills the line is a heading over it. A label above a field that leaves its words room beside it is alone.
      await passes("label-stacked");
      // A sentence alone in a box of its own heads what follows as one that stands there itself does.
      await passes("sentence-stacked");
      await caught("label-room", "wrap-label");
      // The empty part between them holds its room for a number to come, so the field has none on that line. One that holds none leaves the name alone.
      await passes("label-held");
      await caught("label-not-held", "wrap-label");
      await caught("remove-alone", "wrap-orphan");
      await passes("remove-held");
      // A picture is neither a name nor a control (FU40AC-OPUS-4): one wrapped alone under words is an orphan, and an icon beside a name keeps the name's label check over two buttons.
      await caught("picture-alone", "wrap-orphan");
      await passes("picture-under-name");
      // The picture's margin wraps the controls, but the picture itself fits beside them. It supplies no name.
      for (const zoom of [1, 1.3]) {
        const pictures = page.locator('[data-case="fu41-c-unnamed-pictures"]');
        await pictures.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, zoom);
        const buttons = await pictures.locator("button").all();
        const picture = (await pictures.locator("svg").boundingBox())!;
        assert.ok((await buttons[0]!.boundingBox())!.y > picture.y, "fu41-c: controls really wrapped below the unnamed picture");
        assert.deepEqual((await lines("fu41-c-unnamed-pictures")).filter((line) => line.includes(": wrap-label ")), []);
      }
      await caught("icon-label-alone", "wrap-label");
      // A message's name line holds a quiet Edit whose reach lies over the lines beside it, on a line of its own where both do not fit.
      await passes("reach-over");
      await caught("reach-over-high", "center");
      await caught("reach-over-painted", "center");
      await passes("reach-over-wrapped");
      // The same reach given by a box around a line that holds the control alone.
      await passes("reach-over-line");
      await caught("reach-over-line-high", "center");
      await caught("hint-high", "center");
      await passes("hint-centered");
      // A group header whose short summary wrapped under its name at the row's end, beside the name across but on a line of its own: one block of two lines, centered as one (DPFIX-MEASURE). Set high, it is caught.
      await passes("summary-under");
      await caught("summary-under-high", "center");
      // A shut part's name and its smaller value share a baseline, so the two are centered as one. Set high, they are caught.
      await passes("value-on-baseline");
      await caught("value-on-baseline-high", "center");
      // FU40-C: cross the 8 px gap transition one CSS pixel at a time, keeping DP34's displaced-icon control.
      for (const zoom of [1, 1.3]) for (let width = 204; width <= 232; width++) {
        const root = page.locator('[data-case="summary-under"]');
        await root.evaluate((el, at) => {
          type El = { style: { width: string; zoom: string }; querySelector(s: string): El };
          const node = el as unknown as El;
          node.style.width = `${at.width}px`;
          node.style.zoom = String(at.zoom);
          node.querySelector("button").style.width = `${at.width}px`;
        }, { width, zoom });
        assert.deepEqual(await lines("summary-under"), [], `fu40-c summary at ${width}px, ${zoom * 100}%`);
        const icon = root.locator("svg");
        try {
          await icon.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = "translateY(4px)"; });
          const found = await lines("summary-under");
          assert.ok(found.some((line) => line.startsWith("summary-under: center ") || line.startsWith("summary-under: row ")), `fu40-c displaced icon at ${width}px, ${zoom * 100}%: ${JSON.stringify(found)}`);
        } finally {
          await icon.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
        }
      }
      // An icon beside its words but wholly above their line, the two centered only as one block: no wrap put them on lines of their own, so each is caught (DP34-OPUS-4).
      await caught("icon-over-words", "center");
      await passes("chips-wrap");
      await caught("buttons-wrap", "wrap-orphan");
      // Two buttons kept together on the last line are a line of two. One in such a part is alone still.
      await passes("buttons-pair");
      await caught("buttons-pair-one", "wrap-orphan");
      await passes("buttons-share");
      // A lone part counts as filling its line only when it does, within the limit.
      await caught("lone-short", "wrap-orphan");
      // Kin: a taller one is caught, among plain ones, beside ones with an icon, and within a smaller group of two-line kin. Kin of other lines are not compared.
      await caught("kin-tall", "kind-height");
      await passes("kin-even");
      await caught("kin-icon", "kind-height");
      await caught("kin-subgroup", "kind-height");
      await passes("kin-lines");
      // ALIGN-CORNER-SLOTS: parts pinned to a corner keep one inset. A Reroll raised 30 px above Look closer, or set in from its side, is caught.
      await passes("corner-even");
      await caught("corner-high", "corner");
      await caught("corner-side-in", "corner");
      // List items that each hold one button are kin by what the button holds: a row with a line more is not compared, and a taller row of the same lines is caught.
      await passes("kin-held-lines");
      await caught("kin-held-tall", "kind-height");
      await caught("kin-padding", "kind-padding");
      await caught("kin-gap", "kind-gap");
      // An empty box that grows, as the top bar's gap before its right-hand controls (docs/design/design-v1-qol.md 4, The top bar's order), parts the controls either side of it. One of a fixed width does not.
      await passes("kin-gap-spacer");
      await caught("kin-gap-fixed", "kind-gap");
      // A row that wraps with its lines closer than its parts holds each to its own kind.
      await passes("kin-gap-lines");
      await caught("kin-gap-lines-uneven", "kind-gap");
      // A group's wider gap, marked by data-group-start as the side panel's tabs are, is held only to the other groups' gaps (docs/design/design-v1-panel-size.md 9). Unmarked, it is caught.
      await passes("kin-group-gap");
      await caught("kin-group-gap-uneven", "kind-gap");
      await caught("kin-group-gap-unmarked", "kind-gap");
      await caught("pad-uneven", "pad");
      await passes("pad-even");
      // A pane's sticky foot, stuck over the rows that scroll under it, is judged without the pane's inset it takes back, and stands in no row with those rows (review LP17-HP-1).
      await caught("foot-uneven", "pad");
      await passes("foot-even");
      await caught("foot-high", "pad");
      await caught("foot-scrolls-uneven", "pad");
      await passes("foot-scrolls-even");
      await caught("row-heights", "row-height");
      // A list's row is as tall as its words, and the boxes beside it keep to its middle and to one height.
      await passes("row-button-tall");
      await caught("row-button-short", "row-height");
      await caught("row-button-beside", "row-height");
      await caught("row-button-off", "row");
      // Where the name stands over the rest, the value on the last line is set in the row's middle with the words.
      await passes("row-over-even");
      await caught("row-over-off", "center");
      await passes("row-even-heights");
      // A mixed row is judged by the alignment most of its parts take.
      await caught("mixed-start", "row");
      await passes("mixed-center");
      // Chrome 158 writes a computed flex-start as flow-start, and older Chrome writes flex-start. A row set either way is judged as before, and a keyword the helper does not know is an error: it once read as no vote and the row went unjudged.
      const spellStartAs = (word: string | null) => page.evaluate((to) => {
        type Style = Record<string, unknown> & { getPropertyValue(name: string): string };
        type Win = { getComputedStyle(el: unknown, pseudo?: string): Style; realComputedStyle?: Win["getComputedStyle"] };
        const win = globalThis as unknown as Win;
        const real = (win.realComputedStyle ??= win.getComputedStyle);
        win.getComputedStyle = to === null ? real : (el, pseudo) => {
          const style = real.call(win, el, pseudo);
          const spelled = (value: unknown) => (typeof value === "string" ? value.replace(/fl(?:ex|ow)-start/g, to) : value);
          return new Proxy(style, {
            get(target, key) {
              if (key === "getPropertyValue") return (name: string) => (name === "align-items" || name === "align-self" ? spelled(target.getPropertyValue(name)) : target.getPropertyValue(name));
              const value = Reflect.get(target, key, target);
              return key === "alignItems" || key === "alignSelf" ? spelled(value) : typeof value === "function" ? value.bind(target) : value;
            },
          });
        };
      }, word);
      try {
        await spellStartAs("flow-start");
        await caught("mixed-start", "row");
        await passes("mixed-center");
        await spellStartAs("sideways-start");
        await assert.rejects(measureAlignment(page.locator('[data-case="mixed-start"]')), /"sideways-start" is a keyword it does not know/);
      } finally {
        await spellStartAs(null);
      }
      // A part rounded only a quarter is no chip, so a row of them is no set of choices. Circles are.
      await caught("squares-25", "wrap-orphan");
      await passes("circles-50");
      // Edges: drift caught at any size, three rows apart pass, a painted notice lines up by its box, centered words and a full-width button are no edge but a start-set row beside them still is, and a nested list's inset passes where a plain row's does not.
      await caught("edge-far", "edge");
      await caught("edge-near", "edge");
      await passes("edge-apart");
      await passes("edge-notice");
      // A sheet's header beside its lasting notices is the frame's, and beside plain rows it is a row like them.
      await passes("edge-sheet-notice");
      await caught("edge-sheet-header", "edge");
      await passes("edge-centered");
      await caught("edge-centered-drift", "edge");
      // A grid that centers its parts across the row, as a QR code over its caption, is no edge either. A part set at the start by itself, and a slot inside a row, still are.
      await passes("edge-grid-centered");
      await caught("edge-grid-own-start", "edge");
      await caught("edge-grid-slot", "edge");
      await passes("edge-end");
      // At 130% a box's zoom is read as the browser reports it. Its drawn size over its whole-pixel offset size reads a 10.5 px box as 10 or 11, which moves a 40 px border's inside by 2.4 px and a 20 px line's box by half a pixel.
      await passes("tick-zoomed");
      await passes("zoom-narrow");
      // A name over smaller words, trimmed to their letters, stands in the middle by those letters at every size, and 3 px more over it are caught.
      for (const zoom of [1, 1.3, 2]) {
        for (const name of ["name-over-line", "name-over-line-low"]) {
          await page.locator(`[data-case="${name}"]`).evaluate((el, z) => {
            (el as unknown as { style: { zoom: string } }).style.zoom = String(z);
          }, zoom);
        }
        await passes("name-over-line");
        await caught("name-over-line-low", "center");
      }
      await caught("zoom-narrow-off", "center");
      await passes("edge-group");
      await caught("edge-indent", "edge");
      await passes("edge-disclosure");
      // A menu's separator runs its whole width by design, and from 160% its line is tall enough to read as a row. A painted bar that is no separator still holds the edge.
      await passes("edge-separator");
      await caught("edge-separator-bar", "edge");
      // A label, list item or group that draws nothing starts where what it holds starts, so drift inside it is an edge.
      await caught("labels-inner", "edge");
      await caught("li-inner", "edge");
      await caught("mixed-rows", "edge");
      // An option meets its kin by its words, so a chosen option's fill places nothing: moved by 3, 12 or 13 px, its words have drifted, even where its fill lands on its kin's words.
      await passes("chosen-option");
      // A choice in one frame meets the rows by its frame, whichever option is chosen.
      await passes("chosen-frame");
      await caught("chosen-frame-drift", "edge");
      await passes("chosen-checked");
      await caught("chosen-option-drift", "edge");
      await caught("chosen-in-12", "edge");
      await caught("chosen-in-13", "edge");
      // D-261106-217: the scenes list's frame around the row of the scene on screen, drawn inside the row around the control marked aria-current, places nothing either, and the words in it still hold the edge.
      await passes("chosen-current");
      await caught("chosen-current-drift", "edge");
      // A frame may hold the row's other controls too, and the same place in an unchosen row draws nothing, so it still places nothing. A painted bar whose first button is pressed keeps its own edge where its kin paint too, or hold no control: moved 3 px around words that line up, it is caught.
      await passes("chosen-current-controls");
      await caught("chosen-bar-drift", "edge");
      await caught("chosen-bar-alone", "edge");
      // pe1: a chosen swatch's ring stands out of its disk as a focus ring does, so a flush row starts at its disks (docs/design/design-v1-polish-pass.md 3.8). Moved, the disks are caught.
      await passes("chosen-mark");
      await caught("chosen-mark-drift", "edge");
      // pe1: a dialog's pinned foot reaches up into the gap above as far as it reaches down into the body's padding (components/Dialog.tsx PINNED_FOOT), and its own room is judged without either.
      await passes("foot-pinned");
      await caught("foot-pinned-uneven", "pad");
      // pe1: a picture drawn in CSS and hidden from screen readers keeps its own height beside a button, as an svg does. A box with words beside one is still held to its height.
      await passes("picture-drawn-row");
      await caught("box-beside-button", "row-height");
      // A check item in a menu is one box to the eye, as a menu item is, so a group holding Follow me with its note beside its words keeps the edge its words set (the DM menu). Moved, it is caught.
      await passes("menu-check-note");
      await caught("menu-check-note-drift", "edge");
      // Painted rows stacked together share their fills' edge and their words' edge.
      await passes("cards-even");
      await caught("cards-words-drift", "edge");
      await caught("cards-box-drift", "edge");
      // A lone notice may start at its fill, its words set in. Its fill moved, it has drifted. On the edge by its fill, its words start at its padding: set in 6 px further by a margin, they have drifted, where a wider padding is the notice's own.
      await passes("notice-lone");
      await caught("notice-lone-drift", "edge");
      await caught("notice-inner-6", "edge");
      await passes("notice-pad-18");
      // A nested list or group set in by less than an indent step has drifted. Set in by a step, it is a column of its own.
      await caught("ul-pad", "edge");
      await caught("group-pad", "edge");
      await passes("group-step");
      // Words moved on purpose, on an outer span or by a vertical alignment, are never snapped back to their line. A font's rounding is.
      await caught("shift-outer", "center");
      await caught("shift-two", "center");
      await caught("shift-valign", "center");
      await passes("font-rounding");
      // Moved by a known length, words keep the whole move and lose only the font's rounding: 1.5 px down or up reads 1.5. An inline box does not take a transform.
      await passes("nudge-none");
      await caught("nudge-down", "center");
      await caught("nudge-up", "center");
      await caught("nudge-1-4", "center");
      await passes("nudge-transform");
      // A vertical alignment by a length moves the words' box in its line and grows the line, which its block centers: lowered 3 px, the words move 1.5 px, and raised 1.4 px, 0.7 px. Only the font's rounding is put right.
      await caught("valign-down-3", "center");
      await passes("valign-up-1-4");
      // A control's only content placed absolutely is measured. A badge beside content in the flow is not.
      await caught("placed-sole", "center");
      await passes("placed-badge");
      // The other exceptions, each passing.
      await passes("baseline-row");
      await passes("picture");
      await passes("open-disclosure");
      await passes("own-line");
      await passes("radio-wrap");
      await passes("heading-above");
      await passes("sentence-above");
      await passes("scrolled-hidden");
      await passes("windows");
      const holder = (name: string) => page.locator(`[data-case="${name}"]`).getByRole("group", { name: "Attached tokens" });
      assert.equal((await leadLines(holder("kind-dragging"), ["Carrying", "Dragging"], "kind-dragging")).length, 1, "Dragging ending a line is caught");
      assert.deepEqual(await leadLines(holder("kind-rows"), ["Carrying", "Dragging"], "kind-rows"), [], "each kind on a row of its own passes");
      const headers = headerLines(await headerPlaces(page.locator('[data-case="windows"] [role="dialog"]')), "windows");
      assert.equal(headers.length, 1, `only the window whose header pads 4 above and 0 below stands apart: ${JSON.stringify(headers)}`);
      assert.match(headers[0]!, /"Thorn actions" has its Close 5 px/);
      // A long name's title on two lines is read by its lines together, so centered on Close it passes, and set at its row's top it is caught.
      const wrapped = headerLines(await headerPlaces(page.locator('[data-case="windows-two-line"] [role="dialog"]')), "windows-two-line");
      assert.equal(wrapped.length, 1, `only the two-line title set at its row's top stands apart: ${JSON.stringify(wrapped)}`);
      assert.match(wrapped[0]!, /"Lizard actions, title set high" has its Close 7 px and its title's middle/);
      // A target that is not there is a line, never a pass.
      const drawn = new Sweep("drawn", false);
      await drawn.measure(page, "renamed", page.locator('[data-bar-row="plays"]'));
      assert.match(drawn.lines.join("\n"), /^drawn renamed: never showed/, "a renamed attribute fails the sweep");
      await drawn.measure(page, "hidden", page.locator('[data-case="hidden-row"] [data-bar-row="play"]'));
      await drawn.measure(page, "hidden-optional", page.locator('[data-case="hidden-row"] [data-bar-row="play"]'), { optional: true });
      assert.ok(drawn.lines.includes("drawn hidden: never showed (what matched it is hidden)"), `a hidden play row fails the sweep: ${JSON.stringify(drawn.lines)}`);
      assert.ok(!drawn.lines.some((l) => l.startsWith("drawn hidden-optional")), "a hidden optional root is a screen that did not show");
      assert.ok(!drawn.seen.has("hidden") && !drawn.seen.has("hidden-optional"), "a hidden root is never counted as seen");
      assert.deepEqual((await pillLines(page, "no-konva", { needPills: true })).lines, ["no-konva: no Konva stage on the page"]);
      assert.deepEqual(await leadLines(holder("kind-carrying-only"), ["Carrying", "Dragging"], "kind-carrying-only"), ['kind-carrying-only: "Dragging" is not in the group']);
      assert.deepEqual(await leadLines(page.locator('[data-case="none"]').getByRole("group"), ["Carrying"], "no-group"), ["no-group: no group of linked tokens to read"]);

      // Pills on a real Konva stage: a pill in view pointing at its point passes, one past the board's edge, one whose pointer is off its point and one that is not drawn are each caught.
      await page.addScriptTag({ path: path.join(ROOT, "node_modules/konva/konva.min.js") });
      const board = await page.locator("#board").boundingBox();
      assert.ok(board, "the drawn board");
      const at = (x: number, y: number) => ({ x: board.x + x, y: board.y + y });
      const draw = (pills: { x: number; y: number; text: string }[]) =>
        page.evaluate((list) => {
          type K = { stages: { destroy(): void }[]; Stage: new (o: object) => { add(l: unknown): void }; Layer: new () => { add(n: unknown): void; draw(): void }; Label: new (o: object) => { add(n: unknown): void }; Tag: new (o: object) => unknown; Text: new (o: object) => unknown };
          const konva = (globalThis as unknown as { Konva: K }).Konva;
          for (const old of [...konva.stages]) old.destroy();
          const stage = new konva.Stage({ container: "board", width: 300, height: 160 });
          const layer = new konva.Layer();
          stage.add(layer);
          for (const p of list) {
            const label = new konva.Label({ x: p.x, y: p.y });
            label.add(new konva.Tag({ fill: "#333", pointerDirection: "down", pointerWidth: 10, pointerHeight: 6, cornerRadius: 6 }));
            label.add(new konva.Text({ text: p.text, fontSize: 12, padding: 4, fill: "#fff" }));
            layer.add(label);
          }
          layer.draw();
        }, pills);
      await draw([{ x: 150, y: 80, text: "Centered" }]);
      const centered = await pillLines(page, "konva", { points: [{ words: "Centered", at: at(150, 80), required: true }], needPills: true });
      assert.deepEqual(centered, { lines: [], matched: ["Centered"] }, "a pill in view on its point passes");
      await draw([{ x: 280, y: 80, text: "A long name near the edge" }]);
      assert.match((await pillLines(page, "konva", { needPills: true })).lines.join("\n"), /^konva: pill "A long name near the edge" runs [\d.]+ px past the board's visible part$/);
      await draw([{ x: 150, y: 80, text: "Centered" }]);
      assert.deepEqual((await pillLines(page, "konva", { points: [{ words: "Centered", at: at(155, 80) }] })).lines, ['konva: pill "Centered" points 5 px off its point']);
      assert.deepEqual((await pillLines(page, "konva", { points: [{ words: "Absent", at: at(150, 80), required: true }] })).lines, ['konva: no pointed pill reads "Absent"']);
      await draw([]);
      assert.deepEqual((await pillLines(page, "konva", { needPills: true })).lines, ["konva: no board pill drawn"]);

      const lanes = await toastLaneLines(page, "toasts");
      assert.equal(lanes.length, 1, `the toast spanning the map under the card is caught: ${JSON.stringify(lanes)}`);
      await page.locator('[data-case="toasts"] [data-toast]').evaluate((el) => {
        (el.parentElement as unknown as { style: { left: string; right: string } }).style.left = "82px";
        (el.parentElement as unknown as { style: { left: string; right: string } }).style.right = "8px";
      });
      assert.deepEqual(await toastLaneLines(page, "toasts"), [], "a toast that takes the card's edges passes");
    } finally {
      await page.close();
    }
  });

  /*
   * sp-0: the spacing helper (e2e/helpers/spacing.ts) on drawn cases, each
   * a page of its own that scrolls, so a root inside it is held against
   * the whole page. Each rule's shape as the audit found it fails, the
   * shape its fix leaves passes, and each exemption passes
   * (docs/design/design-v1-spacing-pass.md 6).
   */
  test("sp-0. the spacing helper on drawn cases: names over cards, a field's label, section labels and their rows, settings sections and headings fail as the audit found them and pass as fixed, the exemptions pass, and a root with no scroller is measured alone, at 100% and 130%", async () => {
    const page = await dmContext.newPage();
    const switchRow = (name: string) =>
      `<div role="switch" aria-checked="false" class="row"><span class="words"><span class="name">${name}</span><span class="help">A line about ${name}.</span></span><span class="track"></span></div>`;
    const cards = (style = "") => `<div class="cards" data-card-group style="${style}"><label class="card"><input type="radio" name="c">Phone size</label><label class="card"><input type="radio" name="c">Full size</label></div>`;
    const label = (words: string, tag = "h3") => `<${tag} class="label" data-section-label>${words}</${tag}>`;
    const foldRow = (words: string, summary = "") =>
      `<div class="foldrow" data-section-label><h3><button aria-expanded="true">${words}</button></h3>${summary ? `<span class="summary">${summary}</span>` : ""}</div>`;
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<style>
          * { box-sizing: border-box }
          body { margin: 0; font: 14px/1.4 sans-serif; color: #eee; background: #111 }
          .page, .flat { width: 300px; zoom: ${scale}; margin-bottom: 24px }
          .page { max-height: 3000px; overflow-y: auto }
          section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 16px 0; border-top: 1px solid #444 }
          section.tight { gap: 4px }
          .label { margin: 0; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.2 }
          .row { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 8px 0 }
          .words { flex: 1; min-width: 0; display: grid; gap: 2px }
          .name { font-size: 16px; font-weight: 600; line-height: 1.2 }
          .help { margin: 0; font-size: 13px; line-height: 1.4 }
          .track { width: 44px; height: 24px; border: 1px solid #888; border-radius: 12px }
          fieldset { margin: 0; padding: 0; border: none; min-width: 0 }
          fieldset.grid { display: grid; gap: 4px }
          legend { padding: 0; font-size: 16px; font-weight: 600; line-height: 1.2 }
          .column { display: grid; min-width: 0 }
          .cards { display: grid; gap: 4px; min-width: 0 }
          .card { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 8px; border: 1px solid #777; border-radius: 6px }
          .foldrow { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px }
          .foldrow h3 { flex: 1 1 auto; min-width: 0; margin: 0; display: flex }
          .foldrow button { flex: 1; display: flex; align-items: center; min-height: 44px; padding: 0; background: none; border: none; color: inherit; font: 700 13px/1.2 sans-serif; letter-spacing: 0.06em; text-transform: uppercase; text-align: left }
          .summary { font-size: 13px; line-height: 1.4 }
          .notelabel { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px }
          .three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px }
          .three button { min-height: 44px }
          h4.plain { margin: 0; font-size: 14px; font-weight: 600 }
          h3.plain-h3 { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.2 }
          p { margin: 0 }
        </style>
        <div class="page" id="cards-bare"><fieldset class="grid"><legend>Map images</legend>${cards()}</fieldset></div>
        <div class="page" id="cards-bare-help"><fieldset class="grid"><legend>Turn timer</legend><div class="cards"><p class="help">How long a turn lasts.</p>${cards()}</div></fieldset></div>
        <div class="page" id="cards-fixed"><fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></div>
        <div class="page" id="cards-fixed-help"><fieldset><legend>Turn timer</legend><div class="column"><p class="help" style="margin-top: 4px">How long a turn lasts.</p>${cards("margin-top: 8px")}</div></fieldset></div>
        <div class="page" id="cards-radiogroup"><div class="column"><span class="name" id="rg-near">Players see</span><div role="radiogroup" aria-labelledby="rg-near" class="cards" data-card-group style="margin-top: 4px"><label class="card"><input type="radio" name="r">Explore</label></div></div></div>
        <div class="page" id="cards-radiogroup-fixed"><div class="column"><span class="name" id="rg-far">Players see</span><div role="radiogroup" aria-labelledby="rg-far" class="cards" data-card-group style="margin-top: 8px"><label class="card"><input type="radio" name="r2">Explore</label></div></div></div>

        <div class="page" id="field-far"><form style="display: grid; gap: 12px"><label for="code-far">Code from the DM's screen</label><input id="code-far"><button type="button">Connect</button></form></div>
        <div class="page" id="field-near"><form style="display: grid; gap: 4px"><label for="code-near">Code from the DM's screen</label><input id="code-near"></form></div>

        <div class="page" id="label-help"><section>${label("Interface size")}<p class="help">The bars, panels and the names on tokens.</p></section></div>
        <div class="page" id="label-switch"><section>${label("Battery")}${switchRow("Low power")}</section></div>
        <div class="page" id="label-tight"><section class="tight">${label("Farther away")}<p class="help">Rows farther off.</p></section></div>
        <div class="page" id="grid-label-far"><div class="column" role="group"><h4 class="label" data-section-label style="padding-bottom: 8px">Saves for 3</h4><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="grid-label-near"><div class="column" role="group"><h4 class="label" data-section-label style="padding-bottom: 4px">Saves for 3</h4><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="note-label-far"><div class="column"><div class="notelabel" data-section-label style="padding-bottom: 8px"><h4 class="label">Saves</h4><span class="summary">Each creature rolls its own, with its own bonus and advantage</span></div><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="note-label-near"><div class="column"><div class="notelabel" data-section-label style="padding-bottom: 4px"><h4 class="label">Saves</h4><span class="summary">Each creature rolls its own, with its own bonus and advantage</span></div><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="fold-label-far"><section>${foldRow("Fog and party vision", "Fog on, party vision on, three light sources")}<div class="column">${switchRow("Fog")}</div></section></div>
        <div class="page" id="fold-label-near"><section class="tight">${foldRow("Fog and party vision", "Fog on, party vision on, three light sources")}<div class="column">${switchRow("Fog")}</div></section></div>

        <div class="page" id="settings-bare"><section>${label("Battery")}${switchRow("Low power")}</section><section id="bare">${label("Map detail")}<fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></section><section>${label("Sounds")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-padded"><section>${label("Battery")}${switchRow("Low power")}</section><section id="padded">${label("Map detail")}<div style="padding: 8px 0"><fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></div></section><section>${label("Sounds")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-mixed"><section>${foldRow("Fog and party vision")}<div class="column">${switchRow("Fog")}${switchRow("Party vision")}</div></section><section>${label("Players", "h4")}${switchRow("Players move")}</section><section>${label("Battery", "h4")}${switchRow("Low power")}</section></div>
        <div class="page" id="settings-padding"><section>${label("Battery", "h4")}${switchRow("Low power")}</section><div class="column" style="padding-top: 16px; border-top: 1px solid #444"><h4 class="label" data-section-label style="padding-bottom: 8px">Saves</h4>${switchRow("Roll for all")}</div><section>${label("Sounds", "h4")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-folds"><section>${foldRow("Fog")}<div class="column">${switchRow("Fog")}</div></section><section>${foldRow("Map detail")}<fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></section><section>${foldRow("Sounds")}${switchRow("Turn sound")}</section></div>

        ${[8, 4].map((gap) => `<ul class="page" id="fu41-c-panel-list-${gap}" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:${gap}px;list-style:none;padding:0">
          <li style="grid-column:1 / -1">${label("In play")}</li><li><button>Dice</button></li><li><button>Journal</button></li>
          <li style="grid-column:1 / -1;padding-top:8px">${label("Prepare")}</li><li><button>Characters</button></li><li><button>Scenes</button></li>
        </ul>`).join("")}
        <ul class="page" id="fu41-c-empty-panel-group" style="display:grid;gap:8px;list-style:none;padding:0"><li>${label("Empty section")}</li><li>${label("Next section")}</li><li><button>Dice</button></li></ul>
        <div class="page" id="heads-off"><div class="column" style="gap: 4px"><h4 class="plain">Changes</h4><p>What changed in the rules.</p></div><div class="column" style="gap: 8px"><h4 class="plain">Credits</h4><p>Who made the art.</p></div></div>
        <div class="page" id="heads-ruled"><div class="column" style="gap: 4px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Monster, CR 17.</p></div><div class="column" style="gap: 8px"><h3 class="plain-h3" style="padding-bottom: 2px; border-bottom: 1px solid #444">Adult Red Dragon</h3><p>Huge Dragon (Chromatic), Chaotic Evil</p></div></div>
        <div class="page" id="heads-plain-h3"><div class="column" style="gap: 4px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Monster, CR 17.</p></div><div class="column" style="gap: 8px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Huge Dragon (Chromatic), Chaotic Evil</p></div></div>
        <div class="page" id="heads-even"><div class="column" style="gap: 4px"><h4 class="plain">Changes</h4><p>What changed in the rules.</p></div><div class="column" style="gap: 4px"><h4 class="plain">Credits</h4><p>Who made the art.</p></div></div>

        <div class="page" id="exempt">
          <section>${label("Sight")}<div data-setting-row class="row" style="flex-wrap: wrap; gap: 8px 12px"><div class="words" style="flex: 1 1 100%"><span class="name">Sight</span><span class="help">Who sees what.</span></div><div role="radiogroup" aria-label="Sight" style="display: flex; gap: 4px"><label><input type="radio" name="s">Party</label><label><input type="radio" name="s">Each</label></div></div></section>
          <div role="menu" style="display: grid"><div role="group" aria-labelledby="menu-draw" style="display: grid"><div id="menu-draw" aria-hidden="true" class="label" style="padding: 8px 12px 4px">Draw</div><button role="menuitem" class="row">Pen</button><button role="menuitem" class="row">Line</button></div></div>
          <div role="group" aria-labelledby="measure-shape" style="display: grid; gap: 4px"><div id="measure-shape" class="label" style="padding-top: 4px">Shape</div><div style="display: flex; gap: 4px"><button>Circle</button><button>Cone</button></div></div>
          <div role="group" aria-label="Crypts" style="display: grid"><span class="label" style="padding: 4px 0">Crypts</span><label for="copy-crypt" class="row" style="padding: 4px 0"><input type="checkbox" id="copy-crypt">Crypt</label></div>
          <div style="display: grid; gap: 12px"><label for="objects" class="row"><input type="checkbox" id="objects">Objects block sight</label></div>
          <div class="column"><h4 class="label" style="padding-block: 8px; border-top: 1px solid #444">1st level</h4><div class="row">Magic missile</div></div>
          <div class="column" style="gap: 12px"><h4 class="label" style="padding-block: 8px">2nd level</h4><div class="row">Hold person</div></div>
          <fieldset><legend>Dice</legend><div class="column"><div class="three" data-card-group style="margin-top: 8px"><label style="position: relative; display: grid; justify-items: center; padding: 8px 4px; border: 1px solid #777"><input type="radio" name="d" style="position: absolute; inset: 0; opacity: 0">Ruby</label></div></div></fieldset>
          <div data-panel-group style="display: grid; border-top: 1px solid #444"><div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px"><h3 style="margin: 0; display: flex; flex: 1 1 auto"><button aria-expanded="true" style="flex: 1; min-height: 48px">Combat</button></h3></div><div class="column" style="padding-top: 4px">${switchRow("Hidden")}</div></div>
          <div data-panel-group style="display: grid; border-top: 1px solid #444"><div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px"><h3 style="margin: 0; display: flex; flex: 1 1 auto"><span style="display: grid; align-content: center; min-height: 48px">Stat block</span></h3><button style="min-height: 44px">Attach a stat block</button></div><div class="column" style="padding-top: 12px"><p>Its stat block.</p></div></div>
          <div class="column" style="gap: 4px"><h3 style="margin: 0; font-size: 16px"><button aria-expanded="true" style="padding: 0; border: none; background: none; color: inherit; font: inherit">Notes</button></h3><p>Its notes.</p></div>
          <div class="column" style="gap: 12px"><h3 style="margin: 0; font-size: 16px"><button aria-expanded="true" style="padding: 0; border: none; background: none; color: inherit; font: inherit">Position</button></h3><p>Where it stands.</p></div>
        </div>

        <div class="flat" id="alone"><section id="alone-root">${label("Show a handout")}<p class="help">Pick an image.</p></section><fieldset class="grid"><legend>Show to</legend>${cards()}</fieldset></div>
        <div class="page" id="inside"><section id="inside-root">${label("Show a handout")}<p class="help">Pick an image.</p></section><fieldset class="grid"><legend>Show to</legend>${cards()}</fieldset></div>`);

        await page.locator("body").evaluate((body) => {
          (body as unknown as { insertAdjacentHTML(where: string, html: string): void }).insertAdjacentHTML("beforeend", `
            <div class="page" id="fu41-c-no-name"><div data-card-group aria-label="Unnamed choices"><button>A choice</button></div></div>
            <div class="page" id="fu41-c-hidden-name"><span id="fu41-hidden" hidden>Hidden choices</span><div data-card-group aria-labelledby="fu41-hidden"><button>A choice</button></div></div>
            <div class="page" id="fu41-c-empty-cards"><span id="fu41-empty-name">Empty choices</span><div data-card-group aria-labelledby="fu41-empty-name"></div></div>
            <div class="page" id="fu41-c-no-content"><h4 data-section-label>Stranded label</h4></div>
            <div class="page" id="hp-line"><div data-hp-line style="display:flex"><span><h4 data-section-label>Hit Points</h4></span><span>21 / 27</span></div></div>
            <div class="page" id="hp-under"><div data-bar-scroll><div data-hp-rows>Damage</div><div><div data-section-label><h4>Hit Points</h4><span data-dead-or-back>Mark dead</span></div></div></div></div>
            <div class="page" id="hp-over"><div data-bar-scroll><div style="display:grid;gap:4px"><div data-section-label><h4>Hit Points</h4><span data-dead-or-back>Mark dead</span></div><div data-hp-rows>Damage</div></div></div></div>
            <div class="page" id="fu41-c-missing-field"><div style="display:grid;grid-template-columns:1fr"><label for="fu41-absent">Missing field</label></div></div>
            <div class="page" id="fu41-c-hidden-field"><div style="display:grid;grid-template-columns:1fr"><label for="fu41-hidden-field">Hidden field</label><input id="fu41-hidden-field" hidden></div></div>
            <div class="page" id="fu41-c-beside-label"><div style="display:flex;align-items:start"><h4 data-section-label>Beside content</h4><p>Wrong direction</p></div></div>
            <div class="page" id="fu41-c-hidden-structures"><div hidden><div data-card-group>No name</div><h4 data-section-label>No content</h4></div><h4 data-section-label hidden>Closed section</h4><div data-section-label><h4><button aria-expanded="false">Folded section</button></h4></div><div hidden>Kept content</div></div>
            <div class="page" id="cards-titled"><h4>Joining</h4><fieldset><legend style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">How new players join</legend><div data-card-group><button>A choice</button></div></fieldset></div>
            <div class="page" id="fu41-c-heading-link"><div class="column" style="gap:4px"><h4 class="plain">Usual heading</h4><p>Usual content.</p></div><div class="column" style="gap:12px"><h4 class="plain"><a href="#credits">Linked heading</a></h4><p>Displaced content.</p></div></div>
            <div class="page" id="fu41-c-heading-column"><div class="column" style="gap:4px"><h4 class="plain">Usual heading</h4><p>Usual content.</p></div><div class="column" style="gap:12px;position:relative"><h4 class="plain">Displaced heading</h4><p>Displaced content.</p><div style="position:absolute;left:220px;top:0"><button>Other column</button></div></div></div>
          `);
        });
        const at = `sp-0 ${scale}`;
        const found = (selector: string) => measureSpacing(page.locator(selector));
        const lines = async (selector: string) => spacingLines(await found(selector), `${at} ${selector}`);
        /** A measured pair by its rule and words, so a case that passes is shown to have been measured. */
        const pair = (findings: SpacingFinding[], rule: SpacingFinding["rule"], name: string, over?: string) => {
          const hit = findings.find((f) => f.rule === rule && f.name.toLowerCase() === name.toLowerCase() && (over === undefined || f.over === over));
          assert.ok(hit, `${at}: no ${rule} pair for "${name}" in ${JSON.stringify(findings)}`);
          return hit;
        };
        const fails = async (selector: string, pattern: RegExp) => {
          const got = await lines(selector);
          assert.ok(got.some((l) => pattern.test(l)), `${at} ${selector} must fail with ${pattern}: ${JSON.stringify(got)}`);
          return got;
        };
        const passes = async (selector: string) => assert.deepEqual(await lines(selector), [], `${at} ${selector} must pass`);

        for (const [id, reason] of [["no-name", "no name found"], ["hidden-name", "its name is hidden"], ["empty-cards", "no shown card"], ["no-content", "no shown content follows"], ["missing-field", "no field found"], ["hidden-field", "its field is hidden"], ["beside-label", "the next shown box is not below it"]]) {
          await fails(`#fu41-c-${id}`, new RegExp(`skipped .*: ${reason}$`));
        }
        // Hidden marked structures have no layout gap. Visible structures with hidden names still fail.
        await passes("#fu41-c-hidden-structures");
        // "Hit Points" beside its numbers heads nothing below. Over its entry it is a label like any other, and under it, it names nothing.
        await passes("#hp-line");
        await fails("#hp-under", /skipped .*: no shown content follows$/);
        await fails("#hp-over", /section label "Hit Points.*" sits 4 px/);
        await fails("#fu41-c-heading-link", /h4 "Linked heading" sits 12 px/);
        await fails("#fu41-c-heading-column", /h4 "Displaced heading" sits 12 px/);

        // Rule 1: a legend is not a grid item, so a fieldset's gap leaves its cards and help on it. Margins under it pass, with a help and without.
        assert.deepEqual(await lines("#cards-bare"), [`${at} #cards-bare: "Map images" sits 0 px over its first card, wants 8`]);
        await fails("#cards-bare-help", /"Turn timer" sits 0 px over its help, wants 4$/);
        await fails("#cards-bare-help", /"Turn timer"'s help sits 4 px over its first card, wants 8$/);
        await passes("#cards-fixed");
        assert.equal(pair(await found("#cards-fixed"), "card-name", "Map images").gap, 8);
        await passes("#cards-fixed-help");
        const helped = await found("#cards-fixed-help");
        assert.deepEqual([pair(helped, "card-name", "Turn timer", "its help").gap, helped.find((f) => f.help)?.gap], [4, 8]);
        // The radio group form, named by aria-labelledby, as Players see.
        await fails("#cards-radiogroup", /"Players see" sits 4 px over its first card, wants 8$/);
        await passes("#cards-radiogroup-fixed");
        pair(await found("#cards-radiogroup-fixed"), "card-name", "Players see");
        // A legend that is only said, under a title that is drawn, has no distance to its cards.
        assert.ok(!(await found("#cards-titled")).some((f) => f.rule === "card-name"));
        await passes("#cards-titled");
        // Rule 1: a field's label first in its one-column grid, as the pairing page's code.
        await fails("#field-far", /label "Code from the DM's screen" sits 12 px over its field, wants 4$/);
        await passes("#field-near");
        pair(await found("#field-near"), "field-label", "Code from the DM's screen");

        await fails("#fu41-c-empty-panel-group", /skipped section-label "Empty section": no shown content follows/);
        await passes("#fu41-c-panel-list-8");
        const panelLabels = await found("#fu41-c-panel-list-8");
        assert.equal(pair(panelLabels, "section-label", "In play").gap, 8);
        assert.equal(pair(panelLabels, "section-label", "Prepare").gap, 8);
        await fails("#fu41-c-panel-list-4", /section label "In play" sits 4 px/);
        await fails("#fu41-c-panel-list-4", /section label "Prepare" sits 4 px/);

        // Rule 2 counts layout boxes: a label 8 over a help and over a switch's row passes, though the switch's words stand 16 under it.
        await passes("#label-help");
        await passes("#label-switch");
        assert.equal(pair(await found("#label-switch"), "section-label", "Battery").gap, 8);
        await fails("#label-tight", /section label "Farther away" sits 4 px over "Rows farther off\.", wants 8$/);
        // Three label rows, each passing at 8 and failing at 4: a grid label's own padding, a note wrapped under its h4, a fold's summary wrapped under its name.
        for (const [shape, words] of [["grid-label", "Saves for 3"], ["note-label", "Saves"], ["fold-label", "Fog and party vision"]] as const) {
          await passes(`#${shape}-far`);
          pair(await found(`#${shape}-far`), "section-label", words);
          await fails(`#${shape}-near`, new RegExp(`section label "${words}" sits 4 px over`));
        }
        const rows = await page.locator("#note-label-far .notelabel, #fold-label-far .foldrow").evaluateAll((els) =>
          els.map((el) => (el as unknown as { getBoundingClientRect(): { height: number } }).getBoundingClientRect().height),
        );
        assert.ok(rows[0]! > 30 * scale && rows[1]! > 50 * scale, `the note and the summary wrap to a line of their own: ${rows.join(", ")}`);

        // Rule 3: a bare choice among switch rows stands its label 8 nearer than the rest, through the scroller from the bare section alone.
        await fails("#bare", /section label "Map detail" stands [\d.]+ px over "Map images", where 2 other settings sections stand [\d.]+$/);
        const bare = pair(await found("#bare"), "settings", "Map detail");
        assert.ok(bare.want - bare.gap > 6, `the bare choice stands about a row's padding nearer: ${JSON.stringify(bare)}`);
        await passes("#padded");
        // A fold's row and a lone label over switch rows in one scroller pass, each held to labels of its own kind (VisionSettings.tsx's Fog and party vision).
        await passes("#settings-mixed");
        const mixed = await found("#settings-mixed");
        for (const words of ["Fog and party vision", "Players", "Battery"]) pair(mixed, "settings", words);
        // A label whose own padding carries the gap stands its words where the others do: rule 3 reads from the heading's words, not its box.
        await passes("#settings-padding");
        const padded = await found("#settings-padding");
        for (const words of ["Battery", "Saves", "Sounds"]) pair(padded, "settings", words);
        await fails("#settings-folds", /section label "Map detail" stands [\d.]+ px over "Map images", where 2 other settings sections stand/);
        // Measured once, however many roots in the scroller match.
        const once = await lines("#settings-bare section");
        assert.deepEqual(once.map((l) => l.replace(/^.*?: /, "")), (await lines("#bare")).map((l) => l.replace(/^.*?: /, "")), "a scroller is measured once per call");

        // Rule 4: two h4s of one look, 4 and 8 over their text.
        await fails("#heads-off", /h4 "Credits" sits 8 px over "Who made the art\.", where 1 other h4 of its look sits 4$/);
        // A ruled heading is a look of its own (D-261030-525): a stat block's ruled title 8 over its line beside a creature header's plain one 4 over its line passes, and two plain ones at 4 and 8 still fail.
        await passes("#heads-ruled");
        assert.equal((await found("#heads-ruled")).filter((f) => f.rule === "headings").length, 2, "both titles are measured");
        await fails("#heads-plain-h3", /h3 "Adult Red Dragon" sits 8 px over "Huge Dragon \(Chromatic\), Chaotic Evil", where 1 other h3 of its look sits 4$/);
        await passes("#heads-even");
        pair(await found("#heads-even"), "headings", "Credits");

        // The exemptions: a SettingRow's name, a menu's group headings, the measure tool's titles, Copy settings' folders, checkbox rows, the spell level h4s, a tile's own label, a group's header with its fold or its action, and headings that hold their disclosure.
        await passes("#exempt");
        const exempt = await found("#exempt");
        pair(exempt, "section-label", "Sight");
        pair(exempt, "card-name", "Dice");
        for (const words of ["Draw", "Shape", "Crypts", "Crypt", "Objects block sight", "1st level", "2nd level", "Ruby", "Combat", "Stat block", "Notes", "Position"]) {
          assert.ok(!exempt.some((f) => f.name === words), `${at}: "${words}" is exempt, and measured: ${JSON.stringify(exempt)}`);
        }

        // A root with no scroller is measured alone. Inside one, the whole scroller is.
        await passes("#alone-root");
        assert.ok(!(await found("#alone-root")).some((f) => f.name === "Show to"), "a root with no scroller reads only itself");
        await fails("#alone", /"Show to" sits 0 px over its first card, wants 8$/);
        await fails("#inside-root", /"Show to" sits 0 px over its first card, wants 8$/);
      }
    } finally {
      await page.close();
    }
  });
}

/** pl3-b14: the scrolling strip. */
export function restScrollsTest(): void {
  test(`pl3-b${SIZE_STEPS + 2}. the scrolling strip at its top and after Scroll for more, at 375 x 667 with a roll card and in 320 x 440 and 320 x 360 windows at 130%, within ${LIMIT_PX} px (docs/design/design-v1-bar-compact.md 5.4)`, async () => {
    const sweep = new Sweep("rest-scrolls");
    try {
      // No fight, whose turn band would leave these windows too short for the strip.
      await ops.endFight();
      await resetThorn();
      for (const [size, scale, card] of [
        [{ name: "375x667", width: 375, height: 667, touch: true }, 1, true],
        [{ name: "320x440", width: 320, height: 440, touch: true }, 1.3, false],
        [{ name: "320x360", width: 320, height: 360, touch: true }, 1.3, false],
      ] as const) {
        const at = atName({ size, scale });
        await openAt(pat, size, scale);
        const id = uuidv7();
        if (card) {
          await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
          await pat.getByRole("dialog", { name: "The DM asks for a roll" }).waitFor();
        }
        try {
          // The card stands over the map's middle on this phone, so Thorn stands a few rows up first, where the map takes his tap. The strip's clearing move then clears his label.
          let thornAt = { x: 5, y: 5 };
          if (card) {
            for (const y of [5, 4, 3, 2, 1, 0]) {
              const cell = { x: 5, y };
              if (!(await canvasAt(pat, cell))) continue;
              thornAt = cell;
              break;
            }
            await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: thornAt.x, y: thornAt.y, elevation: 0 } });
            await waitFor("Thorn clear of the card", () => (dmSocket.state?.tokens[run.ids.thorn]?.y === thornAt.y ? true : null));
            await pat.waitForTimeout(300);
          }
          const strip = await selectToken(pat, "Thorn", thornAt);
          if (!strip) {
            await sweep.missing(pat, `rest-scrolls ${at}`, "a tap on Thorn opened no window");
            continue;
          }
          if ((await strip.getAttribute("data-bar-state")) !== "scrolls") {
            await sweep.missing(pat, `rest-scrolls ${at}`, `the bar is ${await strip.getAttribute("data-bar-mode")} and ${await strip.getAttribute("data-bar-state")}, not a strip that scrolls`);
            continue;
          }
          await sweep.measure(pat, "rest-scrolls", strip);
          await strip.getByRole("button", { name: "Scroll for more", exact: true }).click();
          await pat.waitForTimeout(400);
          await sweep.measure(pat, "rest-scrolls", strip);
          await shots.take(pat, `alignment-rest-scrolls-${at}`);
        } finally {
          await escapeAll(pat);
          if (card) {
            await ops.send({ t: "roll.close", rollIds: [id] });
            await resetThorn();
          }
        }
      }
    } finally {
      sweep.tally();
    }
    assert.equal(sweep.lines.length, 0, `${sweep.lines.length} lines out of line in the scrolling strip:\n${sweep.lines.join("\n")}`);
  });
}

/**
 * The alignment sweep (e2e/alignmentRoom.ts says what it measures): the
 * helper on drawn cases, the upright phones at 100% and 130% and the
 * scrolling strip. The wider windows are in alignment-wide.e2e.ts and the
 * second icon pass in alignment-icons.e2e.ts. Follow-up roots, settings and
 * the armed confirms run in alignment-followups.e2e.ts,
 * alignment-settings.e2e.ts and alignment-confirms.e2e.ts, so the CI shards
 * can run the six side by side. Each builds its own room.
 */
alignmentFile("the upright phones", () => {
  helperTest();
  roomTest();
  sizeTests(["390x844", "360x740", "320x568"]);
  restScrollsTest();
  someSizesTest("phones");
  undoScopeAlignmentTests(["390x844", "320x568"]);
  undoSaveAlignmentTests(["390x844", "320x568"]);
  joinRequestAlignmentTests(["390x844", "320x568"]);
  // Opportunity Attack notices' card and switch at a computer's size too, so one file holds them (docs/design/design-v1-opportunity-attacks.md 9).
  opportunityAlignmentTests(["1440x900", "390x844", "320x568"]);
  noErrorsTest();
});
