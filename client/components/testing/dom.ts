import "./register.ts";
import assert from "node:assert/strict";

/*
 * A page small enough to hold in one file, for a test that has to see a
 * component live: focus moving, a key landing between two renders, a value
 * drawn into a box that has a selection. React runs on it as on a browser's
 * page. Import this before react-dom, which looks for a page as it loads.
 *
 * It keeps to what a browser does with focus, selection, keys and clicks,
 * and knows no layout, style or default action beyond those. Markup alone
 * needs none of it (drawn.ts, or react-dom/server), and whether a thing
 * looks right or a real browser agrees is the e2e run's to say.
 */

type Listener = { fn: (e: PageEvent) => void; capture: boolean };

export class PageEvent {
  type: string;
  bubbles: boolean;
  target: PageNode | FakeWindow | null = null;
  currentTarget: unknown = null;
  defaultPrevented = false;
  stopped = false;
  readonly timeStamp = 0;
  constructor(type: string, init: Record<string, unknown> = {}) {
    this.type = type;
    this.bubbles = init.bubbles !== false;
    Object.assign(this, init);
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.stopped = true;
  }
  /** What else listens where this one does still hears it here. */
  stopImmediatePropagation(): void {
    this.stopped = true;
  }
}

class Target {
  readonly listeners = new Map<string, Listener[]>();
  addEventListener(type: string, fn: Listener["fn"], options?: boolean | { capture?: boolean; signal?: AbortSignal }): void {
    const capture = typeof options === "boolean" ? options : options?.capture === true;
    const signal = typeof options === "boolean" ? undefined : options?.signal;
    if (signal?.aborted) return;
    signal?.addEventListener("abort", () => this.removeEventListener(type, fn, capture), { once: true });
    const list = this.listeners.get(type) ?? [];
    if (!list.some((l) => l.fn === fn && l.capture === capture)) this.listeners.set(type, [...list, { fn, capture }]);
  }
  removeEventListener(type: string, fn: Listener["fn"], options?: boolean | { capture?: boolean }): void {
    const capture = typeof options === "boolean" ? options : options?.capture === true;
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn || l.capture !== capture),
    );
  }
}

/** A MutationObserver that says only that something was put on a page or taken off it, once for all of one step. */
class Watcher {
  static readonly #on = new Set<Watcher>();
  readonly #run: (records: never[]) => void;
  #due = false;
  constructor(run: (records: never[]) => void) {
    this.#run = run;
  }
  observe(): void {
    Watcher.#on.add(this);
  }
  disconnect(): void {
    Watcher.#on.delete(this);
  }
  static changed(): void {
    for (const watcher of Watcher.#on) {
      if (watcher.#due) continue;
      watcher.#due = true;
      queueMicrotask(() => {
        watcher.#due = false;
        if (Watcher.#on.has(watcher)) watcher.#run([]);
      });
    }
  }
}

/** What `instanceof KeyboardEvent` asks of an event here, and one the app makes itself. */
class KeyEvent extends PageEvent {
  static [Symbol.hasInstance](e: { type?: unknown } | null): boolean {
    return typeof e?.type === "string" && e.type.startsWith("key");
  }
}

const HTML = "http://www.w3.org/1999/xhtml";

export class PageNode extends Target {
  readonly nodeType: number;
  readonly nodeName: string;
  parentNode: PageNode | null = null;
  childNodes: PageNode[] = [];
  nodeValue: string | null = null;
  constructor(nodeType: number, nodeName: string) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
  }
  get ownerDocument(): FakeDocument {
    return page;
  }
  get firstChild(): PageNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): PageNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): PageNode | null {
    return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null;
  }
  get parentElement(): PageElement | null {
    return this.parentNode instanceof PageElement ? this.parentNode : null;
  }
  get isConnected(): boolean {
    for (let at: PageNode | null = this; at; at = at.parentNode) if (at === page) return true;
    return false;
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? "") : this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(text: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (text !== "") this.appendChild(page.createTextNode(text));
  }
  contains(other: PageNode | null): boolean {
    for (let at = other; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  appendChild(child: PageNode): PageNode {
    return this.insertBefore(child, null);
  }
  insertBefore(child: PageNode, before: PageNode | null): PageNode {
    Watcher.changed();
    child.parentNode?.childNodes.splice(child.parentNode.childNodes.indexOf(child), 1);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  /** An element taken away while it has focus leaves focus on the page, and no event says so. */
  removeChild(child: PageNode): PageNode {
    Watcher.changed();
    if (child.contains(page.focused)) page.focused = null;
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  /** Sends `event` down to this node and back up, the window first and last. */
  dispatchEvent(event: PageEvent): boolean {
    event.target = this;
    const path: Target[] = [];
    for (let at: PageNode | null = this; at; at = at.parentNode) path.push(at);
    if (path.at(-1) === page) path.push(fakeWindow);
    const run = (at: Target, capture: boolean) => {
      event.currentTarget = at;
      for (const l of [...(at.listeners.get(event.type) ?? [])]) if (l.capture === capture && at.listeners.get(event.type)!.includes(l)) l.fn(event);
    };
    const before = (globalThis as { event?: unknown }).event;
    // React reads the event under way for how soon to draw what it changed.
    fakeWindow.event = event;
    for (const at of [...path].reverse()) if (!event.stopped) run(at, true);
    for (const at of event.bubbles ? path : path.slice(0, 1)) if (!event.stopped) run(at, false);
    fakeWindow.event = before;
    return !event.defaultPrevented;
  }
}

export class PageElement extends PageNode {
  readonly namespaceURI: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, unknown> = {
    getPropertyValue(this: Record<string, unknown>, name: string) {
      return String(this[name] ?? "");
    },
    setProperty(this: Record<string, unknown>, name: string, value: string) {
      this[name] = value;
    },
    removeProperty(this: Record<string, unknown>, name: string) {
      delete this[name];
    },
  };
  scrollTop = 0;
  constructor(tag: string, namespace = HTML) {
    super(1, namespace === HTML ? tag.toUpperCase() : tag);
    this.namespaceURI = namespace;
  }
  get tagName(): string {
    return this.nodeName;
  }
  get id(): string {
    return this.getAttribute("id") ?? "";
  }
  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  get dataset(): Record<string, string> {
    return Object.fromEntries([...this.attributes].filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5).replace(/-(.)/g, (_, c: string) => c.toUpperCase()), v]));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name.toLowerCase());
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name.toLowerCase(), String(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name.toLowerCase());
  }
  toggleAttribute(name: string, on = !this.hasAttribute(name)): boolean {
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return on;
  }
  matches(selector: string, scope: PageElement = this): boolean {
    return alternatives(selector.replaceAll("'", '"')).some((one) => matchesOne(this, one, scope));
  }
  closest(selector: string): PageElement | null {
    for (let at: PageElement | null = this; at; at = at.parentElement) if (at.matches(selector)) return at;
    return null;
  }
  get children(): PageElement[] {
    return this.childNodes.filter((c) => c instanceof PageElement);
  }
  get lastElementChild(): PageElement | null {
    return this.children.at(-1) ?? null;
  }
  querySelectorAll(selector: string, scope: PageElement = this): PageElement[] {
    return this.childNodes.flatMap((c) => (c instanceof PageElement ? [...(c.matches(selector, scope) ? [c] : []), ...c.querySelectorAll(selector, scope)] : []));
  }
  querySelector(selector: string): PageElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** None for what a closed dialog or `hidden` keeps off the screen. */
  getClientRects(): unknown[] {
    for (let at: PageElement | null = this; at; at = at.parentElement) if (at.hasAttribute("hidden") || (at instanceof PageDialog && !at.open)) return [];
    return this.isConnected ? [{}] : [];
  }
  getBoundingClientRect(): Record<string, number> {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  get focusable(): boolean {
    if (!this.isConnected || this.disabled) return false;
    return this.hasAttribute("tabindex") || ["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(this.nodeName) || (this.nodeName === "A" && this.hasAttribute("href"));
  }
  /** As browsers do it: what loses focus hears first, and focus moved from there is where it stays. */
  focus(): void {
    if (!this.focusable || page.focused === this) return;
    this.#leave(page.focused, this);
    if (page.focused !== null) return;
    page.focused = this;
    this.#say("focus", "focusin", this);
  }
  blur(): void {
    if (page.focused === this) this.#leave(this, null);
  }
  /** What loses focus hears where it goes, as in a browser. */
  #leave(was: PageElement | null, to: PageElement | null): void {
    page.focused = null;
    if (was) this.#say("blur", "focusout", was, to);
  }
  #say(own: string, bubbling: string, on: PageElement, relatedTarget: PageElement | null = null): void {
    on.dispatchEvent(new PageEvent(own, { bubbles: false, relatedTarget }));
    on.dispatchEvent(new PageEvent(bubbling, { relatedTarget }));
  }
}

/** A list's selectors, split at the commas that stand in no brackets. */
function alternatives(list: string): string[] {
  return list.split(/,(?![^(]*\))/).map((one) => one.trim());
}

/**
 * A tag, an id, a class, `[name]` and `[name="value"]`, `:checked`, `:enabled`, `:not()` of one of
 * these and `:is()` of several in one compound, after `:scope > ` for a child
 * of what is asked or after another compound and a space for what stands in
 * it, or `:focus-visible` alone. Anything else throws, so no
 * test passes on a rule read wrongly.
 */
function matchesOne(el: PageElement, selector: string, scope: PageElement): boolean {
  if (selector === ":focus-visible") return page.focused === el && (!page.pointed || el instanceof PageInput);
  const child = /^:scope > (.*)$/.exec(selector);
  if (child) return el.parentElement === scope && matchesOne(el, child[1]!, scope);
  // The last space that stands in no brackets.
  const inside = /^(.*\S) ((?:\[[^\]]*\]|\([^)]*\)|[^\s[\]()])+)$/.exec(selector);
  if (inside) {
    for (let at = el.parentElement; at; at = at.parentElement) if (matchesOne(at, inside[1]!, scope)) return matchesOne(el, inside[2]!, scope);
    return false;
  }
  const parts = selector.match(/^[a-z][a-z0-9]*|\[[a-z-]+(?:="[^"]*")?\]|[#.][\w-]+|:checked|:enabled|:(?:not|is)\([^)]*\)/gi) ?? [];
  if (parts.join("") !== selector || selector === "") throw new Error(`the test page reads no selector like ${selector}`);
  return parts.every((part) => {
    if (part.startsWith("#")) return el.id === part.slice(1);
    if (part === ":checked") return el instanceof PageInput && el.checked;
    if (part === ":enabled") return !el.disabled;
    if (part.startsWith(":not(")) return !matchesOne(el, part.slice(5, -1), scope);
    if (part.startsWith(":is(")) return alternatives(part.slice(4, -1)).some((one) => matchesOne(el, one, scope));
    if (part.startsWith(".")) return (el.getAttribute("class") ?? "").split(" ").includes(part.slice(1));
    const attribute = /^\[([a-z-]+)(?:="([^"]*)")?\]$/i.exec(part);
    if (!attribute) return el.nodeName.toLowerCase() === part.toLowerCase();
    return attribute[2] === undefined ? el.hasAttribute(attribute[1]!) : el.getAttribute(attribute[1]!) === attribute[2];
  });
}

export class PageInput extends PageElement {
  /** Null until it is set or typed in: a field shows its default until then. */
  #value: string | null = null;
  #start = 0;
  #end = 0;
  defaultValue = "";
  checked = false;
  get type(): string {
    return this.getAttribute("type") ?? "text";
  }
  set type(type: string) {
    this.setAttribute("type", type);
  }
  get inputMode(): string {
    return this.getAttribute("inputmode") ?? "";
  }
  get readOnly(): boolean {
    return this.hasAttribute("readonly");
  }
  get value(): string {
    return this.#value ?? this.defaultValue;
  }
  /** Another value drawn in drops the selection and leaves the caret at the end. */
  set value(value: string) {
    if (value === this.value) return;
    this.#value = String(value);
    this.#start = this.#end = this.#value.length;
  }
  get selectionStart(): number {
    return this.#start;
  }
  get selectionEnd(): number {
    return this.#end;
  }
  setSelectionRange(start: number, end: number): void {
    this.#start = Math.min(start, this.value.length);
    this.#end = Math.min(end, this.value.length);
  }
  /** One key's text, over what is selected, as the browser puts it in before the page hears of it. */
  typed(text: string): void {
    const at = this.#start + text.length;
    const next = this.value.slice(0, this.#start) + text + this.value.slice(this.#end);
    // The prototype's own setter, past the one React keeps on the element to know its writes from a person's.
    Object.getOwnPropertyDescriptor(PageInput.prototype, "value")!.set!.call(this, next);
    this.setSelectionRange(at, at);
    this.dispatchEvent(new PageEvent("input"));
  }
}

class PageOption extends PageElement {
  selected = false;
  get value(): string {
    return this.getAttribute("value") ?? this.textContent;
  }
}

/** React picks a select's option through its list. */
class PageSelect extends PageElement {
  get options(): PageOption[] {
    return this.querySelectorAll("option") as PageOption[];
  }
}

/** The dialogs open over the page, the topmost last. */
const modals: PageDialog[] = [];

/** Knows whether it is open, and over the page or in it. Nothing behind it is inert here, and opening one moves no focus. */
class PageDialog extends PageElement {
  get open(): boolean {
    return this.hasAttribute("open");
  }
  show(): void {
    this.setAttribute("open", "");
  }
  showModal(): void {
    this.show();
    modals.push(this);
  }
  /** The page hears of it a task later, as in a browser. */
  close(): void {
    if (!this.open) return;
    this.removeAttribute("open");
    if (modals.includes(this)) modals.splice(modals.indexOf(this), 1);
    setImmediate(() => this.dispatchEvent(new PageEvent("close", { bubbles: false })));
  }
}

class FakeDocument extends PageNode {
  focused: PageElement | null = null;
  /** The last input was a pointer's, not a key's. */
  pointed = false;
  readonly oninput = null;
  readonly compatMode = "CSS1Compat";
  visibilityState = "visible";
  documentElement!: PageElement;
  body!: PageElement;
  constructor() {
    super(9, "#document");
  }
  override get ownerDocument(): FakeDocument {
    return this;
  }
  get defaultView(): FakeWindow {
    return fakeWindow;
  }
  get activeElement(): PageElement {
    return this.focused ?? this.body;
  }
  createElement(tag: string): PageElement {
    return this.createElementNS(HTML, tag);
  }
  createElementNS(namespace: string, tag: string): PageElement {
    if (tag === "input" || tag === "textarea") return new PageInput(tag, namespace);
    if (tag === "select") return new PageSelect(tag, namespace);
    if (tag === "dialog") return new PageDialog(tag, namespace);
    return tag === "option" ? new PageOption(tag, namespace) : new PageElement(tag, namespace);
  }
  createTextNode(text: string): PageNode {
    const node = new PageNode(3, "#text");
    node.nodeValue = text;
    return node;
  }
  getElementById(id: string): PageElement | null {
    return this.querySelector(`#${id}`);
  }
  querySelector(selector: string): PageElement | null {
    return this.documentElement.querySelector(selector);
  }
  querySelectorAll(selector: string): PageElement[] {
    return this.documentElement.querySelectorAll(selector);
  }
}

/** One tab's entries, so what closes on Back has one to put on top (lib/backClose.ts). */
class FakeHistory {
  #entries: unknown[] = [null];
  get state(): unknown {
    return this.#entries.at(-1);
  }
  pushState(state: unknown): void {
    this.#entries.push(state);
  }
  replaceState(state: unknown): void {
    this.#entries[this.#entries.length - 1] = state;
  }
  /** The page hears of it a moment later, as in a browser. */
  back(): void {
    if (this.#entries.length === 1) return;
    this.#entries.pop();
    queueMicrotask(() => {
      for (const l of [...(fakeWindow.listeners.get("popstate") ?? [])]) l.fn(Object.assign(new PageEvent("popstate"), { state: this.state }));
    });
  }
}

class FakeWindow extends Target {
  readonly history = new FakeHistory();
  event: unknown = undefined;
  readonly navigator = { userAgent: "test", platform: "test", maxTouchPoints: 0 };
  readonly innerWidth = 1280;
  readonly innerHeight = 800;
  /** React's word about its devtools goes only to a page that is no frame. */
  readonly top = null;
  get document(): FakeDocument {
    return page;
  }
  get window(): FakeWindow {
    return this;
  }
  matchMedia(): { matches: boolean; addEventListener(): void; removeEventListener(): void } {
    return { matches: false, addEventListener() {}, removeEventListener() {} };
  }
}

export const page = new FakeDocument();
export const fakeWindow = new FakeWindow();
page.documentElement = page.createElement("html");
page.appendChild(page.documentElement);
page.body = page.createElement("body");
page.documentElement.appendChild(page.body);

let frames: (() => void)[] = [];

Object.assign(globalThis, {
  getComputedStyle: (el: PageElement) => ({ width: `${el.getBoundingClientRect().width}px` }),
  window: fakeWindow,
  document: page,
  HTMLElement: PageElement,
  Element: PageElement,
  Node: PageNode,
  MutationObserver: Watcher,
  KeyboardEvent: KeyEvent,
  requestAnimationFrame: (run: () => void) => frames.push(run),
  cancelAnimationFrame: () => {},
});
Object.assign(fakeWindow, { HTMLElement: PageElement, HTMLIFrameElement: class {}, HTMLInputElement: PageInput, requestAnimationFrame: globalThis.requestAnimationFrame, performance });

/** Lets React draw all it has to and runs the frames asked for, until nothing is left. A frame comes before React's own scheduler where it can, as it may in a browser. */
export async function settled(): Promise<void> {
  do {
    await microtasks();
    const run = frames;
    frames = [];
    for (const frame of run) frame();
    // React's own scheduler takes a turn of the loop for what no event waits for.
    for (let i = 0; i < 3; i++) await new Promise((done) => setImmediate(done));
  } while (frames.length > 0);
}

/** One key, down and up, on whatever has focus: what it types, presses or moves to, unless a handler took it. `held` leaves it down. */
export async function press(key: string, options: { shiftKey?: boolean; repeat?: boolean; held?: boolean; isComposing?: boolean } = {}): Promise<void> {
  page.pointed = false;
  const on = page.activeElement;
  const init = { key, code: key, repeat: false, isComposing: false, ...options };
  const went = on.dispatchEvent(new PageEvent("keydown", init));
  // Each step stands on its own, as the browser runs what was asked for between two events.
  await microtasks();
  // The rest of the key goes to whatever has focus by now: a button focused from the keydown is pressed by it.
  const now = page.activeElement;
  if (went && key === "Tab") tabFrom(now, options.shiftKey === true);
  else if (went && key === "Enter" && now.nodeName === "BUTTON") click(now, 0);
  else if (went && key.length === 1 && now instanceof PageInput) now.typed(key);
  else if (went && key === "Backspace" && now instanceof PageInput) {
    if (now.selectionStart === now.selectionEnd) now.setSelectionRange(Math.max(0, now.selectionStart - 1), now.selectionEnd);
    now.typed("");
  }
  // An Escape nobody used asks the topmost dialog to close before the page has drawn again for what the key changed.
  if (went && key === "Escape" && options.isComposing !== true) {
    const top = modals.findLast((d) => d.isConnected);
    if (top?.dispatchEvent(new PageEvent("cancel", { bubbles: false }))) top.close();
  }
  await microtasks();
  if (!options.held) await letGo(key);
  await settled();
}

export async function letGo(key: string): Promise<void> {
  const on = page.activeElement;
  const went = on.dispatchEvent(new PageEvent("keyup", { key, code: key }));
  if (went && key === " " && on.nodeName === "BUTTON") click(on, 0);
  await microtasks();
}

export async function type(text: string): Promise<void> {
  for (const key of text) await press(key);
}

function tabFrom(from: PageElement, back: boolean): void {
  const stops = page.querySelectorAll("button,input,textarea,select,a,[tabindex]").filter((el) => el.focusable && el.getAttribute("tabindex") !== "-1");
  // From something focusable by script alone, the next stop is the one after it on the page.
  const all = page.querySelectorAll("button,input,textarea,select,a,[tabindex]");
  const at = all.indexOf(from);
  const next = back ? stops.filter((el) => all.indexOf(el) < at).at(-1) : stops.find((el) => all.indexOf(el) > at);
  if (next) next.focus();
  else from.blur();
}

function click(on: PageElement, detail: number, pointerType = "", timeStamp?: number): void {
  if (on.disabled) return;
  // A radio or a checkbox has changed by the time the page hears of the click.
  if (on instanceof PageInput && ["radio", "checkbox"].includes(on.type)) on.checked = on.type === "radio" || !on.checked;
  // A press given a time is a person's, which the guards read, and it has a place too: one for them all, as the two taps of a double tap do.
  const spot = timeStamp === undefined ? null : { clientX: 0, clientY: 0, isTrusted: true };
  on.dispatchEvent(new PageEvent("click", { detail, button: 0, pointerType, timeStamp: timeStamp ?? 0, ...spot }));
}

/**
 * A press of a pointer on `on`: focus goes to it as it goes down, or to the
 * page where it takes none, and the click follows if it is still there.
 * `focuses` false is Safari, which gives no focus to a pressed button.
 * `lands` gives what the click goes to where the press drew something new
 * under it, as a phone's tap does.
 */
export async function pointer(on: PageElement, options: { detail?: number; focuses?: boolean; lands?: () => PageElement | null; at?: number } = {}): Promise<void> {
  page.pointed = true;
  const init = { button: 0, isPrimary: true, pointerType: "mouse", detail: options.detail ?? 1 };
  on.dispatchEvent(new PageEvent("pointerdown", init));
  if (on.dispatchEvent(new PageEvent("mousedown", init))) {
    let to: PageElement | null = on;
    while (to && !to.focusable) to = to.parentElement;
    if (to && (options.focuses !== false || to instanceof PageInput)) to.focus();
    else page.focused?.blur();
  }
  await microtasks();
  on.dispatchEvent(new PageEvent("pointerup", init));
  on.dispatchEvent(new PageEvent("mouseup", init));
  const under = options.lands?.() ?? on;
  if (under.isConnected) click(under, init.detail, init.pointerType, options.at);
  await settled();
}

const microtasks = () => new Promise<void>((done) => queueMicrotask(() => queueMicrotask(done)));

/** An element in a few words. */
const told = (el: PageElement | null): string => (el === null ? "nothing" : `<${el.nodeName.toLowerCase()}> ${el.getAttribute("aria-label") ?? el.textContent}`);

/** That focus is on `el`. Never compare two elements with `assert.equal`: a failure would print the whole page and take minutes. */
export function assertFocus(el: PageElement | null, message = "focus"): void {
  if (page.activeElement !== el) assert.fail(`${message}: on ${told(page.activeElement)}, not ${told(el)}`);
}

/** A place on the page to draw into, and what takes it away. */
export function place(): { root: PageElement; remove(): void } {
  const root = page.createElement("div");
  page.body.appendChild(root);
  return { root, remove: () => void page.body.removeChild(root) };
}
